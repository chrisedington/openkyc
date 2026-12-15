import { and, eq } from 'drizzle-orm';
import type { Hono } from 'hono';
import { isCheckReasonCode, publicCaseStatus, type CaseState, type CheckReasonCode } from '@openkyc/core';
import { cases, checks, subjects, withTenant, type DbRuntime } from '@openkyc/db';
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
}
