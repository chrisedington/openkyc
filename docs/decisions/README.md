# Decision records

Short records of decisions that are hard to reverse: a licence, a dependency, a data model, a trust boundary. One file per decision, numbered, never renumbered.

A record is written in the PR that makes the decision. To change one, add a new record that supersedes it and update the old record's status.

## Format

```md
# NNNN. Title

Status: proposed | accepted | superseded by NNNN
Date: YYYY-MM-DD

## Context
What forces the decision. Facts, not advocacy.

## Decision
What we will do.

## Consequences
What becomes easier, what becomes harder, what we give up.
```

## Index

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-apache-2-license.md) | License under Apache 2.0 | Accepted |
| [0002](0002-monorepo-and-stack.md) | One pnpm monorepo; Astro for the site, Next.js for the app | Superseded by 0005 |
| [0003](0003-agents-recommend-people-decide.md) | Agents recommend; people decide | Accepted |
| [0004](0004-provider-neutral-adapters.md) | Provider-neutral adapters for every outside service | Accepted |
| [0005](0005-runtime-and-app-stack.md) | Bun runtime, Hono API, Vite React app, Drizzle ORM, and oxlint | Accepted |
| [0006](0006-authentication-and-tenancy.md) | Authentication, multi-tenancy, and deployment modes | Accepted |
| [0007](0007-postgres-jobs-and-rls.md) | PostgreSQL durable jobs, row-level security, and envelope encryption | Accepted; RLS superseded by 0009 |
| [0008](0008-workflows-questionnaires-and-decision-models.md) | Workflows, questionnaires, and hybrid decision-model agents | Accepted |
| [0009](0009-application-layer-tenant-isolation.md) | Tenant isolation in the application, without row-level security | Accepted |
| [0010](0010-server-side-face-checks.md) | Face checks and document reading on the server with pinned open models | Accepted |
| [0011](0011-verification-results-come-from-the-server.md) | Verification results come from the server; liveness is a guided head turn | Accepted; proof of address PDFs superseded by 0040 |
| [0012](0012-check-reason-codes.md) | Every check result carries stable reason codes, part of the public API | Accepted |
| [0013](0013-decisions-from-the-business-system.md) | A person in the business's own system may decide a queued case through the API, when the policy allows it | Accepted |
| [0014](0014-audit-chains.md) | Each case has its own audit chain, written under a lock and ordered by a sequence | Accepted |
| [0015](0015-findings-sealed-at-rest.md) | What checks read from documents and registries is sealed with the tenant's key | Accepted |
| [0016](0016-erasure-keeps-the-decision.md) | Erasing a person removes what describes them and keeps what was decided | Accepted |
| [0017](0017-sanctions-lists-per-workspace.md) | Each workspace keeps its own sanctions lists | Accepted |
| [0018](0018-phone-handoff.md) | A computer hands the hosted flow to a phone with the same link, drawn as a QR code in the page | Accepted |
| [0019](0019-applicant-consent.md) | The hosted flow takes nothing until the person agrees to a notice the server wrote | Accepted; layout amended by 0042 |
| [0020](0020-auth-organization-endpoints-closed.md) | The auth library's organization endpoints are closed | Accepted |
| [0021](0021-team-invitations.md) | An invitation names an address, and only its owner can use it | Accepted |
| [0022](0022-no-monitoring-until-built.md) | Ongoing monitoring is refused until it is built | Accepted |
| [0023](0023-workspace-branding.md) | Workspaces brand the applicant page, and logos are redrawn on the server | Accepted |
| [0024](0024-outbound-address-checks.md) | Outbound calls connect only to addresses checked after DNS | Accepted |
| [0025](0025-rules-that-need-a-second-approver.md) | Rules that ask for a second approver hold every decision on the case | Accepted |
| [0026](0026-new-cases-use-the-newest-version.md) | New cases use the newest published version of a flow, policy and questionnaire | Accepted |
| [0027](0027-closed-cases-lose-personal-data-after-their-period.md) | Closed cases lose their personal data after their policy's period | Accepted |
| [0028](0028-decision-models-answer-together.md) | Several decision models can answer together, and the most cautious answer counts | Accepted |
| [0029](0029-model-requests-go-where-the-instance-says.md) | Model requests go only where the instance says, with the workspace's own key | Accepted |
| [0030](0030-automatic-approval-can-need-two-models.md) | A policy can approve on its own only when two or more models judge | Accepted |
| [0031](0031-built-in-liveness-counts-by-default.md) | The built-in selfie check counts by default | Superseded by 0055 |
| [0032](0032-every-decline-names-a-reason.md) | Every decline names a reason the business can pass on | Accepted |
| [0033](0033-cloud-sign-up.md) | In cloud mode, people sign up and create their own workspaces | Accepted |
| [0034](0034-api-writes-only-from-trusted-pages.md) | API writes are accepted only from the console's own pages | Accepted |
| [0035](0035-console-names-its-workspace.md) | The console names the workspace it shows on every request | Accepted |
| [0036](0036-second-factor-without-a-password.md) | People without a password can use an authenticator app, and the operator can take it away | Accepted |
| [0037](0037-ip-location-on-the-server.md) | Applicants' IP addresses are placed on the server, with DB-IP's free databases | Accepted |
| [0038](0038-setup-checklist-warns-never-blocks.md) | A workspace's setup checklist warns, never blocks, and reads the investigation's own rules | Accepted |
| [0039](0039-case-properties-from-metadata.md) | A case's properties are its metadata, shown by what each value looks like | Accepted |
| [0040](0040-proof-of-address-pdfs-read-in-the-worker.md) | Proof of address PDFs are read in the worker | Accepted |
| [0041](0041-run-the-checks-again.md) | Running a case's checks again | Accepted |
| [0042](0042-one-thing-per-applicant-screen.md) | One action per applicant screen, and the notice in layers | Accepted |
| [0043](0043-record-checks.md) | Record checks: a person's details against official and credit records | Accepted |
| [0044](0044-verifynow-record-checks.md) | VerifyNow for South African ID checks, compared on the server | Accepted |
| [0045](0045-twilio-identity-match.md) | Twilio Identity Match: a person's details against their mobile carrier's records | Accepted |
| [0046](0046-hosted-flow-asks-home-address.md) | The hosted flow asks for the home address the business did not send | Accepted |
| [0047](0047-registry-identity-matches-applicant.md) | Registry identity must match the applicant | Accepted |
| [0048](0048-passkey-deletion-uses-local-guard.md) | Passkey deletion uses the local guard | Accepted |
| [0049](0049-last-usable-sign-in-method.md) | Keep the last usable sign-in method | Accepted |
| [0050](0050-browser-sessions-do-not-retrieve-provider-tokens.md) | Browser sessions do not retrieve provider tokens | Accepted |
| [0051](0051-freeze-screening-when-a-decision-begins.md) | Freeze screening when a decision begins | Accepted |
| [0052](0052-approval-waits-for-screening-resolution.md) | Approval waits for screening resolution | Accepted |
| [0053](0053-reviewer-requests-need-fresh-evidence.md) | Reviewer requests need fresh applicant evidence | Accepted |
| [0054](0054-completion-links-return-only-completion-details.md) | Completion links return only completion details | Accepted |
| [0055](0055-built-in-selfies-need-review-by-default.md) | Built-in selfies need review by default | Accepted |
| [0056](0056-record-checks-require-recorded-agreement.md) | Record checks require recorded applicant agreement | Accepted |
| [0057](0057-twilio-needs-more-than-a-surname.md) | Twilio needs more than a matching surname | Accepted |
| [0058](0058-device-id-is-random-per-browser.md) | The device id is random and kept in the browser | Accepted |
| [0059](0059-externally-managed-cases.md) | Keep one service in charge of a copied case | Accepted |
