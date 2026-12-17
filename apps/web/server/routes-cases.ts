import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  CreateCaseSchema,
  ListCasesQuerySchema,
  ListScreeningQuerySchema,
  ListSubjectsQuerySchema,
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
import { countQueues, listCases } from './case-list.ts';
import type { ServerConfig } from './config.ts';
import { createGuard, userIdOf, type AppVariables } from './middleware.ts';
import { listedEvidence, openChecks, shownDeviceReport, withEarlierRuns } from './case-records.ts';
import { registerCaseActionRoutes } from './routes-case-actions.ts';
import { registerCaseScreeningRoutes } from './routes-case-screening.ts';
import { registerCaseRerunRoutes } from './routes-case-rerun.ts';
import { INVALID_CURSOR } from './keyset.ts';
import { listScreening } from './screening-list.ts';
import { listSubjects } from './subject-list.ts';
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
    const counts = await withTenant(runtime.db, authCtx.tenantId, (tx) =>
      countQueues(tx, authCtx.tenantId, userIdOf(authCtx)),
    );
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
      return c.json(INVALID_CURSOR, 400);
    }
    return c.json({ cases: page.cases, nextCursor: page.nextCursor });
  });

  app.post('/api/v1/cases', guard({ scope: 'cases:write', roles: REVIEWER_ROLES }), async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    // Asked for and quietly not done would be worse than refused: say so.
    if (
      typeof body === 'object' &&
      body !== null &&
      'monitoringEnabled' in body &&
      body.monitoringEnabled === true
    ) {
      return c.json(
        {
          error: 'monitoring_unavailable',
          message: 'Ongoing monitoring is not built yet. To screen someone again, open a new case for them.',
        },
        400,
      );
    }
    const parsed = CreateCaseSchema.safeParse(body);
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

      const openedChecks = openChecks(chkRows, (sealed) =>
        runtime.crypto.decryptJson<Record<string, unknown>>(dek, authCtx.tenantId, sealed),
      );
      return {
        case: { ...caseRow, applicantTokenHash: undefined },
        subject: subjectRow ? { ...subjectRow, encryptedProfile: undefined, profile } : null,
        evidence: withEarlierRuns(listedEvidence(evRows), runRows[0]?.id),
        checks: openedChecks,
        ownershipNodes: ownRows,
        screeningMatches: matchRows,
        questionnaireResponse: qRows[0] ?? null,
        deviceIpReport: shownDeviceReport(openedChecks, devRows[0]?.report),
        agentRun: runRows[0] ?? null,
        // The latest run's steps only: each run numbers its own from the start.
        agentTraces: traceRows.filter((t) => t.runId === runRows[0]?.id).map((t) => t.step),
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
    const query = ListSubjectsQuerySchema.safeParse(c.req.query());
    if (!query.success) return c.json({ error: 'validation_error', issues: query.error.issues }, 400);
    const page = await withTenant(runtime.db, authCtx.tenantId, (tx) =>
      listSubjects(tx, authCtx.tenantId, query.data),
    );
    if (!page.ok) {
      return c.json(INVALID_CURSOR, 400);
    }
    return c.json({ subjects: page.subjects, nextCursor: page.nextCursor });
  });

  app.get('/api/v1/screening', guard({ scope: 'cases:read' }), async (c) => {
    const authCtx = c.get('auth');
    const query = ListScreeningQuerySchema.safeParse(c.req.query());
    if (!query.success) return c.json({ error: 'validation_error', issues: query.error.issues }, 400);
    const page = await withTenant(runtime.db, authCtx.tenantId, (tx) =>
      listScreening(tx, authCtx.tenantId, query.data),
    );
    if (!page.ok) return c.json(INVALID_CURSOR, 400);
    return c.json({ matches: page.matches, nextCursor: page.nextCursor, counts: page.counts });
  });

  registerCaseActionRoutes(app, runtime, auth, config);
  registerCaseScreeningRoutes(app, runtime, auth);
  registerCaseRerunRoutes(app, runtime, auth, config);
  registerCaseDecisionRoutes(app, runtime, auth);
  registerEvidenceFileRoutes(app, runtime, auth, config);
}
