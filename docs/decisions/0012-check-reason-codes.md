# 0012. Reason codes on every check

Status: accepted
Date: 2026-12-14

## Context

Each check result says what it found in `detail` and `warnings`. Those are sentences for a reviewer: they change wording over time, and they may include what was read from a document, such as a name or a document number.

A business's own system needs to know why a check did not pass. It shows the customer a useful message, decides whether to ask for a new photo, and keeps a record without storing personal data. Parsing reviewer prose for that is fragile, and it copies personal data into the business's systems.

## Decision

- Every check result carries `reasonCodes`: stable SCREAMING_SNAKE_CASE codes for what it found, such as `DOCUMENT_EXPIRED`, `FACE_MISMATCH` or `PROVIDER_UNREACHABLE`.
- The catalogue is `CHECK_REASON_CODES` in `packages/core/src/reason-codes.ts`. It is the single source, with one plain sentence per code. The database column and the API read from it.
- A check that does not pass has at least one code. A pass normally has none.
- A code describes a finding, not a status. The same code can appear on a check that went to review or on one that failed.
- Codes are part of the public API. A code is never renamed or given a new meaning. New codes may be added, so clients treat an unknown code as "a person should look". To retire a code, stop emitting it and leave it in the catalogue.

## Consequences

- The decision read (`GET /api/v1/cases/:id/decision`) can show why a case is waiting without any personal data.
- Adding a check means adding its codes to the catalogue, and the tests require one for every outcome that does not pass.
- Some findings share a code across checks, such as `PROVIDER_UNREACHABLE`. The check's `kind` says which source it was.
