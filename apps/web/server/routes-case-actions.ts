import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  AddNoteSchema,
  DECLINE_REASONS,
  declineReasonMatchesOutcome,
  isOpenScreeningStatus,
  NOTE_MAX_LENGTH,
  type NoteResponse,
  publicCaseStatus,
  type RecordDecisionResponse,
  REQUESTABLE_STEP_KINDS,
  requestableSteps,
  REVIEWER_ROLES,
  WithdrawCaseSchema,
} from '@openkyc/core';
import {
  appendAuditEvent,
  verifyAuditRows,
  applyCaseTransition,
  auditEvents,
  caseNotes,
  cases,
  checks,
  decisions,
  evidence,
  getOrCreateTenantDek,
  screeningMatches,
  subjects,
  withTenant,
  type DbRuntime,
} from '@openkyc/db';
import { actionResponse, refusalResponse } from './action-response.ts';
import { applicantUploadLimitReached } from './applicant-case.ts';
import { applicantProgress, DOCUMENT_SLOT_BY_STEP, missingSteps } from './applicant-progress.ts';
import { listedEvidence, openChecks } from './case-records.ts';
import type { OpenKycAuth } from './auth.ts';
import { runInlineInvestigation } from '@openkyc/pipeline';
import type { ServerConfig } from './config.ts';
import {
  actorOf,
  createGuard,
  operatorActorOf,
  sessionAuth,
  userIdOf,
  type AppVariables,
} from './middleware.ts';

