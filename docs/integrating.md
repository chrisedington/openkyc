# Integrating OpenKYC

How a business's own system verifies a customer with OpenKYC: open a case, send the customer to verify, hear when the status changes, and read the result. Everything here works with an API key. Create one under **Settings → API keys**.

Every request carries the key as a bearer token:

```sh
curl https://kyc.example.com/api/v1/cases/case_9f2c1a7b0d3e/decision \
  -H "Authorization: Bearer okyc_live_…"
```

Errors are JSON with a stable `error` code and a `message` for people: `{ "error": "same_status", "message": "…" }`. Branch on `error`, not on `message`.

## 1. Open a case

`POST /api/v1/cases` (scope `cases:write`)

```json
{
  "subjectType": "person",
  "person": {
    "fullName": "Anna Maria Eriksson",
    "dateOfBirth": "1974-08-12",
    "nationality": "UTO",
    "idNumber": "ZE184226B",
    "idCountry": "UTO",
    "email": "anna@example.com"
  },
  "externalRef": "acct_1001",
  "returnUrl": "https://shop.example.com/onboarding/done",
  "metadata": { "accountId": "acct_1001", "plan": "growth" }
}
```

| Field | What it does |
| --- | --- |
| `person` / `business` | What the customer told you. The server compares it with what it reads from their documents: name, date of birth, ID number and issuing country. A mismatch sends the case to review with a reason code. Countries take the ISO two-letter code or the three-letter one passports use (`IR` or `IRN`). A policy's high-risk countries and a flow's country branches apply when any country on the case is listed: the nationality, `idCountry`, the address, the document's issuing country or a business's jurisdiction. Send `person.address` when you have it. When the flow asks for proof of address or a records check and you sent none, the hosted flow asks the person for their home address first; one you sent is never shown to them to change. A PDF proof of address is read for the applicant's name, that address and a recent date. A reading that finds all three passes only where the policy sets `autoApprove.trustAddressProof`, which is off by default because a forged PDF can state the right details; otherwise a person confirms the document (`PROOF_OF_ADDRESS_NOT_ACCEPTED`). When the flow includes the records check, the address, phone number and `idNumber` you send are what record sources such as credit bureaus compare: a check that needs a detail the case does not have is not asked (`RECORD_DETAILS_MISSING`). |
| `workflowId` | Which flow to use: the id of any of its versions, so the id can stay in your configuration while the flow is edited. The case gets the flow's newest published version, with that version's policy and questionnaire. Leave it out to use the workspace's first flow for the subject type, the starter flow in a new workspace. |
| `externalRef` | Your own ID for this customer, up to 120 characters. Returned in every read and webhook. |
| `returnUrl` | Where the customer goes when they finish. Must be `https://`; `http://localhost` is accepted for testing. |
| `metadata` | Up to 50 flat keys of your own (strings up to 500 characters, numbers, true or false, null), at most 8 KB in all. Shown to reviewers as the case's properties (see below) and echoed in every read and webhook, so do not put personal data here. |

### Properties on the case page

Reviewers see `externalRef` and `metadata` on the case page as its properties, each with a copy button. How a value is shown depends on what it looks like:

| You send | Shown as |
| --- | --- |
| `"https://admin.example.com/accounts/1001"` | A link that opens in a new tab. Only `https://` (or `http://localhost`) addresses without a username or password. |
| `"3f2504e0-4f89-11d3-9a0c-0305e82c3301"`, `"acct_1001"` | An ID: a UUID, or one word with a digit in it. |
| `"2026-12-16"`, `"2026-12-16T09:30:00Z"` | A date, or a date and time. |
| `42`, `true`, `null` | The number, Yes or No, or Not set. |
| Anything else | Text. |

Keys become labels: `accountId` reads "Account ID", `store_url` "Store URL". A link back to the record in your own system saves a reviewer from looking it up by hand.

The answer, `201`:

```json
{
  "id": "case_9f2c1a7b0d3e",
  "referenceCode": "KYC-7K3M-Q9XD",
  "subjectId": "sub_41d0a2c9e8b7",
  "applicantToken": "…",
  "applicantUrl": "https://kyc.example.com/verify/…",
  "status": "awaiting_applicant"
}
```

Store `id`. Store `applicantUrl` too: it is shown only once, because the server keeps only a hash of the token. If it is lost, withdraw the case and open a new one.

## 2. Send the customer

