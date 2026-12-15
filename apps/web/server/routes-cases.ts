import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  CreateCaseSchema,
  ListCasesQuerySchema,
  publicCaseStatus,
  REVIEWER_ROLES,
  type CreateCaseResponse,
} from '@openkyc/core';
import {
  agentRuns,
  agentTraces,
  auditEvents,
  caseNotes,
  cases,
  checks,
  decisions,
  deviceIpReports,
  evidence,
  getOrCreateTenantDek,
  ownershipNodes,
  questionnaireResponses,
  recommendations,
  screeningMatches,
  subjects,
  users,
  withTenant,
  type DbRuntime,
} from '@openkyc/db';
import type { OpenKycAuth } from './auth.ts';
import { listCases } from './case-list.ts';
import type { ServerConfig } from './config.ts';
import { createGuard, userIdOf, type AppVariables } from './middleware.ts';
import { registerCaseActionRoutes } from './routes-case-actions.ts';
import { registerCaseDecisionRoutes } from './routes-case-decision.ts';
import { registerEvidenceFileRoutes } from './routes-evidence-files.ts';
import { createCase } from './case-create.ts';

export function registerCaseRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  auth: OpenKycAuth,
  config: ServerConfig,
): void {
  const guard = createGuard(runtime, auth);

  app.get('/api/v1/queues', guard({ scope: 'cases:read' }), async (c) => {
    const authCtx = c.get('auth');
    const counts = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const allCases = await tx.select().from(cases).where(eq(cases.tenantId, authCtx.tenantId));
      const pendingMatches = await tx
        .select({ id: screeningMatches.id })
        .from(screeningMatches)
        .where(and(eq(screeningMatches.tenantId, authCtx.tenantId), eq(screeningMatches.status, 'pending')));

      return {
        needsReview: allCases.filter(
          (r) => r.state === 'ready_for_review' || r.state === 'awaiting_second_approval',
        ).length,
        assignedToMe: allCases.filter(
          (r) => r.state === 'in_review' && r.claimedByUserId === userIdOf(authCtx),
        ).length,
        waitingOnApplicant: allCases.filter((r) => r.state === 'awaiting_applicant').length,
        monitoringAlerts:
          allCases.reduce((sum, r) => sum + r.monitoringAlertCount, 0) + pendingMatches.length,
        investigating: allCases.filter((r) => r.state === 'investigating').length,
        totalCases: allCases.length,
      };
    });
    return c.json(counts);
  });

  app.get('/api/v1/cases', guard({ scope: 'cases:read' }), async (c) => {
    const authCtx = c.get('auth');
    const query = ListCasesQuerySchema.safeParse(c.req.query());
    if (!query.success) return c.json({ error: 'validation_error', issues: query.error.issues }, 400);
    const page = await withTenant(runtime.db, authCtx.tenantId, (tx) =>
      listCases(tx, authCtx.tenantId, userIdOf(authCtx), query.data),
    );
    if (!page.ok) {
      return c.json({ error: 'invalid_cursor', message: 'Start again without a cursor.' }, 400);
    }
    return c.json({ cases: page.cases, nextCursor: page.nextCursor });
  });

  app.post('/api/v1/cases', guard({ scope: 'cases:write', roles: REVIEWER_ROLES }), async (c) => {
    const parsed = CreateCaseSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'validation_error', issues: parsed.error.issues }, 400);

    const created = await createCase(runtime, config, c.get('auth'), parsed.data);
    if (!created.ok) {
      return c.json(
        {
          error: `${created.notFound}_not_found`,
          message: `No ${created.notFound} with that ID in this workspace.`,
        },
        404,
      );
    }
    const response: CreateCaseResponse = {
      id: created.id,
      referenceCode: created.referenceCode,
      subjectId: created.subjectId,
      applicantToken: created.applicantToken,
      applicantUrl: created.applicantUrl,
      status: publicCaseStatus('awaiting_applicant'),
    };
    return c.json(response, 201);
  });

  app.get('/api/v1/cases/:id', guard({ scope: 'cases:read' }), async (c) => {
    const authCtx = c.get('auth');
    const caseId = c.req.param('id');

    const detail = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const [caseRow] = await tx
        .select()
        .from(cases)
        .where(and(eq(cases.id, caseId), eq(cases.tenantId, authCtx.tenantId)))
        .limit(1);
      if (!caseRow) return null;

      const [subjectRow] = await tx
        .select()
        .from(subjects)
        .where(and(eq(subjects.id, caseRow.subjectId), eq(subjects.tenantId, authCtx.tenantId)))
        .limit(1);

      const dek = await getOrCreateTenantDek(tx, runtime.crypto, authCtx.tenantId);
      const profile = subjectRow
        ? runtime.crypto.decryptJson<Record<string, unknown>>(
            dek,
            authCtx.tenantId,
            subjectRow.encryptedProfile,
          )
        : {};

      const evRows = await tx
        .select()
        .from(evidence)
        .where(and(eq(evidence.caseId, caseId), eq(evidence.tenantId, authCtx.tenantId)))
        .orderBy(evidence.citationNumber);
      const chkRows = await tx
        .select()
        .from(checks)
        .where(and(eq(checks.caseId, caseId), eq(checks.tenantId, authCtx.tenantId)));
      const ownRows = await tx
        .select()
        .from(ownershipNodes)
        .where(and(eq(ownershipNodes.caseId, caseId), eq(ownershipNodes.tenantId, authCtx.tenantId)));
      const matchRows = await tx
        .select()
        .from(screeningMatches)
        .where(and(eq(screeningMatches.caseId, caseId), eq(screeningMatches.tenantId, authCtx.tenantId)));
      const qRows = await tx
        .select()
        .from(questionnaireResponses)
        .where(
          and(
            eq(questionnaireResponses.caseId, caseId),
            eq(questionnaireResponses.tenantId, authCtx.tenantId),
          ),
        )
        .orderBy(desc(questionnaireResponses.submittedAt));
      const devRows = await tx
        .select()
        .from(deviceIpReports)
        .where(and(eq(deviceIpReports.caseId, caseId), eq(deviceIpReports.tenantId, authCtx.tenantId)))
        .orderBy(desc(deviceIpReports.capturedAt));
      const runRows = await tx
        .select()
        .from(agentRuns)
        .where(and(eq(agentRuns.caseId, caseId), eq(agentRuns.tenantId, authCtx.tenantId)))
        .orderBy(desc(agentRuns.startedAt));
      const traceRows = await tx
        .select()
        .from(agentTraces)
        .where(and(eq(agentTraces.caseId, caseId), eq(agentTraces.tenantId, authCtx.tenantId)))
        .orderBy(agentTraces.sequence);
      const recRows = await tx
        .select()
        .from(recommendations)
        .where(and(eq(recommendations.caseId, caseId), eq(recommendations.tenantId, authCtx.tenantId)))
        .orderBy(desc(recommendations.createdAt));
      const decRows = await tx
        .select()
        .from(decisions)
        .where(and(eq(decisions.caseId, caseId), eq(decisions.tenantId, authCtx.tenantId)))
        .orderBy(desc(decisions.createdAt));
      const noteRows = await tx
        .select({
          id: caseNotes.id,
          body: caseNotes.body,
          mentions: caseNotes.mentions,
          createdAt: caseNotes.createdAt,
          authorName: users.name,
        })
        .from(caseNotes)
        .leftJoin(users, eq(caseNotes.authorUserId, users.id))
        .where(and(eq(caseNotes.caseId, caseId), eq(caseNotes.tenantId, authCtx.tenantId)))
        .orderBy(desc(caseNotes.createdAt));
      const audRows = await tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.caseId, caseId), eq(auditEvents.tenantId, authCtx.tenantId)))
        .orderBy(auditEvents.seq);

      return {
        case: { ...caseRow, applicantTokenHash: undefined },
        subject: subjectRow ? { ...subjectRow, encryptedProfile: undefined, profile } : null,
        // Where a file is stored stays on the server; the console asks for it by ID.
        evidence: evRows.map(({ encryptedPayload: _payload, storageKey, ...e }) => ({
          ...e,
          hasFile: storageKey !== null,
        })),
        checks: chkRows,
        ownershipNodes: ownRows,
        screeningMatches: matchRows,
        questionnaireResponse: qRows[0] ?? null,
        deviceIpReport: devRows[0]?.report ?? null,
        agentRun: runRows[0] ?? null,
        agentTraces: traceRows.map((t) => t.step),
        recommendation: recRows[0]?.payload ?? null,
        decisions: decRows,
        notes: noteRows,
        auditEvents: audRows,
      };
    });

    if (!detail) return c.json({ error: 'not_found', message: 'Case not found.' }, 404);
    return c.json(detail);
  });

  app.get('/api/v1/subjects', guard({ scope: 'cases:read' }), async (c) => {
    const authCtx = c.get('auth');
    const kind = c.req.query('kind');
    const rows = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const list = await tx
        .select({
          id: subjects.id,
          kind: subjects.kind,
          displayName: subjects.displayName,
          jurisdiction: subjects.jurisdiction,
          registrationNumber: subjects.registrationNumber,
          lei: subjects.lei,
          createdAt: subjects.createdAt,
        })
        .from(subjects)
        .where(eq(subjects.tenantId, authCtx.tenantId))
        .orderBy(desc(subjects.createdAt));
      return kind ? list.filter((s) => s.kind === kind) : list;
    });
    return c.json({ subjects: rows });
  });

  app.get('/api/v1/screening', guard({ scope: 'cases:read' }), async (c) => {
    const authCtx = c.get('auth');
    const status = c.req.query('status');
    const rows = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const list = await tx
        .select({
          match: screeningMatches,
          caseRef: cases.referenceCode,
          caseState: cases.state,
        })
        .from(screeningMatches)
        .innerJoin(cases, eq(screeningMatches.caseId, cases.id))
        .where(eq(screeningMatches.tenantId, authCtx.tenantId))
        .orderBy(desc(screeningMatches.createdAt));
      return status ? list.filter((r) => r.match.status === status) : list;
    });
    return c.json({ matches: rows });
  });

  registerCaseActionRoutes(app, runtime, auth, config);
  registerCaseDecisionRoutes(app, runtime, auth);
  registerEvidenceFileRoutes(app, runtime, auth, config);
}
