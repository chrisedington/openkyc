import { and, eq } from 'drizzle-orm';
import type { Hono } from 'hono';
import { z } from 'zod';
import {
  isCheckReasonCode,
  publicCaseStatus,
  screeningFinished,
  type CaseState,
  type CheckReasonCode,
} from '@openkyc/core';
import {
  applyCaseTransition,
  cases,
  checks,
  screeningMatches,
  subjects,
  withTenant,
  type DbRuntime,
} from '@openkyc/db';
import type { OpenKycAuth } from './auth.ts';
import { createGuard, type AppVariables } from './middleware.ts';

/**
 * What a business's system needs to act on a case, and nothing it should not store: statuses and
 * stable codes, never names, document numbers, reviewer prose or images. The console reads the full
 * case from `GET /api/v1/cases/:id`; an integration reads this.
 */
export interface CaseDecisionView {
  id: string;
  referenceCode: string;
  externalRef: string | null;
  metadata: Record<string, string | number | boolean | null>;
  status: ReturnType<typeof publicCaseStatus>;
  state: CaseState;
  /** Steps the applicant was asked to redo, while the status is awaiting_applicant after a request. */
  requestedSteps: string[];
  checks: { kind: string; status: string; reasonCodes: CheckReasonCode[] }[];
  createdAt: string;
  updatedAt: string;
  decidedAt: string | null;
}

const DecisionBody = z.object({
  outcome: z.enum(['approved', 'declined']),
  reason: z.string().trim().min(3).max(1000),
  /** Your ID for the person who decided. Recorded with the decision; not shown to the applicant. */
  decidedBy: z.string().trim().min(1).max(120),
});

/** How each refusal reads to an API client: a status and a code it can branch on. */
const REFUSALS: Partial<Record<string, { status: 400 | 403 | 409; error: string }>> = {
  same_status: { status: 409, error: 'same_status' },
  already_decided: { status: 409, error: 'already_decided' },
  api_decisions_off: { status: 403, error: 'api_decisions_off' },
  api_approvals_off: { status: 403, error: 'api_approvals_off' },
  claimed_by_reviewer: { status: 409, error: 'claimed_by_reviewer' },
  confirmed_sanctions: { status: 409, error: 'confirmed_sanctions' },
  screening_unresolved: { status: 409, error: 'screening_unresolved' },
  investigation_incomplete: { status: 409, error: 'investigation_incomplete' },
  screening_not_finished: { status: 409, error: 'screening_not_finished' },
  invalid_transition: { status: 409, error: 'not_ready_for_decision' },
  conflict: { status: 409, error: 'conflict' },
  missing_decider: { status: 400, error: 'validation_error' },
  missing_reason: { status: 400, error: 'validation_error' },
};

export function registerCaseDecisionRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  auth: OpenKycAuth,
): void {
  const guard = createGuard(runtime, auth);

  app.get('/api/v1/cases/:id/decision', guard({ scope: 'cases:read' }), async (c) => {
    const tenantId = c.get('auth').tenantId;
    const caseId = c.req.param('id');

    const view = await withTenant(runtime.db, tenantId, async (tx): Promise<CaseDecisionView | null> => {
      const [row] = await tx
        .select({ case: cases, externalRef: subjects.externalRef })
        .from(cases)
        .innerJoin(subjects, and(eq(subjects.id, cases.subjectId), eq(subjects.tenantId, tenantId)))
        .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId)))
        .limit(1);
      if (!row) return null;
      const checkRows = await tx
        .select({ kind: checks.kind, status: checks.status, reasonCodes: checks.reasonCodes })
        .from(checks)
        .where(and(eq(checks.caseId, caseId), eq(checks.tenantId, tenantId)))
        .orderBy(checks.createdAt, checks.id);

      const state = row.case.state;
      return {
        id: row.case.id,
        referenceCode: row.case.referenceCode,
        externalRef: row.externalRef,
        metadata: row.case.metadata,
        status: publicCaseStatus(state),
        state,
        requestedSteps: state === 'awaiting_applicant' ? row.case.requestedSteps : [],
        checks: checkRows.map((check) => ({
          kind: check.kind,
          status: check.status,
          reasonCodes: check.reasonCodes.filter(isCheckReasonCode),
        })),
        createdAt: row.case.createdAt.toISOString(),
        updatedAt: row.case.updatedAt.toISOString(),
        decidedAt: row.case.decidedAt?.toISOString() ?? null,
      };
    });

    if (!view) return c.json({ error: 'not_found', message: 'Case not found.' }, 404);
    return c.json(view);
  });

  app.post('/api/v1/cases/:id/decision', guard({ scope: 'cases:decide' }), async (c) => {
    const authCtx = c.get('auth');
    if (authCtx.authType !== 'api_key') {
      return c.json(
        { error: 'forbidden', message: 'Signed-in reviewers decide from the case page in the console.' },
        403,
      );
    }
    const parsed = DecisionBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'validation_error', issues: parsed.error.issues }, 400);
    const { outcome, reason, decidedBy } = parsed.data;
    const tenantId = authCtx.tenantId;
    const caseId = c.req.param('id');

    const res = await withTenant(runtime.db, tenantId, async (tx) => {
      const [row] = await tx
        .select({ state: cases.state, riskLevel: cases.riskLevel })
        .from(cases)
        .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId)))
        .limit(1);
      if (!row) return { ok: false as const, code: 'not_found', message: 'Case not found.' };
      if (row.state === outcome) {
        return { ok: false as const, code: 'same_status', message: `The case is already ${outcome}.` };
      }
      if (row.state === 'approved' || row.state === 'declined') {
        return {
          ok: false as const,
          code: 'already_decided',
          message: 'The case was already decided the other way. Decisions are final.',
        };
      }
      const matches = await tx
        .select({ status: screeningMatches.status, listCategory: screeningMatches.listCategory })
        .from(screeningMatches)
        .where(and(eq(screeningMatches.caseId, caseId), eq(screeningMatches.tenantId, tenantId)));
      const checkRows = await tx
        .select({ kind: checks.kind, status: checks.status, reasonCodes: checks.reasonCodes })
        .from(checks)
        .where(and(eq(checks.caseId, caseId), eq(checks.tenantId, tenantId)));
      return applyCaseTransition(
        tx,
        tenantId,
        caseId,
        {
          type: 'api_decided',
          outcome,
          reason,
          decidedBy,
          apiKeyId: authCtx.apiKeyId,
          riskLevel: row.riskLevel,
          possibleMatchCount: matches.filter((m) => m.status === 'pending' || m.status === 'escalated')
            .length,
          hasConfirmedSanctions: matches.some(
            (m) => m.status === 'confirmed_match' && m.listCategory === 'sanctions',
          ),
          screeningFinished: screeningFinished(checkRows),
        },
        { kind: 'api' },
      );
    });

    if (!res.ok) {
      if (res.code === 'not_found') return c.json({ error: 'not_found', message: res.message }, 404);
      const refusal = REFUSALS[res.code];
      return c.json({ error: refusal?.error ?? res.code, message: res.message }, refusal?.status ?? 409);
    }
    return c.json({
      status: publicCaseStatus(res.state),
      state: res.state,
      pendingSecondApproval: res.state === 'awaiting_second_approval',
    });
  });
}
