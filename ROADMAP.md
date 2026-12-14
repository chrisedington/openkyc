# Roadmap

OpenKYC is built one layer at a time. The order is firm; dates are not promised. The website's roadmap page reads from `apps/www/src/content/roadmap.ts`: keep the two in step.

## Phase 0: Foundations (in progress)

The decisions that everything else builds on, made in public.

- [x] Vision, product definition and architecture
- [x] Case lifecycle as an explicit state machine
- [x] Threat model and data-handling rules
- [x] Brand, website and contribution guide
- [ ] Decisions: auth library, job queue, row-level security timing

## Phase 1: Case engine (next)

The core every check plugs into, usable without any agent.

- Tenants, roles and sign-in
- Cases, queues, second approvals and requests for information
- Policies as code, versioned and reviewed
- Append-only audit log, API and signed webhooks

## Phase 2: KYB agent

The first agent: business verification, where manual work hurts most.

- Registry adapters, starting with UK Companies House and GLEIF
- Ownership resolution through holding companies
- Screening adapter for self-hosted sanctions and PEP data
- Case agent with a replayable trace, and a public eval suite

## Phase 3: KYC

Verifying people, with the vendor you already trust.

- Hosted, embeddable applicant flow
- Adapters for document and liveness vendors
- Document reading with MRZ validation
- Proof of address

## Phase 4: Operate

Running OpenKYC for years, not just for onboarding.

- Ongoing monitoring and periodic review
- One-command self-hosting with backups
- MCP server for your own agents
- Optional managed cloud, on the same open code

## How priorities are set

By what operators and reviewers hit in practice. An issue that describes a real problem, with fictional data, moves things faster than a feature list.
