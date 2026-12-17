# 0054. Completion links return only completion details

Status: accepted
Date: 2026-12-17

## Context

The hosted-flow token remains usable after an applicant submits or a case is withdrawn. Writes stop, but a read of the same link still returned the decrypted profile, questionnaire answers and progress for as long as the case retained them. A completion screen needs the case state, reference and business branding, not those details.

## Decision

While a case is awaiting the applicant, its link returns the full flow needed to continue. In every other state, the flow route returns only the fields used by the completion screen. The phone handoff status route returns only the state. A reviewer request moves the case back to awaiting the applicant and restores the full flow through the existing case transition.

## Consequences

A retained link cannot read the applicant's stored profile or questionnaire after the case leaves the applicant stage. The completion screen and return to the business still work. No stored data or case token changes, and the case's retention policy remains the same.
