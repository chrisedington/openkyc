# 0039. A case's properties are its metadata, shown by what each value looks like

Status: accepted
Date: 2026-12-16

## Context

A business's system opens a case with an `externalRef` and up to 20 flat `metadata` values of its own, such as an account ID. Both were stored, echoed in the decision read and in webhooks, and shown nowhere in the console. A reviewer who wanted the account behind a case had to look it up in the business's own system by hand.

Integrators asked to send more, with types (text, numbers, links, UUIDs), and to see them on the case as properties they can click and copy.

## Decision

- **Properties are `metadata`, not a second field.** The case page shows `externalRef` first, as "Your reference", then each metadata key, labelled from its name (`merchantId` reads "Merchant ID") and sorted by label. Postgres `jsonb` does not keep the order keys were sent in.
- **The type comes from the value, not from a declaration.** `caseProperties()` in core decides how each value is shown:
  - an `https://` address (or `http://localhost`) is a link;
  - a UUID, or one token with a digit in it (`acct_1001`, `INV-2026-0042`), is an ID in monospace;
  - `YYYY-MM-DD` and ISO date-times are dates;
  - numbers, true or false, and null are shown as themselves;
  - everything else is text.

  Integrations keep sending plain JSON, so what an integration sends today still works, and webhooks echo exactly what was sent. Declared types (`{ "type": "link", "value": … }`) would change the contract every integration and webhook consumer reads; this does not.
- **A value is a link only under the same rule as `returnUrl`.** It must parse, use `https` (or `http` on localhost) and carry no username or password. It opens in a new tab with `noopener noreferrer` and shows its host first. Anything else is text, so a `javascript:` value is never clickable.
- **Limits go up, not away.** 50 keys and 8 KB in all, up from 20 and 2 KB; still 500 characters a value and flat. Every webhook carries the metadata, so it stays bounded.
- **Erasure and the end of retention clear `metadata`.** It should hold no personal data, but nothing stops an integration from putting some there. `externalRef` stays, so the business can still match the case to its record.

## Consequences

- A value can be shown as the wrong kind: an order number sent as a number shows as a number, and a word with a digit in it shows as an ID. Both still copy exactly as sent.
- An integration that wants a link must send a full `https://` address.
- Metadata never reaches the investigation, model prompts or the audit log. The case page is the only new place it appears.
- After erasure, the decision read and any later webhook carry `metadata: {}`.
