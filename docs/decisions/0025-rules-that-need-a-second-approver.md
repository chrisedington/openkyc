# 0025. Rules that ask for a second approver hold every decision on the case

Status: accepted
Date: 2026-12-15

## Context

Questionnaire rules and flow branches can ask for more than the policy does: a questionnaire rule can `require_second_approval`, and a flow branch can `route_review` or `require_second_approval`. The investigation evaluated them and then dropped the result. Only the policy decided whether a decision needed a second approver, and only the policy and the checks' statuses decided whether a case could approve itself. The starter questionnaire's rule for a declared public role (PEP) changed nothing: one reviewer, or the business's own system through the API, could approve the person alone.

## Decision

- A case stores the reasons its rules ask for a second approver, in `cases.second_approval_reasons`. Each investigation writes them, replacing what an earlier run wrote, so a rule that stops applying after the applicant changes an answer stops holding decisions.
- The state machine reads them from the case snapshot. A reviewer's decision and a decision through the API go to `awaiting_second_approval` when there are any, whatever the policy says. Rules can add a second approver; they cannot remove one the policy asks for.
- `investigation_completed` carries the investigation's review reasons. Any one stops automatic approval.
- `secondApprovalReasons` in `packages/core/src/state-machine-effects.ts` is the one function that says why a decision needs a second approver, from the case's rules and the policy. The state machine and the console both call it, so the console says before a reviewer decides what the server will do.
- A flow branch whose condition is the questionnaire's own `second_approval` flag adds no reason of its own: the questionnaire rules that set the flag give theirs.
- Erasing a person clears the stored reasons, as it clears the checks' warnings that hold the same text. The audit entries that recorded them stay, as the log is append-only.

## Consequences

- A workspace whose questionnaire has a `require_second_approval` rule needs two people who can decide, one of them an owner, an admin or a senior reviewer. The console says when nobody else can confirm and links to inviting one.
- Cases investigated before this change have no stored reasons and keep the old behaviour until they are investigated again.
- A case whose investigation timed out (flagged `incomplete`) never had its rules evaluated, so nothing holds its decision for a second approver unless the policy does. Whether such a case should always need one is left to the maintainers.
