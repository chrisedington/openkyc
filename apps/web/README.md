# Web app

**Not started.** Planned for roadmap phase 1; see [`ROADMAP.md`](../../ROADMAP.md). This README describes what will live here so the layout is clear before code arrives.

The reviewer dashboard, the hosted applicant flow, the REST API and outgoing webhooks.

## Planned

- Next.js 16 with the App Router; session and tenant gating in `proxy.ts`.
- Tenant from the server-side session only. The Host header may route a custom domain, never build a URL.
- One `appUrl()` helper, reading `APP_URL`, for every absolute URL that leaves the server.
- Case state changes only through the transition function in `packages/core`.

Read [`docs/architecture.md`](../../docs/architecture.md) and [`AGENTS.md`](../../AGENTS.md) before starting work here, and open an issue first.
