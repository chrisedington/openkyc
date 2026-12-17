<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="brand/logo/logo-light.svg">
    <img src="brand/logo/logo-light.svg" alt="OpenKYC" width="360">
  </picture>

  <p><strong>Know your customer. Show your work.</strong></p>
  <p>The open-source agentic KYC and KYB platform.</p>

  <p>
    <a href="#status"><img src="https://img.shields.io/badge/status-alpha-0E7A6D?style=flat-square" alt="Status: alpha" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-0E7A6D?style=flat-square" alt="License: Apache 2.0" /></a>
    <a href="https://github.com/chrisedington/openkyc/discussions"><img src="https://img.shields.io/badge/discussions-join-0B1517?style=flat-square&logo=github" alt="GitHub Discussions" /></a>
  </p>

  <p>
    <a href="#what-it-does">What it does</a> ·
    <a href="#how-it-works">How it works</a> ·
    <a href="#quick-start">Quick start</a> ·
    <a href="#principles">Principles</a> ·
    <a href="#documentation">Docs</a> ·
    <a href="#roadmap">Roadmap</a> ·
    <a href="#security">Security</a>
  </p>
</div>

## OpenKYC

OpenKYC verifies people and businesses with agents that do the legwork and show their work. They read documents, query company registries, trace owners through holding companies and screen every name, then hand a reviewer a recommendation with every source cited. A person makes the call.

It runs on a single host with Postgres, with your data providers and your choice of model, and the decision logic is code and policy files anyone can read.

<p align="center">
  <img src="docs/assets/case-review-concept.png" alt="OpenKYC case review screen showing an agent recommendation with cited sources, verification checks, and a possible sanctions match waiting for a reviewer" width="100%" />
  <br />
  <sub>Fictional sample case (Kestrelmoor Trading Ltd).</sub>
</p>

## Status

**Alpha — runnable and self-hostable.** Core KYC/KYB verification, the reviewer console, the hosted applicant flow, the agentic investigation engine, visual workflow and questionnaire builders, Better Auth (email OTP, passkeys, Google OAuth, TOTP MFA), versioned database migrations, the TypeScript SDK, the scoped MCP server and single-host Docker Compose deployment are implemented and tested.

## What it does

- **KYC**: identity documents with ICAO machine-readable zone (MRZ) validation, selfie/liveness step, proof of address, dynamic conditional questionnaires, device & IP intelligence and screening.
- **KYB**: free global registry adapters (UK Companies House, GLEIF, France Annuaire des Entreprises, EU VIES VAT), recursive beneficial ownership resolution through holding companies, website activity checks and screening of every officer and owner.
- **Screening**: OpenSanctions or a self-hosted `yente`, or a local Postgres index of the sanctions lists each workspace imports, plus optional GDELT adverse media, with each possible match laid out for a person to confirm or dismiss.
- **Agentic investigation**: hybrid System One decision models (TypeSafe Jev) for calibrated triage plus provider-neutral LLMs (OpenRouter, Vercel AI Gateway or local Ollama) with deterministic offline fallbacks and code-enforced evidence citations.
- **Workflows, questionnaires and policies as code**: Simple and Advanced branching workflow builder, dynamic conditional questionnaires with custom risk/status rules, and versioned JSON policies.
- **Case management**: queues, reviewer assignment, second approvals (4-eyes), requests for information (RFI) and replayable agent traces.
- **Security & audit trail**: server-side tenant isolation with cross-tenant tests, AES-256-GCM envelope encryption, append-only hash-chained audit log, SSRF-safe outbound requests and signed webhooks.
- **API, SDK and MCP**: open cases from your product with `@openkyc/sdk` or inspect cases safely from your own agents via `@openkyc/mcp`.

## How it works

```mermaid
flowchart LR
  A["Applicant flow<br/>or your API"] --> C["Case"]
  C --> AG["Agents investigate<br/>documents · registries · ownership · screening"]
  AG --> E[("Evidence<br/>with sources")]
  AG --> R["Recommendation<br/>every claim cited"]
  R --> P{"Your policy"}
  P -- "needs a person" --> H["Reviewer decides<br/>and writes why"]
  P -- "low risk, all clear,<br/>policy allows" --> OK["Approved"]
  H --> L[("Append-only<br/>audit log")]
  OK --> L
```

1. **Collect.** A hosted applicant flow (`/verify/:token` with mobile QR handoff), or your own screens via `/api/v1/cases`, collects what the workflow requires.
2. **Investigate.** The case agent orchestrates narrow specialists with calibrated decision models and records every source in an encrypted evidence ledger.
3. **Apply your policy.** Your versioned policy decides what can be automatic and what requires a reviewer (or two reviewers).
4. **Decide, with evidence.** A reviewer clicks any inline `[n]` citation to inspect the underlying source, resolves screening matches, and approves, declines or requests more information with a written reason.

The case lifecycle is an explicit state machine with an exit and a timeout for every non-final state: [`docs/case-lifecycle.md`](docs/case-lifecycle.md).

## Quick start

### Single-host Docker Compose

```sh
cp .env.example .env
# Fill in APP_URL, POSTGRES_PASSWORD, BETTER_AUTH_SECRET and OPENKYC_MASTER_KEY (openssl rand -hex 32)
docker compose up -d --build
```