Redirect the customer to `applicantUrl`, or send it to them. It works on a phone or a computer. The first screen tells them what will be collected and what they agree to, with the rest of the notice (that their face is compared with their document, and how long files are kept) one tap away. Nothing is collected until they agree, and the agreement is recorded on the case's audit trail with the exact notice they were shown. They photograph their document, take a guided selfie, and answer any questions the workflow asks. On a computer the flow first offers a QR code to carry on with the phone's camera; the computer follows along and, when the phone finishes, it is the computer that goes to your `returnUrl`.

When they finish, the last screen shows their reference and a button back to you. It goes to `returnUrl` by itself after 20 seconds, unless they choose to stay. Either way, `caseId` and `status` are added:

```
https://shop.example.com/onboarding/done?caseId=case_9f2c1a7b0d3e&status=processing
```

Treat those parameters as a hint for what to show. Anyone can edit a URL, so read the case before acting on its status.

## 3. Hear when the status changes

Register an endpoint under **Settings → Webhooks**. OpenKYC sends `case.status_changed` each time a case's public status changes:

```json
{
  "id": "evt_5b0e…",
  "event": "case.status_changed",
  "caseId": "case_9f2c1a7b0d3e",
  "referenceCode": "KYC-7K3M-Q9XD",
  "externalRef": "acct_1001",
  "metadata": { "accountId": "acct_1001", "plan": "growth" },
  "previousStatus": "in_review",
  "status": "declined",
  "previousState": "ready_for_review",
  "state": "declined",
  "trigger": "api_decided",
  "declineReason": "DOCUMENT_EXPIRED",
  "occurredAt": "2026-12-14T10:00:00.000Z"
}
```

