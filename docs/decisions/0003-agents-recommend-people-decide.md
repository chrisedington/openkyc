# 0003. Agents recommend; people decide

Status: accepted
Date: 2026-12-14

## Context

Agents can now do most of the research in a KYC or KYB case. Regulators and auditors expect a business to explain each decision, and a wrong decline harms a real person. Models can be wrong, and documents can carry instructions aimed at them.

## Decision

- Agents investigate, cite evidence and recommend. They never decide.
- A person approves or declines, writes a reason, and is recorded as the decision-maker.
- A tenant's versioned policy may allow automatic approval for low-risk cases where every check passed and there are no possible matches. Declines and confirmed sanctions matches always need a person.
- Every finding must cite evidence stored on the case. The system rejects findings whose citations do not resolve; this is enforced in code, not in a prompt.

## Consequences

- Reviewers stay in the loop, so throughput gains come from faster review rather than from skipping it.
- Each automatic approval is traceable to a policy version that a person signed off.
- Some operators will want fully automatic declines. OpenKYC will not offer them.