Check `docker compose logs web` for your one-time first-owner setup link. [`docs/self-hosting.md`](docs/self-hosting.md) covers TLS, reverse proxies, health checks, upgrades, backups and the limitations to know before real use.

### Local development

Requires Node 26.15.1, Bun 1.4, pnpm 10 and PostgreSQL 17.

```sh
pnpm install
pnpm models:fetch  # Face and OCR models, checked against pinned hashes
pnpm ip-data:fetch # Where applicants connect from: DB-IP's free databases (CC BY 4.0), monthly
cp .env.example .env
pnpm db:migrate
pnpm db:seed       # Fictional demo data (Acme Pay, Kestrelmoor Trading Ltd, Utopia specimen)
pnpm dev           # Reviewer console + API (http://localhost:3000 + Vite HMR)
pnpm dev:worker    # Durable background job worker
pnpm dev:www       # Marketing site (http://localhost:4321)
```

Verification commands:

```sh
pnpm check         # Repository checks, oxlint and workspace typechecks
pnpm test          # Unit, database, adapter, agent eval, SDK, MCP and API tests
pnpm test:e2e      # Playwright end-to-end browser suite
E2E_BROWSER=webkit pnpm test:e2e  # The same suite in firefox or webkit (Chromium by default)
pnpm test:e2e:image  # The same suite against the Docker image (build it first)
pnpm test:e2e:compose  # A production journey through docker-compose.yml (build the image first)
pnpm doctor        # Environment, Postgres, migrations and audit trigger health check
```

## Principles

- **Agents recommend; people decide.** Declines and sanctions matches always reach a person.
- **No citation, no claim.** A finding that cannot point to its evidence is dropped in code before storage.
- **Documents are data.** Text in an upload or a web page cannot instruct an agent.
- **Your infrastructure.** No hosted vendor is required to run the core.
- **Keep less, for less time.** Retention is part of every policy.
- **Tenants never mix.** Every read and write is scoped on the server to the signed-in tenant.

## Repository layout

```
apps/
  web/          Reviewer console, applicant flow, REST API, Better Auth (Bun + Hono + Vite React)
  worker/       Durable jobs: agents, timers, signed webhooks, retention purge
  www/          Marketing site (Astro, static)
packages/
  core/         Domain types, case state machine, MRZ, workflows, questionnaires, citations
  db/           Drizzle schema and migrations, envelope encryption, audit log, job queue
  adapters/     Registries, sanctions/PEP, adverse media, Jev decision models, LLMs, storage, mail
  agents/       Case agent, specialists, evidence ledger, public eval suite
  sdk/          TypeScript API client and HMAC webhook verification
  mcp/          Scoped MCP server for operators' agents
brand/          Logo, generator scripts and brand rules
docs/           Architecture, lifecycle, threat model, self-hosting, decisions
scripts/checks/ Repository checks run in CI
```

## Documentation

| Document | What it covers |
| --- | --- |
| [Vision](VISION.md) | Why OpenKYC exists, who it is for, what it is not |
| [Product definition](PRODUCT.md) | Concepts, checks, surfaces, the case lifecycle |
| [Architecture](docs/architecture.md) | Components, data, jobs, agents, adapters |
| [Self-hosting](docs/self-hosting.md) | Docker Compose, TLS, health checks, what leaves the server, upgrades, backups, limitations |
| [Integrating](docs/integrating.md) | Open cases, send customers, verify webhooks, read decisions, all with an API key |
| [Moving from Didit](docs/migrating-from-didit.md) | Each session API call, field, status and webhook, and its OpenKYC equivalent |
| [Case lifecycle](docs/case-lifecycle.md) | States, transitions, timeouts |
| [Threat model](docs/threat-model.md) | What we protect, from whom, and how |
| [Data handling](docs/data-handling.md) | Rules for contributors and for the product |
| [Decision records](docs/decisions/) | Choices that are hard to reverse |
| [Design](DESIGN.md) and [brand](brand/README.md) | Interface principles, tokens, logo and voice |
| [AGENTS.md](AGENTS.md) | Rules for every change, by people or coding agents |

## Roadmap

| Phase | Focus | Status |
| --- | --- | --- |
| 0 | Foundations: product, architecture, threat model, decisions, brand | Done |
| 1 | Case engine: tenants, auth, cases, policies, audit log, API, SDK | Done |
| 2 | KYB agent: registries, ownership, screening, decision models, evals | Done |
| 3 | KYC: applicant flow, MRZ, questionnaires, workflow builder, device & IP | Done |
| 4 | Operate: Docker self-hosting, MCP, cloud mode, ongoing monitoring (not built yet) | In progress |

Details in [`ROADMAP.md`](ROADMAP.md).

## Security

Please do not open public issues for security problems. Report them privately through [GitHub's vulnerability reporting](https://github.com/chrisedington/openkyc/security/advisories/new). See [`SECURITY.md`](SECURITY.md).

## License

[Apache License 2.0](LICENSE). The licence covers the code; the OpenKYC name and logo are covered in [`GOVERNANCE.md`](GOVERNANCE.md#name-and-logo).

OpenKYC is software, not a regulated service. Your compliance programme, not a tool, decides whether you meet your obligations.
