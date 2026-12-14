# Architecture

Status: **proposed**. Nothing below `apps/www` is built yet. Each choice marked *decision needed* gets a record in [`decisions/`](decisions/) before code depends on it.

## Shape

```mermaid
flowchart LR
  subgraph Clients
    A[Applicant flow]
    R[Reviewer dashboard]
    API[Operator backend]
    MCP[Operator agents]
  end
  subgraph OpenKYC
    W[apps/web<br/>Next.js]
    K[apps/worker<br/>durable jobs]
    M[packages/mcp]
    DB[(Postgres)]
    S[(S3-compatible storage)]
  end
  P[Providers via adapters<br/>registries · screening · ID vendors · models]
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

The core needs only Postgres, S3-compatible storage, the web app and the worker. Everything else is an adapter that stays off until configured.

## Repository layout

| Path | Purpose | Status |
| --- | --- | --- |
| `apps/www` | Marketing site. Astro, static, no client framework. | Built |
| `apps/web` | Reviewer dashboard, hosted applicant flow, REST API, webhooks. Next.js 16 with the App Router. | Planned |
| `apps/worker` | Runs checks, agent steps and provider calls as durable jobs. | Planned |
| `packages/core` | Domain types, the case state machine, policy evaluation. No I/O. | Planned |
| `packages/db` | Prisma schema, migrations and tenant-scoped data access. | Planned |
| `packages/adapters` | Provider-neutral interfaces and their implementations. | Planned |
| `packages/agents` | Agent definitions, tools, prompts and the eval suite. | Planned |
| `packages/sdk` | TypeScript client and webhook signature verification. | Planned |
| `packages/mcp` | MCP server exposing scoped case tools. | Planned |
| `brand` | Logo sources, generator scripts and brand rules. | Built |
| `docs` | Architecture, lifecycle, threat model, data handling, decisions. | In progress |

## Web app

- Next.js 16. Request gating (session, tenant resolution) lives in `proxy.ts`; Next 16 replaced `middleware.ts` with it.
- Tenant comes from the server-side session. The Host header may route a tenant's custom domain to its flow, and is never used to build a URL.
- All absolute URLs that leave the server go through one `appUrl()` helper reading `APP_URL`. Startup fails if it is unset in production.
- Auth: email sign-in and SSO (OIDC, later SAML) for reviewers; API keys scoped per tenant and per permission. *Decision needed: auth library.*

## Data

- Postgres with Prisma. Every tenant-owned table has `tenant_id`; data access goes through helpers that require a tenant context. Postgres row-level security as a second layer. *Decision needed: RLS from day one or after the first release.*
- Files in S3-compatible storage (MinIO locally). Documents and sensitive fields use envelope encryption: a data key per tenant, wrapped by a master key from a local keyfile or the operator's KMS.
- The audit log is an append-only table; each entry stores a hash of the previous one per case, so tampering is detectable on export.
- Migrations keep working with the previous release's code, so upgrades can roll.

## Jobs

- A Postgres-backed job queue, so self-hosting needs no extra service. *Decision needed: Graphile Worker or pg-boss.*
- Delivery is at least once; every job is idempotent, keyed by case and step.
- State-machine timers (see [`case-lifecycle.md`](case-lifecycle.md)) are jobs set in the same transaction as the transition.

## Agents

- A **case agent** plans the work against the policy and hands steps to **specialists** (document, registry, ownership, screening). Each specialist is a job with a fixed tool list and access to one case in one tenant.
- Untrusted content (documents, pages, registry text) reaches a model as labelled data, never in the instruction position. Tools are scoped so that a hijacked step has little to misuse.
- Outputs are structured. Every finding must cite evidence IDs that exist on the case; the worker rejects findings whose citations do not resolve.
- Models sit behind a provider-neutral interface. The model, prompt version and tool versions are pinned per run and stored on the trace, so a run can be replayed.
- Prompts live in versioned files. A prompt or model change runs the eval suite (synthetic cases, fictional data) and reports the comparison in the PR.

## Adapters

Families: `registry`, `screening`, `identity` (document and liveness vendors), `media`, `storage`, `kms`, `model`. Each adapter declares its capabilities, takes configuration from tenant settings, and is tested offline against recorded fixtures. See [ADR 0004](decisions/0004-provider-neutral-adapters.md).

## Observability

Structured logs with case and tenant IDs, never names or document contents. Metrics for queue depth, timer firings, provider latency and error rate, and agent cost per case.
