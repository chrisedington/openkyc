import { and, eq } from 'drizzle-orm';
import type { Hono } from 'hono';
import { z } from 'zod';
import {
  hasUnscreenedNames,
  isOpenScreeningStatus,
  REVIEWER_ROLES,
  SCREENING_RESOLUTION_STATES,
} from '@openkyc/core';
import { appendAuditEvent, cases, checks, screeningMatches, withTenant, type DbRuntime } from '@openkyc/db';
import { refusalResponse } from './action-response.ts';
import type { OpenKycAuth } from './auth.ts';
import { createGuard, sessionAuth, userIdOf, type AppVariables } from './middleware.ts';

export function registerCaseScreeningRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  auth: OpenKycAuth,
): void {
  const guard = createGuard(runtime, auth);
  app.post(
    '/api/v1/cases/:id/screening/:matchId/resolve',
    guard({ sessionOnly: true, roles: REVIEWER_ROLES }),
    async (c) => {
      const authCtx = sessionAuth(c);
      const caseId = c.req.param('id');
      const matchId = c.req.param('matchId');

      const parsed = z
        .object({
          status: z.enum(['false_positive', 'confirmed_match', 'escalated']),
          reason: z.string().trim().min(3).max(600),
        })
        .safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ error: 'validation_error' }, 400);

      const updated = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
        const [caseRow] = await tx
          .select({ state: cases.state })
          .from(cases)
          .where(and(eq(cases.id, caseId), eq(cases.tenantId, authCtx.tenantId)))
          .for('update');
        if (!caseRow) return null;
        if (!SCREENING_RESOLUTION_STATES.includes(caseRow.state)) {
          return 'screening_closed' as const;
        }
        const rows = await tx
          .update(screeningMatches)
          .set({
            status: parsed.data.status,
            resolutionReason: parsed.data.reason,
            resolvedByUserId: userIdOf(authCtx),
            resolvedAt: new Date(),
          })
          .where(
            and(
              eq(screeningMatches.id, matchId),
              eq(screeningMatches.caseId, caseId),
              eq(screeningMatches.tenantId, authCtx.tenantId),
            ),
          )
          .returning();

        if (rows.length === 0) return null;

        const remaining = await tx
          .select()
          .from(screeningMatches)
          .where(and(eq(screeningMatches.caseId, caseId), eq(screeningMatches.tenantId, authCtx.tenantId)));
        const pendingCount = remaining.filter((m) => isOpenScreeningStatus(m.status)).length;
        const confirmedCount = remaining.filter((m) => m.status === 'confirmed_match').length;
        const screening = and(
          eq(checks.caseId, caseId),
          eq(checks.tenantId, authCtx.tenantId),
          eq(checks.kind, 'sanctions_pep'),
        );
        const [check] = await tx.select({ reasonCodes: checks.reasonCodes }).from(checks).where(screening);
        const incomplete = hasUnscreenedNames(check?.reasonCodes ?? []);

        await tx
          .update(checks)
          .set({
            status: confirmedCount > 0 ? 'failed' : pendingCount > 0 || incomplete ? 'review' : 'passed',
            detail:
              confirmedCount > 0
                ? `${confirmedCount} confirmed ${confirmedCount === 1 ? 'match' : 'matches'}`
                : pendingCount > 0
                  ? `${pendingCount} possible ${pendingCount === 1 ? 'match' : 'matches'} still to resolve`
                  : incomplete
                    ? 'Screening is incomplete. Run the checks again before deciding.'
                    : 'A reviewer marked every possible match as not a match',
            updatedAt: new Date(),
          })
          .where(screening);

        await appendAuditEvent(tx, {
          tenantId: authCtx.tenantId,
          caseId,
          action: `screening.${parsed.data.status}`,
          actorKind: 'reviewer',
          actorUserId: userIdOf(authCtx),
          reason: parsed.data.reason,
          metadata: { matchId },
        });

        return rows[0];
      });

      if (updated === 'screening_closed') {
        return refusalResponse(c, {
          code: 'screening_closed',
          message: 'Screening results can only change before a decision begins.',
        });
      }
      if (!updated) return c.json({ error: 'not_found' }, 404);
      return c.json({ ok: true, match: updated });
    },
  );
}