export function registerCaseActionRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  auth: OpenKycAuth,
  config: ServerConfig,
): void {
  const guard = createGuard(runtime, auth);
  const unresolvedScreening = {
    ok: false as const,
    code: 'screening_unresolved',
    message: 'Resolve possible screening matches before approving.',
  };

  app.post('/api/v1/cases/:id/claim', guard({ sessionOnly: true, roles: REVIEWER_ROLES }), async (c) => {
    const authCtx = sessionAuth(c);
    const caseId = c.req.param('id');
    const res = await withTenant(runtime.db, authCtx.tenantId, (tx) =>
      applyCaseTransition(tx, authCtx.tenantId, caseId, { type: 'claimed' }, actorOf(authCtx)),
    );
    return actionResponse(c, res);
  });

  app.post('/api/v1/cases/:id/release', guard({ sessionOnly: true, roles: REVIEWER_ROLES }), async (c) => {
    const authCtx = sessionAuth(c);
    const caseId = c.req.param('id');
    const res = await withTenant(runtime.db, authCtx.tenantId, (tx) =>
      applyCaseTransition(tx, authCtx.tenantId, caseId, { type: 'released' }, actorOf(authCtx)),
    );
    return actionResponse(c, res);
  });

  app.post(
    '/api/v1/cases/:id/request-info',
    guard({ sessionOnly: true, roles: REVIEWER_ROLES }),
    async (c) => {
      const authCtx = sessionAuth(c);
      const caseId = c.req.param('id');
      const parsed = z
        .object({
          reason: z.string().trim().min(3).max(1000),
          requestedSteps: z.array(z.enum(REQUESTABLE_STEP_KINDS)).default([]),
        })
        .safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ error: 'validation_error', issues: parsed.error.issues }, 400);

      const res = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
        const [caseRow] = await tx
          .select()
          .from(cases)
          .where(and(eq(cases.id, caseId), eq(cases.tenantId, authCtx.tenantId)))
          .limit(1);
        if (!caseRow) return { ok: false as const, code: 'not_found', message: 'Case not found.' };
        const eligible = requestableSteps(caseRow.workflowSnapshot);
        if (
          !parsed.data.requestedSteps.length ||
          parsed.data.requestedSteps.some((kind) => !eligible.includes(kind))
        ) {
          return {
            ok: false as const,
            code: 'invalid_requested_steps',
            message: 'Choose an enabled applicant step to redo.',
          };
        }
        if (caseRow.state === 'ready_for_review' || caseRow.state === 'in_review') {
          for (const kind of parsed.data.requestedSteps) {
            const slot = DOCUMENT_SLOT_BY_STEP[kind as keyof typeof DOCUMENT_SLOT_BY_STEP];
            if (slot && (await applicantUploadLimitReached(tx, caseRow, slot))) {
              return {
                ok: false as const,
                code: 'requested_step_unavailable',
                message: 'Document upload limit reached. Choose another step or decide the case.',
              };
            }
          }
        }
        if (caseRow.state === 'ready_for_review') {
          const claim = await applyCaseTransition(
            tx,
            authCtx.tenantId,
            caseId,
            { type: 'claimed' },
            actorOf(authCtx),
          );
          if (!claim.ok) return claim;
        }
        return applyCaseTransition(
          tx,
          authCtx.tenantId,
          caseId,
          {
            type: 'information_requested',
            reason: parsed.data.reason,
            requestedSteps: parsed.data.requestedSteps,
          },
          actorOf(authCtx),
        );
      });
      return actionResponse(c, res);
    },
  );

  app.post('/api/v1/cases/:id/decide', guard({ sessionOnly: true, roles: REVIEWER_ROLES }), async (c) => {
    const authCtx = sessionAuth(c);
    const caseId = c.req.param('id');
    const parsed = z
      .object({
        outcome: z.enum(['approved', 'declined']),
        reason: z.string().trim().min(3).max(1000),
        declineReason: z.enum(DECLINE_REASONS).optional(),
      })
      .superRefine(declineReasonMatchesOutcome)
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'validation_error', issues: parsed.error.issues }, 400);

    const res = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const [caseRow] = await tx
        .select()
        .from(cases)
        .where(and(eq(cases.id, caseId), eq(cases.tenantId, authCtx.tenantId)))
        .limit(1)
        .for('update');
      if (!caseRow) return { ok: false as const, code: 'not_found', message: 'Case not found.' };

      const matches = await tx
        .select()
        .from(screeningMatches)
        .where(and(eq(screeningMatches.caseId, caseId), eq(screeningMatches.tenantId, authCtx.tenantId)));
      const hasConfirmedSanctions = matches.some(
        (m) => m.status === 'confirmed_match' && m.listCategory === 'sanctions',
      );
      if (parsed.data.outcome === 'approved' && matches.some((m) => isOpenScreeningStatus(m.status))) {
        return unresolvedScreening;
      }

      if (caseRow.state === 'ready_for_review') {
        const claim = await applyCaseTransition(
          tx,
          authCtx.tenantId,
          caseId,
          { type: 'claimed' },
          actorOf(authCtx),
        );
        if (!claim.ok) return claim;
      }

      return applyCaseTransition(
        tx,
        authCtx.tenantId,
        caseId,
        {
          type: 'decided',
          outcome: parsed.data.outcome,
          reason: parsed.data.reason,
          ...(parsed.data.declineReason ? { declineReason: parsed.data.declineReason } : {}),
          riskLevel: caseRow.riskLevel,
          hasConfirmedSanctions,
        },
        actorOf(authCtx),
      );
    });
    if (!res.ok) return refusalResponse(c, res, { invalid_transition: 'not_ready_for_decision' });
    const response: RecordDecisionResponse = {
      status: publicCaseStatus(res.state),
      state: res.state,
      pendingSecondApproval: res.state === 'awaiting_second_approval',
    };
    return c.json(response);
  });

  app.post(
    '/api/v1/cases/:id/second-approval',
    guard({ sessionOnly: true, roles: REVIEWER_ROLES }),
    async (c) => {
      const authCtx = sessionAuth(c);
      const caseId = c.req.param('id');
      // Sending a decision back needs the second person's reason; agreeing with one may add a note.
      const parsed = z
        .discriminatedUnion('action', [
          z.object({ action: z.literal('confirmed'), reason: z.string().trim().max(1000).optional() }),
          z.object({ action: z.literal('disagreed'), reason: z.string().trim().min(3).max(1000) }),
        ])
        .safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ error: 'validation_error', issues: parsed.error.issues }, 400);

      const res = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
        if (parsed.data.action === 'confirmed') {
          const [caseRow] = await tx
            .select({ state: cases.state, pendingOutcome: cases.pendingOutcome })
            .from(cases)
            .where(and(eq(cases.id, caseId), eq(cases.tenantId, authCtx.tenantId)))
            .for('update');
          if (!caseRow) return { ok: false as const, code: 'not_found', message: 'Case not found.' };
          if (caseRow.state === 'awaiting_second_approval' && caseRow.pendingOutcome === 'approved') {
            const matches = await tx
              .select({ status: screeningMatches.status })
              .from(screeningMatches)
              .where(
                and(eq(screeningMatches.caseId, caseId), eq(screeningMatches.tenantId, authCtx.tenantId)),
              );
            if (matches.some((m) => isOpenScreeningStatus(m.status))) return unresolvedScreening;
          }
        }
        return applyCaseTransition(
          tx,
          authCtx.tenantId,
          caseId,
          parsed.data.action === 'confirmed'
            ? { type: 'confirmed', reason: parsed.data.reason || undefined }
            : { type: 'disagreed', reason: parsed.data.reason },
          actorOf(authCtx),
        );
      });
      return actionResponse(c, res);
    },
  );

  app.post(
    '/api/v1/cases/:id/withdraw',
    guard({ scope: 'cases:write', roles: REVIEWER_ROLES }),
    async (c) => {
      const authCtx = c.get('auth');
      const caseId = c.req.param('id');
      const parsed = WithdrawCaseSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ error: 'validation_error', issues: parsed.error.issues }, 400);

      const res = await withTenant(runtime.db, authCtx.tenantId, (tx) =>
        applyCaseTransition(
          tx,
          authCtx.tenantId,
          caseId,
          { type: 'withdrawn', reason: parsed.data.reason },
          operatorActorOf(authCtx),
        ),
      );
      return actionResponse(c, res);
    },
  );

  app.post(
    '/api/v1/cases/:id/investigate',
    guard({ scope: 'cases:write', roles: REVIEWER_ROLES }),
    async (c) => {
      const authCtx = c.get('auth');
      const caseId = c.req.param('id');
      const result = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
        const [caseRow] = await tx
          .select()
          .from(cases)
          .where(and(eq(cases.id, caseId), eq(cases.tenantId, authCtx.tenantId)))
          .for('update');
        if (!caseRow) {
          return {
            transition: { ok: false as const, code: 'not_found' as const, message: 'Case not found.' },
          };
        }
        if (caseRow.state === 'awaiting_applicant') {
          const missing = missingSteps(caseRow, await applicantProgress(tx, caseRow));
          if (missing.length > 0) return { missing };
        }
        return {
          transition: await applyCaseTransition(
            tx,
            authCtx.tenantId,
            caseId,
            { type: 'applicant_submitted', requiredInputsPresent: true },
            // Submitting on the applicant's behalf is an API action; a person doing it is still named.
            { kind: 'api', userId: userIdOf(authCtx) ?? undefined },
          ),
        };
      });
      if ('missing' in result) {
        return c.json(
          { error: 'incomplete', message: 'Some steps are not finished yet.', missingSteps: result.missing },
          400,
        );
      }
      const trans = result.transition;
      if (!trans.ok) return refusalResponse(c, trans);
      if (config.inlineWorkerEnabled && trans.investigationJobId) {
        await runInlineInvestigation(
          { runtime, pipeline: config.pipeline, storage: config.storage },
          authCtx.tenantId,
          caseId,
          trans.investigationJobId,
        );
      }
      return c.json({ ok: true, caseId });
    },
  );

  app.post('/api/v1/cases/:id/notes', guard({ scope: 'cases:write', roles: REVIEWER_ROLES }), async (c) => {
    const authCtx = c.get('auth');
    const caseId = c.req.param('id');
    const parsed = AddNoteSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      const message = `A note is 1 to ${NOTE_MAX_LENGTH.toLocaleString('en')} characters.`;
      return c.json({ error: 'validation_error', message, issues: parsed.error.issues }, 400);
    }

    const mentions = [...parsed.data.body.matchAll(/@([a-zA-Z0-9._-]+)/g)].map((m) => m[1]!).slice(0, 10);
    const id = `note_${randomUUID().slice(0, 12)}`;

    const added = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const [caseRow] = await tx
        .select({ id: cases.id })
        .from(cases)
        .where(and(eq(cases.id, caseId), eq(cases.tenantId, authCtx.tenantId)))
        .limit(1);
      if (!caseRow) return false;
      await tx.insert(caseNotes).values({
        id,
        tenantId: authCtx.tenantId,
        caseId,
        authorUserId: userIdOf(authCtx),
        body: parsed.data.body,
        mentions,
      });
      await appendAuditEvent(tx, {
        tenantId: authCtx.tenantId,
        caseId,
        action: 'case.note_added',
        actorKind: actorOf(authCtx).kind,
        actorUserId: userIdOf(authCtx),
        metadata: { noteId: id, mentionCount: mentions.length },
      });
      return true;
    });

    if (!added) return c.json({ error: 'not_found', message: 'Case not found.' }, 404);
    const response: NoteResponse = { id, body: parsed.data.body, mentions };
    return c.json(response, 201);
  });

  app.get('/api/v1/cases/:id/evidence/:evidenceId', guard({ scope: 'cases:read' }), async (c) => {
    const authCtx = c.get('auth');
    const caseId = c.req.param('id');
    const evidenceId = c.req.param('evidenceId');

    const item = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const [ev] = await tx
        .select()
        .from(evidence)
        .where(
          and(
            eq(evidence.id, evidenceId),
            eq(evidence.caseId, caseId),
            eq(evidence.tenantId, authCtx.tenantId),
          ),
        )
        .limit(1);
      if (!ev) return null;

      await appendAuditEvent(tx, {
        tenantId: authCtx.tenantId,
        caseId,
        action: 'evidence.viewed',
        actorKind: authCtx.authType === 'api_key' ? 'api' : 'reviewer',
        actorUserId: userIdOf(authCtx),
        metadata: { evidenceId: ev.id, kind: ev.kind },
      });

      const dek = await getOrCreateTenantDek(tx, runtime.crypto, authCtx.tenantId);
      const payload = ev.encryptedPayload
        ? runtime.crypto.decryptJson<unknown>(dek, authCtx.tenantId, ev.encryptedPayload)
        : null;
      return { ...ev, encryptedPayload: undefined, payload };
    });

    if (!item) return c.json({ error: 'not_found' }, 404);
    return c.json({ evidence: item });
  });

  app.get('/api/v1/cases/:id/export', guard({ scope: 'cases:read', stepUp: true }), async (c) => {
    const authCtx = c.get('auth');
    const caseId = c.req.param('id');

    const bundle = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const [caseRow] = await tx
        .select()
        .from(cases)
        .where(and(eq(cases.id, caseId), eq(cases.tenantId, authCtx.tenantId)))
        .limit(1);
      if (!caseRow) return null;
      const [subject] = await tx
        .select({
          id: subjects.id,
          kind: subjects.kind,
          displayName: subjects.displayName,
          externalRef: subjects.externalRef,
          erasedAt: subjects.erasedAt,
        })
        .from(subjects)
        .where(and(eq(subjects.id, caseRow.subjectId), eq(subjects.tenantId, authCtx.tenantId)))
        .limit(1);

      const audRows = await tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.caseId, caseId), eq(auditEvents.tenantId, authCtx.tenantId)))
        .orderBy(auditEvents.seq);
      const chain = verifyAuditRows(audRows);

      await appendAuditEvent(tx, {
        tenantId: authCtx.tenantId,
        caseId,
        action: 'case.exported',
        actorKind: authCtx.authType === 'api_key' ? 'api' : 'reviewer',
        actorUserId: userIdOf(authCtx),
        metadata: { chainValid: chain.valid },
      });

      const dek = await getOrCreateTenantDek(tx, runtime.crypto, authCtx.tenantId);
      const evRows = await tx
        .select()
        .from(evidence)
        .where(and(eq(evidence.caseId, caseId), eq(evidence.tenantId, authCtx.tenantId)));
      const chkRows = await tx
        .select()
        .from(checks)
        .where(and(eq(checks.caseId, caseId), eq(checks.tenantId, authCtx.tenantId)));
      const decRows = await tx
        .select()
        .from(decisions)
        .where(and(eq(decisions.caseId, caseId), eq(decisions.tenantId, authCtx.tenantId)));

      return {
        exportedAt: new Date().toISOString(),
        auditChainVerification: chain,
        case: { ...caseRow, applicantTokenHash: undefined },
        subject: subject ?? null,
        checks: openChecks(chkRows, (sealed) =>
          runtime.crypto.decryptJson<Record<string, unknown>>(dek, authCtx.tenantId, sealed),
        ),
        decisions: decRows,
        evidence: listedEvidence(evRows),
        auditEvents: audRows,
      };
    });

    if (!bundle) return c.json({ error: 'not_found' }, 404);
    return c.json(bundle);
  });
}
