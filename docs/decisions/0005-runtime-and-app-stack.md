# 0005. Bun runtime, Hono API, Vite React app, Drizzle ORM, and oxlint

Status: accepted (supersedes 0002 for `apps/web`, `apps/worker`, and `packages/db`)
Date: 2026-12-14

## Context

OpenKYC needs a reviewer dashboard, a hosted applicant flow, a REST API with signed webhooks, a durable background worker, an agent runtime, an SDK, and an MCP server. All of these share the same case state machine, workflow evaluator, questionnaire schemas, and validation rules.

We evaluated building the backend in Go or Rust versus keeping one TypeScript stack on Bun with native-speed tooling.

- A separate Go or Rust backend would duplicate the domain model, state machine, policy evaluator, and input schemas, and still require a TypeScript runtime for the AI SDK, decision-model SDK, MCP server, and web application. That conflicts with single-host self-hosting simplicity.
- A unified TypeScript stack on Bun lets `packages/core` act as the single source of truth across API, worker, UI, SDK, and MCP, while native-compiled tools (Bun, oxlint, Vite, Tailwind CSS v4) keep builds, linting, and runtime execution fast.
- Next.js App Router couples the API, session handling, and static assets tightly to one meta-framework. Serving a Vite React 19 SPA alongside a Hono HTTP server keeps the API framework-light, cleanly testable in isolation, and deployable as one container.
- Drizzle ORM produces readable SQL migrations, works natively on both Bun and Node without a separate binary query engine, supports PostgreSQL row-level security sessions cleanly, and integrates directly with our auth library.

## Decision

- Keep the pnpm monorepo workspace (`apps/*`, `packages/*`) with exact versions and `apps/www` on Astro.
- Build `apps/web` as a **Vite + React 19 + Tailwind CSS v4** frontend paired with a **Hono** server running on **Bun** (with Node fallback for tests/tooling). In production one container serves `/api/*`, `/verify/*`, and the dashboard SPA.
- Run `apps/worker` on **Bun** from the same container image using a separate entrypoint.
- Use **Drizzle ORM** with `pg` in `packages/db` for schema, SQL migrations, and tenant-scoped data access.
- Use **oxlint** for fast static analysis and **Vitest** + **Playwright** for unit, integration, and end-to-end tests.

## Consequences

- One language and one domain package (`packages/core`) across the entire product; zero duplicate validation logic.
- Single-host Docker deployment needs only Postgres, object storage (or encrypted local volume), the web container, and the worker container.
- `apps/web` does not rely on server-component coupling; the REST API is first-class and identical for the UI, SDK, and MCP server.
