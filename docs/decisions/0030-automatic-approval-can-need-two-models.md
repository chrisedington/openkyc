# 0030. A policy can approve on its own only when two or more models judge

Status: accepted
Date: 2026-12-15

## Context

[ADR 0028](0028-decision-models-answer-together.md) lets several decision models judge a case together, the most cautious answer counting. A workspace that sets up two models still approves cases on its own when only one, or none, is set up later: with none, the built-in rules judge. Without a model, a document's tamper risk comes from its MRZ alone, so a KYC case can be approved with no model having looked at it.

A workspace that relies on several models agreeing needs a way to say that automatic approval depends on them.

## Decision

- **A policy rule, `autoApprove.requireConsensus`,** off by default. With it on and automatic approval allowed, a case goes to a person unless two or more models judge it. The reason names the policy version and how many models could judge, and it is kept on the case and in its audit entry like any other review reason.
- **It counts the models that can judge in the investigation, not the votes on each check.** A consensus fails closed (ADR 0028): if any model fails, no judgment is made, so every judgment in a run carries one answer from each model set up. The count is therefore the same for every check in the run. Each decision adapter says how many models can answer it: none for the built-in rules, one for a single model, the sum of its members for a consensus. A model set to judge that cannot be asked, such as one with no usable key, counts as none. Otherwise one working model and one broken one would make up the two, and a case with nothing to judge would be approved on the strength of a model that cannot answer.
- **It applies whether or not the case had anything to judge.** A case with no document, no website text and no news still waits for a person when too few models are set up. This never approves more than the policy would without the rule, and it needs no record of which checks were judged.
- **One place decides.** `consensusReviewReason` in `@openkyc/core` returns the reason or nothing; the case agent adds it to the review reasons that both `evaluatePolicy` and the state machine's `canAutoApprove` already refuse on. It applies only to a policy that approves on its own, so a policy that sends every case to a person gets no extra note.
- **The policy page shows the count.** Beside the rule, it reads the same model plan the investigation builds from and says how many models can judge, counting them the same way. When the rule applies with fewer than two, it says every case will wait for a person, with a link that opens Providers in another tab so the unpublished policy stays; the count is read again when the page comes back into view.

## Consequences

- A policy saved before the rule existed has no value for it and reads it as off. Publishing the policy again writes it as off unless an admin turns it on.
- Turning the rule on while fewer than two models can judge sends every case to a person. The policy page says so; the Providers page does not yet warn that removing a model would do the same.
- The rule is per policy, so a workspace can ask for it on its KYC policy and not its KYB policy.
