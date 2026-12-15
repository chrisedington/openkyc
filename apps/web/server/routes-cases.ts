import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  appUrl,
  BusinessProfileSchema,
  compileWorkflowToPolicySnapshot,
  DEFAULT_KYB_POLICY,
  DEFAULT_KYC_POLICY,
  generateOpaqueToken,
  hashSecret,
  PersonProfileSchema,
  REVIEWER_ROLES,
  STARTER_KYB_WORKFLOW,
  STARTER_KYC_WORKFLOW,
} from '@openkyc/core';
import {
  agentRuns,
  agentTraces,
  appendAuditEvent,
  auditEvents,
  caseNotes,
  cases,
  checks,
  decisions,
  deviceIpReports,
  evidence,
  getOrCreateTenantDek,
  ownershipNodes,
  policies,
  questionnaireResponses,
  recommendations,
  screeningMatches,
  subjects,
  users,
  withTenant,
  workflows,
  type DbRuntime,
} from '@openkyc/db';
import type { OpenKycAuth } from './auth.ts';
import type { ServerConfig } from './config.ts';
import { createGuard, userIdOf, type AppVariables } from './middleware.ts';
import { registerCaseActionRoutes } from './routes-case-actions.ts';

const CreateCaseSchema = z.object({
  subjectType: z.enum(['person', 'business']),
  workflowId: z.string().optional(),
  policyId: z.string().optional(),
  person: PersonProfileSchema.optional(),
  business: BusinessProfileSchema.optional(),
  externalRef: z.string().max(120).optional(),
  monitoringEnabled: z.boolean().default(false),
});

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
    const queue = c.req.query('queue');
    const state = c.req.query('state');
    const subjectType = c.req.query('subjectType');
    const search = (c.req.query('q') ?? '').trim().toLowerCase();

    const rows = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const list = await tx
        .select({
          caseRow: cases,
          subject: {
            id: subjects.id,
            displayName: subjects.displayName,
            jurisdiction: subjects.jurisdiction,
            registrationNumber: subjects.registrationNumber,
            kind: subjects.kind,
          },
        })
        .from(cases)
        .innerJoin(subjects, eq(cases.subjectId, subjects.id))
        .where(eq(cases.tenantId, authCtx.tenantId))
        .orderBy(desc(cases.updatedAt));

      return list
        .filter(({ caseRow, subject }) => {
          if (state && caseRow.state !== state) return false;
          if (subjectType && caseRow.subjectType !== subjectType) return false;
          if (
            queue === 'needs_review' &&
            caseRow.state !== 'ready_for_review' &&
            caseRow.state !== 'awaiting_second_approval'
          ) {
            return false;
          }
          if (
            queue === 'assigned' &&
            (caseRow.state !== 'in_review' || caseRow.claimedByUserId !== userIdOf(authCtx))
          ) {
            return false;
          }
          if (queue === 'waiting' && caseRow.state !== 'awaiting_applicant') return false;
          if (queue === 'alerts' && caseRow.monitoringAlertCount === 0 && caseRow.riskLevel !== 'high')
            return false;
          if (search) {
            const hay =
              `${caseRow.referenceCode} ${subject.displayName} ${subject.registrationNumber ?? ''} ${subject.jurisdiction ?? ''}`.toLowerCase();
            if (!hay.includes(search)) return false;
          }
          return true;
        })
        .map(({ caseRow, subject }) => ({
          id: caseRow.id,
          referenceCode: caseRow.referenceCode,
          subjectType: caseRow.subjectType,
          state: caseRow.state,
          riskLevel: caseRow.riskLevel,
          riskScore: caseRow.riskScore,
          incomplete: caseRow.incomplete,
          policySlug: caseRow.policySnapshot.slug,
          policyVersion: caseRow.policySnapshot.version,
          claimedByUserId: caseRow.claimedByUserId,
          pendingOutcome: caseRow.pendingOutcome,
          monitoringEnabled: caseRow.monitoringEnabled,
          monitoringAlertCount: caseRow.monitoringAlertCount,
          tags: caseRow.tags,
          createdAt: caseRow.createdAt,
          updatedAt: caseRow.updatedAt,
          subject,
        }));
    });

    return c.json({ cases: rows });
  });

  app.post('/api/v1/cases', guard({ scope: 'cases:write', roles: REVIEWER_ROLES }), async (c) => {
    const authCtx = c.get('auth');

    const parsed = CreateCaseSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'validation_error', issues: parsed.error.issues }, 400);

    const data = parsed.data;
    if (data.subjectType === 'person' && !data.person) {
      return c.json({ error: 'validation_error', message: 'Person profile required for KYC case.' }, 400);
    }
    if (data.subjectType === 'business' && !data.business) {
      return c.json({ error: 'validation_error', message: 'Business profile required for KYB case.' }, 400);
    }

    const applicantToken = generateOpaqueToken(24);
    const created = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const dek = await getOrCreateTenantDek(tx, runtime.crypto, authCtx.tenantId);

      const wfRow = data.workflowId
        ? (
            await tx
              .select()
              .from(workflows)
              .where(and(eq(workflows.id, data.workflowId), eq(workflows.tenantId, authCtx.tenantId)))
              .limit(1)
          )[0]
        : (
            await tx
              .select()
              .from(workflows)
              .where(
                and(
                  eq(workflows.tenantId, authCtx.tenantId),
                  eq(workflows.subjectType, data.subjectType),
                  eq(workflows.active, true),
                ),
              )
              .limit(1)
          )[0];

      const polRow = data.policyId
        ? (
            await tx
              .select()
              .from(policies)
              .where(and(eq(policies.id, data.policyId), eq(policies.tenantId, authCtx.tenantId)))
              .limit(1)
          )[0]
        : wfRow?.policyId
          ? (
              await tx
                .select()
                .from(policies)
                .where(and(eq(policies.id, wfRow.policyId), eq(policies.tenantId, authCtx.tenantId)))
                .limit(1)
            )[0]
          : (
              await tx
                .select()
                .from(policies)
                .where(
                  and(eq(policies.tenantId, authCtx.tenantId), eq(policies.subjectType, data.subjectType)),
                )
                .limit(1)
            )[0];

      if (data.workflowId && !wfRow) return { notFound: 'workflow' as const };
      if (data.policyId && !polRow) return { notFound: 'policy' as const };

      const workflowDef =
        wfRow?.definition ?? (data.subjectType === 'business' ? STARTER_KYB_WORKFLOW : STARTER_KYC_WORKFLOW);
      const basePolicy =
        polRow?.config ?? (data.subjectType === 'business' ? DEFAULT_KYB_POLICY : DEFAULT_KYC_POLICY);
      const compiledPolicy = compileWorkflowToPolicySnapshot(workflowDef, basePolicy);

      const subjectId = `sub_${randomUUID().slice(0, 12)}`;
      const caseId = `case_${randomUUID().slice(0, 12)}`;
      const refNum = Math.floor(1000 + Math.random() * 8999);
      const referenceCode = `${data.subjectType === 'business' ? 'KYB' : 'KYC'}-${refNum}`;

      const profilePayload = data.subjectType === 'person' ? data.person! : data.business!;
      const displayName = data.subjectType === 'person' ? data.person!.fullName : data.business!.legalName;

      await tx.insert(subjects).values({
        id: subjectId,
        tenantId: authCtx.tenantId,
        kind: data.subjectType,
        displayName,
        jurisdiction:
          data.subjectType === 'person'
            ? (data.person!.nationality ?? data.person!.address?.country ?? null)
            : data.business!.jurisdiction,
        registrationNumber: data.business?.registrationNumber ?? null,
        lei: data.business?.lei ?? null,
        encryptedProfile: runtime.crypto.encryptJson(dek, authCtx.tenantId, profilePayload),
        externalRef: data.externalRef ?? null,
      });

      await tx.insert(cases).values({
        id: caseId,
        tenantId: authCtx.tenantId,
        referenceCode,
        subjectId,
        subjectType: data.subjectType,
        state: 'awaiting_applicant',
        policyId: polRow?.id ?? null,
        policySnapshot: compiledPolicy,
        workflowId: wfRow?.id ?? null,
        workflowSnapshot: workflowDef,
        applicantTokenHash: hashSecret(applicantToken),
        monitoringEnabled: data.monitoringEnabled,
      });

      await appendAuditEvent(tx, {
        tenantId: authCtx.tenantId,
        caseId,
        action: 'case.created',
        actorKind: authCtx.authType === 'api_key' ? 'api' : 'operator',
        actorUserId: userIdOf(authCtx),
        newState: 'awaiting_applicant',
        metadata: {
          referenceCode,
          subjectType: data.subjectType,
          policySlug: compiledPolicy.slug,
          policyVersion: compiledPolicy.version,
        },
      });

      return { id: caseId, referenceCode, subjectId };
    });

    if ('notFound' in created) {
      return c.json(
        {
          error: `${created.notFound}_not_found`,
          message: `No ${created.notFound} with that ID in this workspace.`,
        },
        404,
      );
    }
    return c.json(
      {
        ...created,
        applicantToken,
        applicantUrl: appUrl(`/verify/${applicantToken}`, config.appUrl),
      },
      201,
    );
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
        .orderBy(auditEvents.createdAt);

      return {
        case: { ...caseRow, applicantTokenHash: undefined },
        subject: subjectRow ? { ...subjectRow, encryptedProfile: undefined, profile } : null,
        evidence: evRows.map((e) => ({ ...e, encryptedPayload: undefined })),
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
}
