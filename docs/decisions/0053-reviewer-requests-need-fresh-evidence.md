# 0053. Reviewer requests need fresh applicant evidence

Status: accepted
Date: 2026-12-17

## Context

A reviewer can send a case back to its applicant and name the steps to redo. The flow previously counted evidence from before that request, so the applicant could submit again without sending what the reviewer asked for. An optional step, such as proof of address, was also ignored by the submission gate.

## Decision

- A request names at least one enabled applicant step. The selected steps, including optional ones, must be completed with evidence sent after the request.
- The case transition records the request time using the database clock. Applicant progress and both submission paths compare evidence timestamps with that case timestamp in the database. A later request replaces the boundary.
- A requested selfie receives a fresh attempt allowance. A document step whose existing upload slot is full cannot be requested; the reviewer can choose another step or decide the case.
- Earlier evidence stays in the case record. The new submission starts another investigation through the existing case transition.

## Consequences

The applicant sees only the selected steps and cannot return the case to review with old evidence. A request refused for invalid or exhausted steps leaves the case in its prior review state. The case keeps the time of the most recent selfie request after submission. The same cutoff governs challenge starts, frames, progress and investigation, including reruns. A request for other steps leaves that cutoff alone. Earlier photographs stay in the case history and cannot supply a later selfie check.
