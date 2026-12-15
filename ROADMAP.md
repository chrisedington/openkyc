# Roadmap

OpenKYC is built one layer at a time. The website's roadmap page reads from `apps/www/src/content/roadmap.ts`: keep the two in step.

## Phase 0: Foundations (done)

The decisions that everything else builds on, made in public.

- [x] Vision, product definition and architecture
- [x] Case lifecycle as an explicit state machine
- [x] Threat model and data-handling rules
- [x] Brand, website and contribution guide
- [x] Decisions: runtime stack, Better Auth, Postgres job queue, tenant isolation, workflows and decision models

## Phase 1: Case engine (done)

The core every check plugs into, usable without any agent.

- [x] Tenants, roles, passkeys, email OTP, Google OAuth, TOTP MFA and step-up sessions
- [x] Cases, queues, second approvals and requests for information
- [x] Policies as code, versioned workflows and conditional questionnaires
- [x] Append-only hash-chained audit log, REST API, TypeScript SDK and signed webhooks

## Phase 2: KYB agent (done)

The first agent: business verification, where manual work hurts most.

- [x] Registry adapters: UK Companies House, GLEIF, France Annuaire and EU VIES
- [x] Ownership resolution through holding companies
- [x] Screening adapters for self-hosted sanctions lists, OpenSanctions and GDELT adverse media
- [x] Case agent with calibrated decision models, replayable trace and a public eval suite

## Phase 3: KYC (done)

Verifying people, with a calm applicant experience and pluggable providers.

- [x] Hosted, embeddable applicant flow with mobile QR handoff
- [x] Document reading with ICAO MRZ validation and proof of address
- [x] Selfie / liveness step and device & IP intelligence report
- [x] Visual Simple + Advanced workflow builder and dynamic questionnaire builder

## Phase 4: Operate (in progress)

Running OpenKYC for years, not just for onboarding.

- [x] One-command single-host Docker Compose self-hosting with Caddy TLS
- [x] Scoped MCP server for your own agents
- [x] `self_hosted` and `cloud` deployment modes on the same open code
- [x] Cloud sign-up: people create and own their workspaces
- [ ] Cloud operations: billing and plan limits, an operator's view of every workspace, suspending and deleting workspaces
- [ ] Scheduled ongoing sanctions re-screening and periodic case review automation
- [ ] Additional registry and eID adapters contributed by operators

## How priorities are set

By what operators and reviewers hit in practice. An issue that describes a real problem, with fictional data, moves things faster than a feature list.
