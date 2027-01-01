import { randomUUID } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  FINAL_CASE_STATES,
  transition,
  type CaseEvent,
  type CaseState,
  type CaseStatusChangedEvent,
  type TransitionActor,
  type TransitionEffect,
  type TransitionResult,
} from '@openkyc/core';
import { appendAuditEvent } from './audit.ts';
import type { TenantTx } from './client.ts';
import { cancelCaseTimers, enqueueJob } from './jobs.ts';
import { cases, livenessSessions, subjects } from './schema-cases.ts';
import { decisions, webhooks } from './schema-ops.ts';

// With the job backoff (doubling from 20 seconds, at most an hour apart) this keeps trying for about
// a day, so a receiver that is down for an afternoon still hears about every change.
export const WEBHOOK_DELIVERY_ATTEMPTS = 30;

export async function scheduleCaseTimer(
  tx: TenantTx,
  tenantId: string,
  caseId: string,
  effect: Extract<TransitionEffect, { type: 'schedule_timer' }>,
  now: Date,
): Promise<void> {
  await enqueueJob(tx, {
    type: `timer.${effect.timer}`,
    tenantId,
    caseId,
    idempotencyKey: `timer:${caseId}:${effect.timer}:${now.getTime()}`,
    payload: { timer: effect.timer },
    runAt: new Date(effect.runAtIso),
  });
}

export type ApplyTransitionOutcome =
  | { ok: true; state: CaseState; previousState: CaseState; investigationJobId?: string }
  | { ok: false; code: string; message: string };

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

  if (current.externalSource !== null) {
    return {
      ok: false,
      code: 'managed_externally',
      message: 'This case is managed in its original service.',
    };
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
      declineReason: current.declineReason,
      incomplete: current.incomplete,
      policy: current.policySnapshot,
      secondApprovalReasons: current.secondApprovalReasons,
    },
    event,
    actor,
    now,
  );

  if (!result.ok) {
    return { ok: false, code: result.code, message: result.message };
  }

  const requestedSteps =
    event.type === 'information_requested'
      ? (event.requestedSteps ?? [])
      : event.type === 'applicant_submitted'
        ? []
        : current.requestedSteps;

  const rfiMessage =
    event.type === 'information_requested'
      ? event.reason.trim()
      : event.type === 'applicant_submitted'
        ? null
        : current.rfiMessage;

  const isFinalDecision = result.state === 'approved' || result.state === 'declined';
  // A case keeps what it holds about the person for its policy's period, counted from closing.
  const closes = FINAL_CASE_STATES.has(result.state) && !FINAL_CASE_STATES.has(current.state);
  const retentionDays = current.policySnapshot.retention.extractedDataDays;

  // Keep the exact database time through submission, retries and later requests for other steps.
  const requestTime = event.type === 'information_requested' ? sql`statement_timestamp()` : undefined;
  const updated = await tx
    .update(cases)
    .set({
      state: result.state,
      claimedByUserId: result.claimedByUserId,
      claimedAt: result.state === 'in_review' ? now : null,
      firstReviewerUserId: result.firstReviewerUserId,
      pendingOutcome: result.pendingOutcome,
      declineReason: result.declineReason,
      incomplete: result.incomplete,
      requestedSteps,
      rfiMessage,
      decidedAt: isFinalDecision ? now : current.decidedAt,
      dataRetainedUntil: closes
        ? new Date(now.getTime() + retentionDays * 86_400_000)
        : current.dataRetainedUntil,
      updatedAt: requestTime ?? now,
      selfieRequestedAt: requestedSteps.includes('liveness_selfie') ? requestTime : undefined,
    })
    .where(
      and(
        eq(cases.id, caseId),
        eq(cases.tenantId, tenantId),
        eq(cases.state, expectedState),
        isNull(cases.externalSource),
        expectedState === 'in_review'
          ? current.claimedByUserId
            ? eq(cases.claimedByUserId, current.claimedByUserId)
            : isNull(cases.claimedByUserId)
          : undefined,
      ),
    )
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

  let investigationJobId: string | undefined;
  for (const effect of result.effects) {
    switch (effect.type) {
      case 'cancel_timers':
        await cancelCaseTimers(tx, caseId);
        break;
      case 'schedule_timer':
        await scheduleCaseTimer(tx, tenantId, caseId, effect, now);
        break;
      case 'enqueue_job':
        investigationJobId = await enqueueJob(tx, {
          type: effect.jobType,
          tenantId,
          caseId,
          idempotencyKey: `investigate:${caseId}:${now.getTime()}`,
          // Carried in the job, so a retried run reads the photos again too.
          payload: { caseId, ...(effect.rerun ? { rerun: true } : {}) },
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
          declineReason: effect.status === 'declined' ? result.declineReason : null,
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

  return { ok: true, state: result.state, previousState: expectedState, investigationJobId };
}

/** Only attempts since the last selfie request count, including when a worker reloads the case. */
export function currentSelfieAttempts(tenantId: string, caseId: string) {
  return and(
    eq(livenessSessions.tenantId, tenantId),
    eq(livenessSessions.caseId, caseId),
    sql`${livenessSessions.createdAt} > (
      select coalesce(${cases.selfieRequestedAt}, '-infinity'::timestamptz)
      from ${cases} where ${cases.id} = ${caseId} and ${cases.tenantId} = ${tenantId}
    )`,
  );
}
