import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import {
  computeAuditHash,
  transition,
  type CaseEvent,
  type CaseState,
  type CaseStatusChangedEvent,
  type TransitionActor,
  type TransitionResult,
} from '@openkyc/core';
import type { TenantTx } from './client.ts';
import { cancelCaseTimers, enqueueJob, type JobType } from './jobs.ts';

// With the job backoff (doubling from 20 seconds, at most an hour apart) this keeps trying for about
// a day, so a receiver that is down for an afternoon still hears about every change.
export const WEBHOOK_DELIVERY_ATTEMPTS = 30;
import { cases, subjects } from './schema-cases.ts';
import { auditEvents, decisions, webhooks } from './schema-ops.ts';

export async function appendAuditEvent(
  tx: TenantTx,
  input: {
    tenantId: string;
    caseId?: string | null;
    action: string;
    actorKind: string;
    actorUserId?: string | null;
    previousState?: string | null;
    newState?: string | null;
    reason?: string | null;
    metadata?: Record<string, unknown>;
    now?: Date;
  },
): Promise<{ id: string; entryHash: string }> {
  const now = input.now ?? new Date();
  const prevRow = input.caseId
    ? await tx
        .select({ entryHash: auditEvents.entryHash })
        .from(auditEvents)
        .where(and(eq(auditEvents.tenantId, input.tenantId), eq(auditEvents.caseId, input.caseId)))
        .orderBy(desc(auditEvents.createdAt))
        .limit(1)
    : await tx
        .select({ entryHash: auditEvents.entryHash })
        .from(auditEvents)
        .where(eq(auditEvents.tenantId, input.tenantId))
        .orderBy(desc(auditEvents.createdAt))
        .limit(1);

  const prevHash = prevRow[0]?.entryHash ?? 'GENESIS';
  const id = `aud_${randomUUID()}`;
  const payload = {
    id,
    tenantId: input.tenantId,
    caseId: input.caseId ?? null,
    action: input.action,
    actorKind: input.actorKind,
    actorUserId: input.actorUserId ?? null,
    previousState: input.previousState ?? null,
    newState: input.newState ?? null,
    reason: input.reason ?? null,
    metadata: input.metadata ?? {},
    createdAt: now.toISOString(),
  };
  const entryHash = computeAuditHash(prevHash, payload);

  await tx.insert(auditEvents).values({
    id,
    tenantId: input.tenantId,
    caseId: input.caseId ?? null,
    action: input.action,
    actorKind: input.actorKind,
    actorUserId: input.actorUserId ?? null,
    previousState: input.previousState ?? null,
    newState: input.newState ?? null,
    reason: input.reason ?? null,
    metadata: input.metadata ?? {},
    prevHash,
    entryHash,
    createdAt: now,
  });

  return { id, entryHash };
}

export type ApplyTransitionOutcome =
  { ok: true; state: CaseState; previousState: CaseState } | { ok: false; code: string; message: string };

/**
 * Applies a state-machine transition atomically:
 * - validates via pure `transition()`
 * - performs optimistic `WHERE state = <expected>` update
 * - cancels old timers, schedules next timers, enqueues worker/webhook jobs
 * - appends tamper-evident audit entry and decision record in the same transaction
 */
