# 0032. Every decline names a reason the business can pass on

Status: accepted
Date: 2026-12-15

## Context

A decline told the business only that the case was declined. The reviewer's written reason was the record, but it can name findings the applicant must not see, such as a screening match, and it is free text in whatever words the reviewer chose. A business that wants to tell its customer why had nothing safe to show, so it either said nothing or wrote its own guess. Hosted verification services send a decline reason with the decision, and a business moving from one uses it in the email or screen that tells its customer.

## Decision

- **A fixed list of reasons, `DECLINE_REASONS`,** in `@openkyc/core`, each with a label for the reviewer, a sentence for the applicant and the kinds of case it fits: document, details, selfie and address reasons for people, registration, ownership and activity reasons for businesses, and a general reason for both. The sentence is written to be shown as it is, and says what went wrong without naming a check, a list or a person.
- **Every decline names one.** The state machine refuses a decline without one, from the console (`decided`) and through the API (`api_decided`); the console route and `RecordDecisionSchema` also refuse an approval that names one. The reason is on the case row as `decline_reason`, set by the decline or the proposal that waits for a second approver, kept if they confirm and cleared if they return it.
- **A confirmed sanctions match gets the general reason only.** `REQUIREMENTS_NOT_MET` is the one reason allowed when the case has a confirmed sanctions match, in the state machine, so neither path can decline in a way that tells the applicant about the match. The console offers only that reason, and says why.
- **The business reads it in two places:** `declineReason` on the decision read and on the `case.status_changed` webhook, set only when the status is `declined` and `null` otherwise. The audit entry of the decision records it too.
- **OpenKYC does not show it to the applicant itself.** The business decides what to tell its customer and in what language; the applicant's finish screen stays as it was.

## Consequences

- Clients of the decision API must send `declineReason` with a decline. A client that declined without one now gets `400 validation_error` and must pick one.
- Cases declined before this change have no reason, and read `declineReason: null`.
- The list is in English. A business that speaks to its customers in another language maps the codes to its own sentences; the codes are stable, and new ones may be added.
- The written reason is unchanged: it stays required, is still kept with the decision and in the audit log, and is still returned with the full case to reviewers.
