# Vision

**Know your customer. Show your work.**

OpenKYC is an open-source platform for identity and business verification (KYC and KYB), run by agents that investigate each case, cite every source and hand the decision to a person.

## The problem

Every business that moves money, or lets people sell, lend or pay, has to know who it is dealing with. Today that work happens in one of two ways.

- **Closed platforms.** A vendor runs the checks and returns a score. Customers send identity documents to a black box, pay per check, and cannot show an auditor how a decision was reached beyond the vendor's word. Changing vendors means migrating years of case history.
- **Manual review.** Analysts copy data between registry websites, screening tools and spreadsheets. Business verification is the worst of it: ownership charts, registry extracts in five formats, directors in three countries. It is slow, inconsistent and hard to audit.

Language models can now do much of that research. Doing it inside a closed product makes the trust problem worse: the decision logic is harder to see, not easier.

## What we are building

A system where:

1. **Agents do the legwork.** They read documents, query registries, resolve ownership through holding companies and screen every name, the way a careful analyst would.
2. **Every finding is cited.** Each claim on a case points to the document, registry record or list entry it came from. A reviewer checks sources, not prose.
3. **People decide.** Agents recommend. A person approves or declines, writes why, and is accountable. Automatic approval happens only where a team's written policy allows it, and declines always reach a person.
4. **The logic is readable.** Policies are versioned files. The code that applies them is open. An auditor can read both.
5. **The operator owns it.** It runs on the operator's infrastructure, in their region, with their keys, their data providers and their choice of model.

## Who it is for

- Compliance and operations teams at fintechs, marketplaces, payment companies and crypto businesses that verify customers and businesses at volume.
- Engineering teams who want verification as part of their own product, through an API and webhooks, without per-check markup.
- Regulated firms that must show how decisions were made and where customer data lives.

## What OpenKYC is not

- **Not a compliance programme.** Software supports one. The operator decides what their obligations are and whether they meet them.
- **Not a data broker.** OpenKYC does not sell identity data or run a shared database of verified people. Each deployment's data belongs to its operator.
- **Not a liveness or document-forensics lab.** Those are specialised, adversarial problems. OpenKYC integrates the vendors who solve them, behind adapters, and records their results with the evidence.
- **Not a reusable identity wallet.** OpenKYC serves the business doing the checks, not a consumer carrying credentials between services.

## Principles

- Agents recommend; people decide.
- No citation, no claim.
- Documents are data, never instructions.
- Keep less, for less time.
- Tenants never mix.
- No hosted vendor is required to run the core.
- Claim nothing the code cannot do.

## How it is sustained

The software is Apache 2.0 and self-hosting stays free. The plan is an optional managed cloud and support for teams that want them, built from this repository. The core will not depend on any service the project runs.
