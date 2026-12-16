# Moving from Didit

A map from Didit's session API to OpenKYC, for a business that uses Didit's hosted verification today. It covers the calls a typical integration makes. Read [Integrating OpenKYC](integrating.md) first: this page only lists what changes.

## Calls

| Didit | OpenKYC |
| --- | --- |
| `POST /v3/session/` | `POST /api/v1/cases` |
| `GET /v3/session/{id}/decision/` | `GET /api/v1/cases/{id}/decision` |
| `PATCH /v3/session/{id}/update-status/` | `POST /api/v1/cases/{id}/decision`, once the policy allows it |
| `POST /v3/sessions/{id}/reviews/` | `POST /api/v1/cases/{id}/notes` |
| `DELETE /v3/session/{id}/delete/` | `POST /api/v1/cases/{id}/withdraw` cancels the case. To delete the person's data, an admin erases them from **People** in the console once their cases are closed ([ADR 0016](decisions/0016-erasure-keeps-the-decision.md)). |
| `GET /v3/sessions/?vendor_data=…` | `GET /api/v1/cases?externalRef=…` |
| `x-api-key: …` | `Authorization: Bearer …` |

## Creating a session

| Didit field | OpenKYC field |
| --- | --- |
| `workflow_id` | `workflowId` (any version's id names the flow; cases get its newest version), or leave it out for the workspace's first flow |
| `vendor_data` | `externalRef` |
| `callback` | `returnUrl` |
| `metadata` (a JSON string) | `metadata` (an object of up to 50 flat values, shown to reviewers as the case's properties) |
| `contact_details.email` | `person.email` |
| `expected_details.first_name` + `last_name` | `person.fullName` |
| `expected_details.date_of_birth` | `person.dateOfBirth` |
| `expected_details.identification_number` | `person.idNumber` |
| `expected_details.id_country` | `person.idCountry` (ICAO alpha-3) |
| `expected_details.nationality` | `person.nationality` |
| `language` | Not yet: the applicant pages are in English. |
| `contact_details.send_notification_emails` | Not needed: OpenKYC does not email the customer. |

| Didit response | OpenKYC response |
| --- | --- |
| `session_id` | `id` |
| `url` | `applicantUrl` |
| `session_token` | `applicantToken` |
| `status: "Not Started"` | `status: "awaiting_applicant"` |

The return redirect carries `caseId` and `status` where Didit's carried `verificationSessionId` and `status`. OpenKYC's last screen shows the customer their reference with a button back to you, and goes there by itself after 20 seconds.

## Statuses

| Didit | OpenKYC `status` |
| --- | --- |
| Not Started, In Progress | `awaiting_applicant`, then `processing` |
| In Review | `in_review` |
| Approved | `approved` |
| Declined | `declined` |
| Resubmitted | `awaiting_applicant`, with `requestedSteps` set |
| Abandoned, Expired | `expired` |
| Kyc Expired | None: an approved case stays approved. To verify someone again, open a new case. |
| None | `withdrawn`: you withdrew the case before it was decided, and the link stopped working. |

These are all seven values of `status` today.

Two differences matter for state handling:

- **Final means final.** Didit's update-status can change a session that is already decided. OpenKYC never changes an approved or declined case; reopening means a new case.
- **Fewer in-between events.** OpenKYC sends a webhook only when the public status changes, not when a reviewer opens a case.

## Decisions

Didit's decision lists `id_verifications`, `poa_verifications` and so on, each with a `status` and `warnings[].risk`. OpenKYC's lists `checks`, each with a `kind`, a `status` and `reasonCodes`.

| Didit warning | OpenKYC reason code |
| --- | --- |
| `NAME_MISMATCH_WITH_PROVIDED` | `NAME_MISMATCH` (also `DATE_OF_BIRTH_MISMATCH`, `ID_NUMBER_MISMATCH`, `ISSUING_COUNTRY_MISMATCH`) |
| `POOR_DOCUMENT_QUALITY` | `DOCUMENT_PHOTO_QUALITY_POOR` |
| `ADDRESS_MISMATCH_WITH_PROVIDED` | `PROOF_OF_ADDRESS_ADDRESS_NOT_FOUND` (also `PROOF_OF_ADDRESS_NAME_NOT_FOUND`, `PROOF_OF_ADDRESS_TOO_OLD`, `PROOF_OF_ADDRESS_DATE_NOT_FOUND`, and `PROOF_OF_ADDRESS_NO_DECLARED_ADDRESS` when you sent no address). A photo or a scanned PDF gives `PROOF_OF_ADDRESS_NOT_READ`; a PDF that matches, under a policy that does not trust readings, gives `PROOF_OF_ADDRESS_NOT_ACCEPTED`. |

The full list is `CHECK_REASON_CODES` in `packages/core/src/reason-codes.ts`.

## Setting a status

| Didit `new_status` | OpenKYC |
| --- | --- |
| `Declined` | `POST /api/v1/cases/{id}/decision` with `"outcome": "declined"`, for a case in the review queue. Before it gets there, withdraw it instead: the customer's link stops working and the status becomes `withdrawn`. |
| `Approved` | The same call with `"outcome": "approved"`, once the policy allows approvals too. Refused when screening did not run or a match is open. |
| `Resubmitted` | No API call: a reviewer asks the customer for more in the console, and the status goes back to `awaiting_applicant`. |

| Didit field | OpenKYC field |
| --- | --- |
| `comment` | `reason`, 3 to 1,000 characters. A longer comment, such as the letter you sent the customer, goes in a note. |
| None | `declineReason`, required with a decline: one of the [decline reasons](integrating.md#decline-reasons), each with a sentence for the customer. Use it where you showed Didit's decline reason to the customer. |
| None | `decidedBy`, required: your ID for the person who decided. It is recorded with the decision and never shown to the customer. |
| `send_email` | Not needed: OpenKYC does not email the customer. |

A review note (`POST /v3/sessions/{id}/reviews/` with `comment`) becomes `POST /api/v1/cases/{id}/notes` with `body`, up to 10,000 characters. Notes never change the status, and can be added after the decision. Erasing a person keeps their cases' notes, so leave out personal details such as the customer's email address.

Didit refuses a repeated status with HTTP 400. OpenKYC answers `409` with `"error": "same_status"`. Every refusal is in the error table in [Integrating OpenKYC](integrating.md#5-decide-in-your-own-system-optional).

Turn **Accept declines through the API** on before you open the cases you want to decide this way. A case keeps the policy version it was opened under.

## Webhooks

| Didit | OpenKYC |
| --- | --- |
| `webhook_type: "status.updated"` | `event: "case.status_changed"` |
| `webhook_type: "data.updated"` | None. Read the decision when the status changes. |
| `session_id`, `status`, `vendor_data` | `caseId`, `status`, `externalRef` |
| `decision` inside the payload | None. Read `GET /api/v1/cases/{id}/decision` when the status changes. |
| The decline reason inside `decision` | `declineReason`, in the payload and the decision read, once the status is `declined` |
| `X-Signature-V2` with `X-Timestamp`: HMAC-SHA256 of `<timestamp>:<body with keys sorted>` | `X-OpenKYC-Signature: t=…,v1=…`: HMAC-SHA256 of `<t>.<raw body>` |
| Retried twice, over about five minutes | Retried for about a day |

OpenKYC signs the raw body as sent, so there is no JSON canonicalising to match. Keep the raw body, verify, then parse. Both refuse timestamps older than five minutes.

## What is different underneath

- **It runs on your servers.** Document reading, face matching and liveness run in your container. Nothing is sent to a verification vendor unless you configure a screening or registry provider.
- **Built-in liveness is a guided head turn.** No lab has tested it against presentation attacks, as Didit's passive liveness has been. A pass counts towards automatic approval by default; read the limitations in [self-hosting](self-hosting.md#limitations), and turn off `trustBuiltInLiveness` to have a person confirm every selfie.
- **Proof of address is read from PDFs with text only.** The worker matches a PDF's name, address and date against the `person.address` you send. A person still confirms every one unless the policy sets `trustAddressProof`, which is off by default. A photo or a scanned PDF goes to a person; Didit reads those too.
- **No ongoing monitoring.** Screening runs once, when the case is investigated. Didit's ongoing AML monitoring has no equivalent yet: to screen someone again, create a new case.
