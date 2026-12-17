# Case lifecycle

Status: **proposed**. This is the contract the case engine (roadmap phase 1) will implement. Changes to it need a maintainer's review.

A case moves through an explicit state machine. The state is one column. Every change goes through one pure transition function that owns the table below; nothing else writes the column. Each transition appends an audit entry in the same database transaction.

## States

```ts
type CaseState =
  | 'awaiting_applicant' // waiting for the applicant to submit or to answer a request
  | 'investigating' // checks and agents are running
  | 'ready_for_review' // in a queue, waiting for a reviewer
  | 'in_review' // claimed by one reviewer
  | 'awaiting_second_approval' // a decision waits for a second person
  | 'approved' // final
  | 'declined' // final
  | 'expired' // final: the applicant never finished
  | 'withdrawn'; // final: the operator cancelled
```

Final states never change. Reopening a decided case creates a new case linked to the old one, so the history of the first stays intact.

## Exits and timeouts

Every non-final state has a way out on every real path, and every state that should be brief has a timer. Timers are durable jobs, set in the same transaction as the transition, and cancelled by the next one.

| State | Normal exits | Timer | On timeout |
| --- | --- | --- | --- |
| `awaiting_applicant` | applicant submits | policy `applicant_timeout` (default 14 days), reminders before it | → `expired` |
| `investigating` | all checks finish | policy `investigation_timeout` (default 1 hour) | → `ready_for_review`, flagged incomplete, alert |
| `ready_for_review` | a reviewer claims it; an owner or admin runs the checks again | policy `review_sla` (default 1 working day) | alert the queue owner; state unchanged |
| `in_review` | decide, request information, release | claim lease (default 30 minutes idle) | → `ready_for_review` |
| `awaiting_second_approval` | second approver confirms or disagrees | policy `second_approval_sla` (default 1 working day) | alert approvers; state unchanged |

Any non-final state also moves to `withdrawn` when the operator cancels.

## Transitions

| From | Event | To | Actor | Guard |
| --- | --- | --- | --- | --- |
| `awaiting_applicant` | `applicant_submitted` | `investigating` | applicant, API | required inputs present |
| `awaiting_applicant` | `applicant_timed_out` | `expired` | scheduler | |
| `investigating` | `investigation_completed` | `ready_for_review` | worker | |
| `investigating` | `investigation_completed` | `approved` | worker | policy allows auto-approval for this risk; no possible matches; every check passed; no questionnaire or flow rule sent it to a person; not a run of the checks again |
| `investigating` | `investigation_timed_out` | `ready_for_review` | scheduler | sets `incomplete` flag |
| `ready_for_review` | `rerun_requested` | `investigating` | reviewer | owner or admin; the applicant's files the checks read are still stored |
| `ready_for_review` | `claimed` | `in_review` | reviewer | reviewer has the role for this queue |
| `ready_for_review` | `api_decided` | `approved` / `declined` | API key, for a person the business names | policy allows API decisions (and approvals, for an approval); written reason; a decline names a decline reason, `REQUIREMENTS_NOT_MET` when a sanctions match is confirmed; an approval has no possible or confirmed sanctions match, a finished investigation and finished screening; neither the policy nor the case's rules need a second approver |
| `ready_for_review` | `api_decided` | `awaiting_second_approval` | API key, for a person the business names | as above; the policy or the case's rules need a second approver |
| `in_review` | `released` | `ready_for_review` | reviewer | the reviewer who holds the claim, when one does |
| `in_review` | `claim_expired` | `ready_for_review` | scheduler | |
| `in_review` | `information_requested` | `awaiting_applicant` | reviewer | the reviewer who holds the claim, when one does; written reason and at least one enabled applicant step to redo |
| `in_review` | `decided` | `approved` / `declined` | reviewer | the reviewer who holds the claim, when one does; written reason; an approval has no unresolved screening match; a decline names a decline reason, `REQUIREMENTS_NOT_MET` when a sanctions match is confirmed; neither the policy nor the case's rules need a second approver |
| `in_review` | `decided` | `awaiting_second_approval` | reviewer | as above; the policy or the case's rules need a second approver |
| `awaiting_second_approval` | `confirmed` | `approved` / `declined` | second approver | not the first reviewer; an older approval proposal with an unresolved screening match is refused |
| `awaiting_second_approval` | `disagreed` | `in_review` | second approver | written reason; returns to the first reviewer and clears the proposed decline reason |
| any non-final | `withdrawn` | `withdrawn` | operator, API | written reason |

A decline never happens automatically. A case with a confirmed sanctions match can only be decided by a person.

When a reviewer requests information, the selected steps need evidence sent after that request; earlier uploads, selfie attempts and answers do not complete them. A selected optional step is required for this request. A requested selfie gets its own attempt allowance. A document step cannot be requested once its upload slot has reached the case limit, so the applicant is not sent into a step they cannot complete. See [ADR 0053](decisions/0053-reviewer-requests-need-fresh-evidence.md).

A questionnaire rule (`require_second_approval`) or a flow branch (`require_second_approval`) can ask for a second approver whatever the policy says. Each investigation stores those rules' reasons on the case (`second_approval_reasons`), replacing what an earlier run stored, and every decision on the case, in the console or through the API, then waits for a second approver. A flow branch that routes the case to review (`route_review`, or `require_second_approval`) stops automatic approval even when every check passed. `secondApprovalReasons` in `packages/core/src/state-machine-effects.ts` is the one place that says why a decision needs a second approver; the console uses it to say so before the reviewer decides. See [ADR 0025](decisions/0025-rules-that-need-a-second-approver.md).

`rerun_requested` runs every check again with the document readers and providers set up now, as for a fresh submission: the identity photos are read afresh before the checks run, and the case always returns to the queue for a person. It applies only to a case in the queue, never to one a reviewer holds or one decided. An investigation replaces the previous run's checks, and the screening matches nobody has reviewed for each name it screened; matches a person confirmed, dismissed or escalated stay unless the list entry has changed since, and a confirmed match still stops automatic approval. Each run's sources are kept, and the case page shows the latest run's. See [ADR 0041](decisions/0041-run-the-checks-again.md).

When a current list entry resembles a reviewed match saved before source entry IDs were recorded, it appears as a new pending match on rerun. The earlier review stays on record, but it cannot be tied safely to that entry without the ID.

`api_decided` records a decision a person made in the business's own system ([ADR 0013](decisions/0013-decisions-from-the-business-system.md)). It applies only to a case in the queue: a case a reviewer has claimed is theirs, and the API is refused with `claimed_by_reviewer`.

## Implementation notes

- `transition(case, event, actor, now) → { state, effects } | Refusal` is pure. Effects (set or cancel timers, enqueue work, emit webhooks, append audit) are returned, not performed, and applied in one transaction by the caller.
- The table above is data in `packages/core`. Unit tests run every row and every refused pair.
- Webhook `case.status_changed` fires when the public status changes (`publicCaseStatus` in `packages/core/src/case-status.ts`), not on moves inside one status such as a claim or a pending second approval. It carries an event ID, the previous and new status and state, the trigger, the case's external reference and metadata, and, when the new status is `declined`, the decline reason (`decline_reason` on the case, [ADR 0032](decisions/0032-every-decline-names-a-reason.md)).
- Concurrency: the transition updates the row `WHERE state = <expected>`; a lost race is a refusal the caller reports, not a retry loop.