export async function applyCaseTransition(
  tx: TenantTx,
  tenantId: string,
  caseId: string,
  event: CaseEvent,
  actor: TransitionActor,
  now: Date = new Date(),
): Promise<ApplyTransitionOutcome> {
  const rows = await tx
    .select()
    .from(cases)
    .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId)))
    .limit(1);

  const current = rows[0];
  if (!current) {
    return { ok: false, code: 'not_found', message: 'Case not found.' };
  }

  const expectedState = current.state;
  const result: TransitionResult = transition(
    {
      id: current.id,
      tenantId: current.tenantId,
      state: expectedState,
      claimedByUserId: current.claimedByUserId,
      firstReviewerUserId: current.firstReviewerUserId,
      pendingOutcome: (current.pendingOutcome as 'approved' | 'declined' | null) ?? null,
      incomplete: current.incomplete,
      policy: current.policySnapshot,
    },
    event,
    actor,
    now,
  );

  if (!result.ok) {
    return { ok: false, code: result.code, message: result.message };
  }

  const requestedSteps =
    event.type === 'information_requested' || event.type === 'information_needed'
      ? (event.requestedSteps ?? [])
      : event.type === 'applicant_submitted'
        ? []
        : current.requestedSteps;

  const rfiMessage =
    event.type === 'information_requested'
      ? event.reason.trim()
      : event.type === 'information_needed'
        ? (event.message ?? null)
        : event.type === 'applicant_submitted'
          ? null
          : current.rfiMessage;

  const isFinalDecision = result.state === 'approved' || result.state === 'declined';

  const updated = await tx
    .update(cases)
    .set({
      state: result.state,
      claimedByUserId: result.claimedByUserId,
      claimedAt: result.state === 'in_review' ? now : null,
      firstReviewerUserId: result.firstReviewerUserId,
      pendingOutcome: result.pendingOutcome,
      incomplete: result.incomplete,
      requestedSteps,
      rfiMessage,
      decidedAt: isFinalDecision ? now : current.decidedAt,
      updatedAt: now,
    })
    .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId), eq(cases.state, expectedState)))
    .returning({ id: cases.id });

  if (updated.length === 0) {
    return {
      ok: false,
      code: 'conflict',
      message: 'Case state changed concurrently; reload and retry.',
    };
  }

  if (
    event.type === 'decided' ||
    event.type === 'api_decided' ||
    event.type === 'confirmed' ||
    event.type === 'disagreed'
  ) {
    const outcome =
      event.type === 'decided' || event.type === 'api_decided'
        ? event.outcome
        : event.type === 'confirmed'
          ? (current.pendingOutcome ?? result.state)
          : 'disagreed';
    await tx.insert(decisions).values({
      id: `dec_${randomUUID()}`,
      tenantId,
      caseId,
      outcome,
      stage: event.type === 'decided' || event.type === 'api_decided' ? 'primary' : 'second_approval',
      reason:
        ('reason' in event && event.reason ? event.reason.trim() : null) ?? `Second approval ${event.type}`,
      actorUserId: actor.userId ?? null,
      actorKind: actor.kind,
      policyVersion: current.policySnapshot.version,
      createdAt: now,
    });
  } else if (result.state === 'approved' && event.type === 'investigation_completed') {
    await tx.insert(decisions).values({
      id: `dec_${randomUUID()}`,
      tenantId,
      caseId,
      outcome: 'approved',
      stage: 'policy_auto',
      reason: `Auto-approved under policy ${current.policySnapshot.slug} v${current.policySnapshot.version}`,
      actorUserId: null,
      actorKind: 'worker',
      policyVersion: current.policySnapshot.version,
      createdAt: now,
    });
  }

  const activeWebhooks = await tx
    .select({ id: webhooks.id, events: webhooks.events })
    .from(webhooks)
    .where(and(eq(webhooks.tenantId, tenantId), eq(webhooks.active, true)));

  for (const effect of result.effects) {
    switch (effect.type) {
      case 'cancel_timers':
        await cancelCaseTimers(tx, caseId);
        break;
      case 'schedule_timer':
        await enqueueJob(tx, {
          type: `timer.${effect.timer}` as JobType,
          tenantId,
          caseId,
          idempotencyKey: `timer:${caseId}:${effect.timer}:${now.getTime()}`,
          payload: { timer: effect.timer },
          runAt: new Date(effect.runAtIso),
        });
        break;
      case 'enqueue_job':
        await enqueueJob(tx, {
          type: effect.jobType,
          tenantId,
          caseId,
          idempotencyKey: `investigate:${caseId}:${now.getTime()}`,
          payload: { caseId },
        });
        break;
      case 'emit_webhook': {
        const subscribed = activeWebhooks.filter(
          (wh) => wh.events.includes(effect.event) || wh.events.includes('*'),
        );
        if (subscribed.length === 0) break;
        const [subject] = await tx
          .select({ externalRef: subjects.externalRef })
          .from(subjects)
          .where(and(eq(subjects.id, current.subjectId), eq(subjects.tenantId, tenantId)))
          .limit(1);
        // One ID per event, the same on every webhook and retry, so receivers can drop repeats.
        const body: CaseStatusChangedEvent = {
          id: `evt_${randomUUID()}`,
          event: effect.event,
          caseId,
          referenceCode: current.referenceCode,
          externalRef: subject?.externalRef ?? null,
          metadata: current.metadata,
          previousStatus: effect.previousStatus,
          status: effect.status,
          previousState: effect.previousState,
          state: effect.newState,
          trigger: effect.trigger,
          occurredAt: now.toISOString(),
        };
        for (const wh of subscribed) {
          await enqueueJob(tx, {
            type: 'webhook.deliver',
            tenantId,
            caseId,
            payload: { webhookId: wh.id, event: effect.event, body },
            maxAttempts: WEBHOOK_DELIVERY_ATTEMPTS,
          });
        }
        break;
      }
      case 'append_audit':
        await appendAuditEvent(tx, {
          tenantId,
          caseId,
          action: effect.action,
          actorKind: effect.actorKind,
          actorUserId: effect.actorUserId ?? null,
          previousState: effect.previousState,
          newState: effect.newState,
          reason: effect.reason ?? null,
          metadata: effect.metadata,
          now,
        });
        break;
      case 'alert_queue_owner':
        await appendAuditEvent(tx, {
          tenantId,
          caseId,
          action: 'case.alert_queue_owner',
          actorKind: 'scheduler',
          reason: effect.reason,
          now,
        });
        break;
    }
  }

  return { ok: true, state: result.state, previousState: expectedState };
}