`declineReason` says why, when the new status is `declined`, and is `null` otherwise (see [decline reasons](#decline-reasons)).

| `status` | Meaning | What to do |
| --- | --- | --- |
| `awaiting_applicant` | Waiting for the customer: they have not finished, or a reviewer asked for more. | Remind them to use their link. `requestedSteps` on the decision read says what was asked for. |
| `processing` | Checks are running. Usually under a minute. An admin can also run a waiting case's checks again, which moves it from `in_review` back to `processing` with `trigger: "rerun_requested"`. | Wait. |
| `in_review` | A person needs to look. | Wait, or decide yourself (see 5). |
| `approved` | Final. | Let them in. |
| `declined` | Final. | Do not let them in. Tell them why with `declineReason`. |
| `expired` | Final. The customer never finished. | Open a new case if they come back. |
| `withdrawn` | Final. You or an operator cancelled it. | Nothing. |

A final status never changes.

**Verify every webhook.** The signature is in `X-OpenKYC-Signature` as `t=<unix seconds>,v1=<hex>`. The hex value is an HMAC-SHA256, keyed with the endpoint's secret, of `<t>.<raw body>`. Check it against the raw bytes before parsing, and refuse timestamps more than five minutes old:

```ts
import { createHmac, timingSafeEqual } from 'node:crypto';

/** True when the request came from your OpenKYC instance and is under five minutes old. */
function isFromOpenKyc(rawBody: string, header: string, secret: string): boolean {
  const fields = new Map(
    header.split(',').map((part) => {
      const [key = '', value = ''] = part.split('=', 2);
      return [key.trim(), value.trim()] as const;
    }),
  );
  const t = Number(fields.get('t'));
  if (!Number.isInteger(t) || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest();
  const given = Buffer.from(fields.get('v1') ?? '', 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const raw = await request.text();
if (!isFromOpenKyc(raw, request.headers.get('x-openkyc-signature') ?? '', secret)) {
  return new Response('invalid signature', { status: 401 });
}
const event = JSON.parse(raw);
```

The secret is shown once, when the endpoint is created. Then press **Send test event** to check your endpoint end to end. A test is signed the same way, is tried once, and carries only these fields; answer it with a `2xx` and ignore any `event` you do not handle:

```json
{ "id": "evt_7a96…", "event": "webhook.test", "occurredAt": "2026-12-14T10:00:00.000Z" }
```

Delivery is at least once. A delivery that fails, or gets no `2xx` within eight seconds, is tried again for about a day: 30 attempts, starting 20 seconds apart and growing to an hour. Retries can arrive after a later event, so:

- drop events whose `id` you have already handled;
- ignore an event whose `occurredAt` is older than the last one you applied for that case;
- better still, read the case (step 4) when an event arrives, and act on what it says now.

Answer with any `2xx` within eight seconds; do slow work after replying. Redirects are not followed, so register the final address: a `3xx` counts as a failure. If your endpoint was down for longer than a day, list the cases changed since then (`updatedSince`, section 6) to catch up.

**Settings → Webhooks** lists the last 50 deliveries, kept for 30 days: what was sent, and for each attempt the status code, the time it took and the start of your endpoint's answer, or why it got none. A delivery that gave up can be sent again from there. It keeps its `id`, so if it did arrive the first time, your duplicate check drops it.

## 4. Read the result

`GET /api/v1/cases/:id/decision` (scope `cases:read`)

```json
{
  "id": "case_9f2c1a7b0d3e",
  "referenceCode": "KYC-7K3M-Q9XD",
  "externalRef": "acct_1001",
  "metadata": { "accountId": "acct_1001", "plan": "growth" },
  "status": "in_review",
  "state": "ready_for_review",
  "requestedSteps": [],
  "checks": [
    { "kind": "id_document", "status": "passed", "reasonCodes": [] },
    { "kind": "liveness_face", "status": "review", "reasonCodes": ["LIVENESS_METHOD_NOT_ACCEPTED"] },
    { "kind": "sanctions_pep", "status": "passed", "reasonCodes": [] }
  ],
  "declineReason": null,
  "createdAt": "2026-12-14T09:58:12.000Z",
  "updatedAt": "2026-12-14T09:59:40.000Z",
  "decidedAt": null
}
```

This read never contains names, document numbers, reviewers' notes or images, so it is safe to store. Each check's `status` is `passed`, `review`, `failed`, `skipped` or `pending`.

`reasonCodes` say why a check did not pass, in stable codes you can branch on. The full list, with a sentence for each, is `CHECK_REASON_CODES` in [`packages/core/src/reason-codes.ts`](../packages/core/src/reason-codes.ts). New codes may be added; treat an unknown one as "a person should look".

The full case (`GET /api/v1/cases/:id`) includes the customer's details and every finding with its evidence. It is meant for reviewers.

### Decline reasons

Every decline names one reason, picked by the reviewer, or by your system when it declines through the API (section 5). The decision read and the webhook carry it as `declineReason`, set only once the status is `declined`. Each comes with a sentence written for the customer, which you can show as it is or translate:

| `declineReason` | For | Sentence for the customer |
| --- | --- | --- |
| `DOCUMENT_UNREADABLE` | People | We could not read your identity document. |
| `DOCUMENT_EXPIRED` | People | Your identity document has expired. |
| `DOCUMENT_NOT_ACCEPTED` | People | We cannot accept this type of identity document. |
| `DOCUMENT_NOT_GENUINE` | Both | We could not confirm that your document is genuine. |
| `DETAILS_MISMATCH` | Both | The details you gave do not match your documents. |
| `SELFIE_MISMATCH` | People | Your selfie does not match the photo on your identity document. |
| `SELFIE_NOT_LIVE` | People | We could not confirm that your selfie was taken live. |
| `ADDRESS_NOT_VERIFIED` | People | We could not verify your address. |
| `BUSINESS_NOT_VERIFIED` | Businesses | We could not verify your business’s registration. |
| `OWNERSHIP_UNCLEAR` | Businesses | We could not confirm who owns or controls your business. |
| `ACTIVITY_NOT_ACCEPTED` | Businesses | We cannot accept your business’s activity. |
| `REQUIREMENTS_NOT_MET` | Both | Your application does not meet our requirements. |

The same list is `DECLINE_REASON_COPY` in [`packages/core/src/decline-reasons.ts`](../packages/core/src/decline-reasons.ts). New reasons may be added; show an unknown one as the last sentence.

A case with a confirmed sanctions match is always declined as `REQUIREMENTS_NOT_MET`, in the console and through the API, so neither OpenKYC nor your system tells the customer about the match. The written `reason` is for your staff and the audit log; it can name findings the customer must not see.

## 5. Decide in your own system (optional)

If your staff review customers in your own tools, they can record the decision in OpenKYC. This is off until an admin turns it on in the policy (**Policies → Accept declines through the API**), and approving is a second switch. The key needs `cases:decide`. See [ADR 0013](decisions/0013-decisions-from-the-business-system.md).

A case keeps the policy version it was opened under. Turn the switches on before you open the cases you want to decide this way: cases already open keep answering `api_decisions_off`.

`POST /api/v1/cases/:id/decision`

```json
{
  "outcome": "declined",
  "reason": "Outside our risk appetite for this sector.",
  "declineReason": "ACTIVITY_NOT_ACCEPTED",
  "decidedBy": "staff_42"
}
```

`decidedBy` is your ID for the person who decided. It is kept in the audit log with the key's ID. A decline needs a `declineReason` from [the list](#decline-reasons); an approval takes none.

The case must be waiting in the review queue. The answer is the new status, or one of these errors:

| HTTP | `error` | Meaning |
| --- | --- | --- |
| 403 | `api_decisions_off`, `api_approvals_off` | The policy does not allow it. |
| 409 | `same_status` | Already decided this way. Nothing changed; add a note instead if you want a record. |
| 409 | `already_decided` | Decided the other way. Decisions are final. |
| 409 | `claimed_by_reviewer` | A reviewer has it open in the console. |
| 409 | `not_ready_for_decision` | Still waiting for the customer or the checks. |
| 409 | `screening_unresolved`, `confirmed_sanctions` | An approval with a screening match open or confirmed. Resolve it in the console. |
| 409 | `sanctions_decline_reason` | A decline of a case with a confirmed sanctions match must use `REQUIREMENTS_NOT_MET`. |
| 409 | `investigation_incomplete`, `screening_not_finished` | An approval for a case whose checks did not all run, such as screening while the list was not loaded. Approve it in the console, where the reviewer sees what is missing. |
| 400 | `validation_error` | `reason` (3 to 1000 characters) or `decidedBy` is missing, a decline has no `declineReason` or an unknown one, or an approval has one. |

Declines have no screening rules: declining is always the cautious direction. They do need the case in the queue. To stop a case that has not got there yet, withdraw it (section 6).

When the policy or one of the case's rules needs a second approver, the answer has `"pendingSecondApproval": true` and the status stays `in_review` until someone confirms it in the console. A rule asks for one when the applicant's answers trigger it, such as the starter questionnaire's rule for a declared public role (PEP), so a decision your staff record for that applicant always waits for a senior reviewer, an admin or an owner in OpenKYC.

## 6. Other calls

| Call | Route | Scope |
| --- | --- | --- |
| Add a note to the case's record | `POST /api/v1/cases/:id/notes` `{ "body": "…" }` | `cases:write` |
| Cancel a case | `POST /api/v1/cases/:id/withdraw` `{ "reason": "…" }` | `cases:write` |
| Read the full case, for reviewers | `GET /api/v1/cases/:id` | `cases:read` |
| Download a photo the customer sent | `GET /api/v1/cases/:id/evidence/:evidenceId/file` | `cases:read` |
| List cases | `GET /api/v1/cases` (filters below) | `cases:read` |

A note is 1 to 10,000 characters (`NOTE_MAX_LENGTH` in the SDK), kept with its line breaks, and can be added in any state, including after the decision. Reviewers see it on the case with "Through the API" in place of a name. Erasing a person keeps notes as part of the record of what was decided, so leave out personal details your record does not need, such as the customer's email address.

A photo is sent as it arrived, after its SHA-256 is checked against the one taken on arrival. If they differ, the answer is `409` with `file_changed`. Every download is recorded in the case's audit log. The full case lists each evidence item with `hasFile`.

Withdrawing answers `{ "status": "withdrawn", "state": "withdrawn" }`, or `409` with `final_state` when the case is already final. It stops the case; the customer's link shows a completion screen without the stored profile or answers, and accepts no more data. It does not erase anything: the case, its evidence and its audit log are kept for the retention periods in the policy. An admin erases a person's data from **People** in the console once their cases are final; see [ADR 0016](decisions/0016-erasure-keeps-the-decision.md) for what that removes and what it keeps.

### Listing cases

`GET /api/v1/cases` returns `{ "cases": [...], "nextCursor": "…" }`, newest change first, 50 to a page. Each item carries `id`, `referenceCode`, `externalRef`, `status` and `state`. It also carries the subject's display name, so treat the list as personal data.

| Query | What it does |
| --- | --- |
| `externalRef=acct_1001` | Your own customer's cases. |
| `subjectId=sub_…` | One person's or business's cases, by the `subject.id` each case carries. |
| `status=in_review` | Cases with that public status. |
| `updatedSince=2026-12-14T00:00:00Z` | Cases changed at or after that time. |
| `limit=200` | Page size, 1 to 200. |
| `cursor=…` | The next page: pass `nextCursor` from the last answer, with the same filters. It is `null` on the last page. |

