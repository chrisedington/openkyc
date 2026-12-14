# Product definition

What OpenKYC does, in the words the code will use. The design here is the target; `ROADMAP.md` says what exists. Change this file in the same PR as any change to the concepts below.

## Concepts

| Term | Meaning |
| --- | --- |
| **Tenant** | One operator's workspace: its users, policies, cases and keys. Nothing crosses between tenants. |
| **Subject** | Who is being verified: a **person** (KYC) or a **business** (KYB). A business case links to the people and companies that own or control it. |
| **Case** | One verification of one subject at one time, from first contact to decision. The unit of work, review and audit. |
| **Policy** | A versioned file that says what a case must establish, which checks run, which outcomes may be automatic, when a second approver is needed, and how long data is kept. |
| **Check** | One question a policy asks, such as "is the company active in its registry?" A check produces a result and links the evidence behind it. |
| **Evidence** | A document, registry record, list entry, vendor result or web page, stored with where and when it was fetched. |
| **Agent run** | One pass of the agents over a case. Every plan, tool call, input, output and model version is recorded as a **trace**. |
| **Recommendation** | The agents' proposed outcome, with reasons that each cite evidence. |
| **Decision** | A person's approve, decline or request for information, with a written reason. Final decisions are immutable; reopening creates a new linked case. |
| **Audit log** | The append-only record of everything that happened to a case, by whom or by what. |
| **Adapter** | A provider-neutral interface to an outside service: registries, screening data, identity vendors, media search, storage, models. |

## Case lifecycle

A case is always in exactly one state. The full transition table, with the actor, guard and timeout for every move, is in [`docs/case-lifecycle.md`](docs/case-lifecycle.md).

```mermaid
stateDiagram-v2
  [*] --> awaiting_applicant
  awaiting_applicant --> investigating: applicant submits
  awaiting_applicant --> expired: applicant timeout
  investigating --> ready_for_review: done, or timed out (flagged)
  investigating --> approved: policy allows auto-approval, all clear
  investigating --> awaiting_applicant: more information needed
  ready_for_review --> in_review: reviewer claims
  in_review --> ready_for_review: released or claim expires
  in_review --> awaiting_applicant: reviewer requests information
  in_review --> awaiting_second_approval: decision needs a second approver
  in_review --> approved: approve
  in_review --> declined: decline
  awaiting_second_approval --> approved: second approver confirms
  awaiting_second_approval --> declined: second approver confirms
  awaiting_second_approval --> in_review: second approver disagrees
  awaiting_applicant --> withdrawn: operator cancels (from any open state)
  approved --> [*]
  declined --> [*]
  expired --> [*]
  withdrawn --> [*]
```

Any non-final state can also move to `withdrawn` when the operator cancels the case.

## KYC: verifying a person

Checks a policy can ask for:

- **Identity document.** Fields and the machine-readable zone (ICAO Doc 9303) read and cross-checked, check digits validated, expiry confirmed, data compared with the application. Image forensics come from the configured vendor.
- **Liveness and face match.** Through the configured vendor. The result and a reference to the vendor's evidence are stored on the case.
- **Proof of address.** Name, address and date read from a recent document and compared with the application and the policy's age limit.
- **Screening.** Sanctions, PEP and adverse media, with each possible match shown side by side for a person to confirm or dismiss.

## KYB: verifying a business

- **Registry.** Status, incorporation date, registered address and officers, from the official registry where an adapter exists.
- **Ownership.** Resolved through holding companies to natural persons above the policy's threshold. Where data runs out, the case says so and asks the applicant for documents.
- **Directors and controllers.** Identified and screened. Anyone who needs their own KYC gets an applicant link tied to the same case.
- **Documents.** Certificates, articles and shareholder registers read and compared with the registry.
- **Activity.** The declared business compared with its website and public records; adverse media for the company and its people.

## Surfaces

- **Reviewer dashboard.** Queues, case files with evidence and traces, decisions, second approvals, requests for information.
- **Applicant flow.** Hosted and branded per tenant, or replaced by the operator's own screens on the API. Mobile-first, resumable, asks only what the policy requires.
- **API and webhooks.** Open cases, submit data, read decisions. Webhooks are signed and retried.
- **MCP server.** For operators' own agents, with tokens scoped to what they may do.
- **Policy files.** Reviewed in pull requests like code; each case records the policy version it ran under.

## Non-goals for now

Transaction monitoring, payments, credit decisions, a consumer identity wallet, and building our own liveness or document-forensics models.
