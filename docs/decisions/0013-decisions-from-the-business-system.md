# 0013. Decisions from the business's own system

Status: accepted
Date: 2026-12-14

## Context

A business that already reviews its customers in its own tools needs to record the outcome in OpenKYC. Typically its staff decline a customer for a reason OpenKYC cannot see, such as the business's risk appetite. The hosted verification services offer this as a "set status" call.

Until now, only a signed-in reviewer could decide, from the console. Checks that cannot be done automatically go to review: liveness that the policy does not trust, proof of address, and photos the server could not read. So most cases wait in the queue, and a business with its own review process had to decide them twice.

[ADR 0003](0003-agents-recommend-people-decide.md) says a person decides, writes a reason, and is recorded as the decision-maker. An API key is not a person, and OpenKYC cannot verify who is behind a call.

## Decision

- A new lifecycle event, `api_decided`, records a decision made by a person in the business's own system. Its route is `POST /api/v1/cases/:id/decision`.
- It is off unless the case's policy turns it on (`apiDecisions.enabled`). Approving is a second switch (`apiDecisions.allowApprove`), because declining is the common need. Policies written before this existed have neither.
- The key needs the `cases:decide` scope.
- Every call names who decided (`decidedBy`, the business's own ID for that person) and gives a written reason. Both are kept in the audit log with the key's ID. OpenKYC does not verify `decidedBy`: the business vouches for it, as it does for the key.
- It applies only to a case in the review queue (`ready_for_review`):
  - A case a reviewer has claimed is theirs (`claimed_by_reviewer`).
  - A case still waiting for the applicant or the checks is not ready (`not_ready_for_decision`).
  - A decided case stays decided. `same_status` and `already_decided` tell the two apart.
- An approval is refused while a possible screening match is unresolved, and always when a sanctions match is confirmed.
- An approval is also refused when the investigation did not finish, or when sanctions screening did not run for every name. No matches means nothing when the list was not loaded or the provider was down. Declines are not limited this way: declining is always the cautious direction.
- Like every policy setting, the switches are read from the version a case was opened under. Turning them on applies to cases opened afterwards; a case already in the queue keeps answering `api_decisions_off`.
- The policy's second-approval rules apply as they do in the console. A decision that needs a second approver waits for one in the console, and the status stays `in_review`.

## Consequences

- A business can keep its own review tools and still have one record of the outcome, with a webhook when it changes.
- An OpenKYC reviewer and the business's system can no longer decide the same case at once: whoever acts first owns it.
- A workspace that turns this on trusts its key holders to name the right person. The audit log shows which key recorded each decision, so a misused key can be traced and revoked.
- There is still no automatic decline. A business that scripts declines through this route is making its own decisions, outside OpenKYC's rules for automatic approval.
