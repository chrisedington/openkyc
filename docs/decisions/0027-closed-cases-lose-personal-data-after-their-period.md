# 0027. Closed cases lose their personal data after their policy's period

Status: accepted
Date: 2026-12-15

## Context

A policy listed three retention periods: document images (`documentImagesDays`), extracted data (`extractedDataDays`) and the case record (`caseRecordDays`). The **Data retention** page showed all three for each policy. Only the first did anything: a stored file got a date when it was sent and the worker deleted it after that date. Nothing read the other two, so a case kept the person's details, what was read from their documents and their questionnaire answers for as long as the database existed, while the console said they went after five years.

The case record cannot simply be deleted at the end of a period either. The audit log is append-only and refers to the case, and the record of what was decided is what a business must be able to show later.

## Decision

- **Extracted data.** When a case reaches a final state (approved, declined, expired or withdrawn), the transition function sets `cases.data_retained_until` to that moment plus the `extractedDataDays` of the case's own policy snapshot. A case that is still open has no date and is never touched.
- **Removal.** After that date, the worker's retention job removes what the case holds about the person, using the same code that erases a person (ADR 0016):
  - files, sealed payloads and check findings;
  - questionnaire answers, device reports, ownership nodes, liveness sessions, the recommendation and the agent trace;
  - the screened names, and the matched names of matches no one confirmed.

  It sets `cases.data_removed_at`, clears the date and writes `retention.case_data_removed` to the case's audit chain. Erasure sets `data_removed_at` the same way.
- **What stays.** The case's state and outcome, each check's kind, status and reason codes, decisions, notes and the audit log.
- **The person or business** is removed with their last case: when none of their cases is open or still holds their data.
- **Scheduling.** The hourly sweep queues a workspace's retention job when it has files or closed cases past their date. Each case is its own transaction, files first, so a failure leaves that case due for the next run.
- **`caseRecordDays` is removed** from the policy. The record of what was decided stays while the workspace exists. A person can still be erased sooner from **People** or **Businesses**.
- **Existing cases.** Migration 0022 dates cases closed before this change from their decision, or their last change when they have none. It marks the cases of people already erased as removed.

## Consequences

- The period counts from closing, not from opening. A case that stays open for a year keeps its data for that year plus the period.
- On upgrade, cases that closed longer ago than their policy's `extractedDataDays` lose their personal data at the next sweep, as their policy said they would.
- Photos and files the applicant sends still go on their own date, even while a case is open, as before.
- A business that must keep data for a period after the customer relationship ends, rather than after the check, sets `extractedDataDays` to cover it, or opens a new case when it checks the customer again. OpenKYC does not know when a relationship ends.
- The notes reviewers write stay with the decision. A reviewer who writes personal details in a note keeps them there.
