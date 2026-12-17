# 0043. Record checks: a person's details against official and credit records

Status: accepted
Date: 2026-12-17

## Context

OpenKYC reads a person's document, compares their face with it and screens their name. Nothing confirmed that the details belong to someone a government register, credit bureau or address file knows. Businesses moving from a hosted service expect that check, and in several countries it is how identity is proven without a document.

No public service checks records worldwide on credits with a published price. The ones that cover most countries (Trulioo, IDmerit, GBG and others) quote by contract. Didit sells checks for about 40 countries one at a time from prepaid credit, with a published price for each, and its standalone API can be called without its hosted flow. Each check costs money every time it runs, and each one sends personal data to another company.

## Decision

- **A new check kind, `identity_records`, and a flow step of the same name.** The step runs only for people, never for a business. No starter flow includes it, so no workspace pays for a check it did not choose.
- **A new provider family, `identity_records`, behind the provider-neutral adapter `RecordCheckAdapter`.** Didit is the first provider.
  - A workspace turns on each of the provider's checks one by one on the Providers page. Each is billed separately, so a provider that is on runs nothing until a check is on.
  - The catalogue of checks is a table in `@openkyc/core`, copied from Didit's published service catalogue, with each check's required fields. A row with an unknown field stops the server starting.
  - Left out:
    - checks that need a selfie, fingerprints, a bank account, a vehicle or a field the server does not read;
    - company look-ups and screening lists;
    - death checks, because a stateless request cannot tell their answer apart from a mismatch.
  - The provider cannot be turned on without a key.
- **A check runs only for the countries it answers for.**
  - A civil, tax or passport register answers for the country that issued the person's document: the country the server read, then the application's `idCountry`, then their nationality.
  - A credit bureau, address file or phone file answers for the country they live in: the application's address. With no address, such a check is planned for the identity country and not asked, so the case says the address is missing rather than that the country is not covered.
  - A check whose required details the case does not have is not asked, and so not billed. The check goes to a person with `RECORD_DETAILS_MISSING`.
- **What is sent, and from where.**
  - Names, the date of birth, sex, a passport's number and expiry and a South African ID number come from what the server read off the document when its check digits are valid. Otherwise they come from the application.
  - A national number is sent only to a register of the country whose identity the person holds. The application does not say which country's number it is otherwise.
  - A typed ID number is not sent as a national number when it is the number of the passport the server read. It is sent as a tax number only for Brazil, where people give their CPF as their ID number. For South Africa it is sent only when its own check digit is valid. A malformed number is still billed.
  - The case shows, for each check, which details were typed rather than read.
- **Only the comparison comes back, and only it is kept.**
  - Requests are stateless (`save_api_request: false`), so Didit keeps no session and returns no record. Didit's own approve or decline is switched off and not read.
  - The outcome comes from the comparison alone:
    - `full_match` passes;
    - a partial match, no match or an answer that cannot be read goes to a person;
    - a full match that carries a warning, such as a superseded document, goes to a person;
    - a check that did not answer goes to a person and is not billed;
    - an answer from a Didit sandbox application, which makes its answers up, never counts: it goes to a person as unanswered;
    - a check the account cannot run, such as one Didit has not enabled for it, is reported as a setup problem, not as the case's details being refused.
  - OpenKYC keeps each check's outcome, the per-field results, where each detail came from and the provider's request id. It keeps no values the provider returns.
- **A match never stands in for the document or the selfie.** It shows that a real person holds these details, not that the applicant is that person. The check's claim says so, and the case page says so beside the results.
- **The person is told first.** A person's flow with the step adds a paragraph to the consent notice, so the notice is now version 5. The paragraph says their details may be sent to a verification service to be checked against records. Requests state the person's consent on that basis, as some checks require.
- **A retried job is not billed twice.** Each request carries an idempotency key made from the workspace, the case, the job and the check. A new run, including "Run checks again", is a new job, so it asks and pays again.

## Consequences

- A workspace can confirm people's details in the countries it serves, paying only for the checks it turns on.
- Personal data leaves the server for each check that runs. The notice says so, and the provider is the workspace's own processor under its own contract.
- Coverage is what Didit's catalogue covers. Countries outside it go to a person with `RECORD_NOT_COVERED`, or need a provider added behind the same adapter, such as a direct Home Affairs connection or VerifyNow for South Africa.
- The check table follows Didit's catalogue by hand. A check Didit adds is not offered until the table gains a row; a check it withdraws fails as unanswered until the row is removed.
