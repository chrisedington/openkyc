# 0056. Record checks require recorded applicant agreement

Status: accepted
Date: 2026-12-17

## Context

[ADR 0043](0043-record-checks.md) says a person reads the record-check notice before their details leave the server. The hosted flow records that agreement, but the API can submit a case for investigation without it. The record specialist then sent the person's details to a configured record provider; for Didit it also asserted `consent: true`. The same specialist runs Didit, VerifyNow and Twilio Identity Match.

## Decision

The record specialist asks no record provider unless the case has a recorded applicant agreement to a notice that included record checks. It reports a review finding that explains why no source was asked. The investigation reads the agreement and workflow snapshot from the tenant-scoped case row; callers cannot assert it through an API request. Other checks continue to run. An existing case can be returned to the applicant to read and agree to the notice, then the checks can run again if its workflow includes record checks.

## Consequences

An API-only case with record checks enabled no longer sends personal details to a record provider or treats a record check as passed without the applicant's agreement. The business must obtain that agreement through a hosted flow whose notice includes record checks before the provider check can run. Existing results are not rewritten.
