# Architecture

Status: **implemented**. Core packages, web console, hosted applicant flow, worker, SDK, MCP server and Docker Compose deployment are implemented and tested. Hard-to-reverse choices are recorded in [`decisions/`](decisions/).

## Shape

```mermaid
flowchart LR
  subgraph Clients
    A[Applicant flow]
    R[Reviewer console]
    API[Operator backend]
    MCP[Operator agents]
  end
  subgraph OpenKYC
    W["apps/web<br/>Hono API + Vite React SPA"]
    K["apps/worker<br/>Postgres SKIP LOCKED jobs"]
    M["packages/mcp<br/>scoped MCP tools"]
    DB[("Postgres 17<br/>cases + audit log + queue")]
    S[("S3-compatible storage<br/>encrypted blobs")]
  end
  P["Providers via adapters<br/>registries · screening · media · decision models · LLMs"]
  A --> W
  R --> W
  API --> W
  MCP --> M --> W
  W --> DB
  W --> S
  K --> DB
  K --> S
  K --> P
  W -- signed webhooks --> API
```

The core runs on a single host with Postgres 17, S3-compatible storage (MinIO or local encrypted disk), the web app and the worker. Every external data provider, LLM and decision model sits behind an adapter in `packages/adapters` and stays off until configured.

## Repository layout

| Path | Purpose | Status |
| --- | --- | --- |
| `apps/www` | Marketing site. Astro, static, no client framework. | Built |
| `apps/web` | Reviewer console, hosted applicant flow, REST API, Better Auth, signed webhooks. Hono on Bun + React 19 Vite SPA. | Built |
| `apps/worker` | Durable job runner for agent investigations, state-machine timers, webhook delivery and retention purge. | Built |
| `packages/core` | Pure domain types, case state machine, ICAO MRZ parser, citation validator, workflow & questionnaire evaluators, risk scoring, HMAC & URL helpers. | Built |
| `packages/db` | Drizzle ORM schema, versioned SQL migrations, tenant-scoped `withTenant()` transactions, AES-256-GCM envelope encryption, append-only audit log and `SKIP LOCKED` job queue. | Built |
| `packages/adapters` | Provider-neutral interfaces and implementations: UK Companies House, GLEIF, France Annuaire, EU VIES, local sanctions index, OpenSanctions, GDELT, TypeSafe Jev decision models, OpenRouter / Vercel AI Gateway / Ollama LLMs, S3/local storage, SMTP, device & IP intelligence. | Built |
| `packages/agents` | Case agent, document/registry/ownership/screening specialists, evidence ledger, citation enforcement and offline eval suite. | Built |
| `packages/sdk` | TypeScript REST client and webhook signature verification. | Built |
| `packages/mcp` | Scoped MCP server exposing read, note, investigation and audit-verification tools. | Built |
| `brand` | Logo sources, generator scripts and brand rules. | Built |
| `docs` | Architecture, lifecycle, threat model, data handling, decisions. | Active |

## Web app and authentication

- Hono HTTP server running on Bun (with Node fallback) serving both `/api/*` and the compiled Vite React 19 SPA from one container. See [ADR 0005](decisions/0005-runtime-and-app-stack.md).
- Better Auth handles authentication: passwordless 6-digit email OTP codes, WebAuthn passkeys, Google OAuth, TOTP MFA with encrypted recovery codes, active session inventory, 5-minute step-up verification for sensitive settings, and multi-tenant organizations. See [ADR 0006](decisions/0006-authentication-and-tenancy.md).
- `DEPLOYMENT_MODE=self_hosted` enforces a one-time first-owner claim flow (`/setup`) and closes public signup once claimed. `DEPLOYMENT_MODE=cloud` enables self-service multi-tenant workspaces on the exact same codebase.
- Tenant isolation is enforced on the server from the verified session or SHA-256 hashed API key; client-supplied tenant IDs are never trusted.
- All absolute URLs that leave the server go through `appUrl()` reading `APP_URL`. Startup fails in production if `APP_URL`, `BETTER_AUTH_SECRET` or `OPENKYC_MASTER_KEY` is missing or weak.

## Data and security

- Postgres 17 with Drizzle ORM and versioned SQL migrations. Tenant isolation is enforced in the application: the tenant comes from the session or API key and every query filters on it. See [ADR 0009](decisions/0009-application-layer-tenant-isolation.md).
- Sensitive subject profiles, evidence payloads, what checks found (ADR 0015) and provider credentials use AES-256-GCM envelope encryption with per-tenant data keys wrapped by `OPENKYC_MASTER_KEY`, with tenant-bound additional authenticated data (AAD) and zero-downtime key rotation via `OPENKYC_MASTER_KEY_READ_KEYS`.
- `audit_events` is enforced append-only by a PostgreSQL trigger (`audit_events_no_update`) rejecting `UPDATE` and `DELETE`. Each case's entries, and the workspace's own, form a SHA-256 hash chain, written one at a time under a lock and ordered by `seq`. `/api/v1/audit/verify` checks every chain, or one case's with `?caseId=`. See [ADR 0014](decisions/0014-audit-chains.md).
- Outbound fetches and webhook deliveries pass through `safeFetch()` SSRF guards that block loopback, private, link-local and cloud metadata targets across redirects.

## Jobs and lifecycle

- Postgres-backed durable job queue using `FOR UPDATE SKIP LOCKED` with exponential backoff and idempotency keys. A worker renews a lease on the job it runs; a job whose lease lapses goes back to the queue as a failed attempt. The statuses and moves are in `packages/db/src/job-lifecycle.ts`.
- All case state transitions go through `applyCaseTransition()` backed by the pure state machine in `packages/core/src/state-machine.ts`. State-machine timers (`docs/case-lifecycle.md`) and audit events are committed in the same transaction.

## Agents and decision models

- A **case agent** orchestrates narrow specialists (`document`, `registry/ownership`, `screening/media`) with a shared per-case `EvidenceLedger`.
- Structured classification steps (sanctions false-positive triage, adverse media relevance, business-activity alignment, document risk) use calibrated System One decision models (`TypeSafeJevAdapter`) with deterministic offline fallbacks. See [ADR 0008](decisions/0008-workflows-questionnaires-and-decision-models.md).
- Synthesis and planning use provider-neutral LLM adapters (OpenRouter, Vercel AI Gateway or local Ollama) with deterministic offline synthesis when no LLM is configured.
- Every recommendation claim is validated in code against stored evidence IDs (`validateRecommendationCitations`); uncited claims are dropped before persistence. Untrusted document and web text is isolated as labelled data, never as instructions.

## Observability

Structured JSON logs include tenant, case, job and event IDs — never personal names, email addresses or document contents. Run `pnpm doctor` to verify environment, database, migrations and audit trigger health.
