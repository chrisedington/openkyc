# Worker

**Not started.** Planned for roadmap phase 1; see [`ROADMAP.md`](../../ROADMAP.md). This README describes what will live here so the layout is clear before code arrives.

Runs checks, agent steps, provider calls and state-machine timers as durable jobs.

## Planned

- Postgres-backed queue, so self-hosting needs no extra service (library: decision pending).
- At-least-once delivery; every job idempotent, keyed by case and step.
- Each agent step runs with a fixed tool list, scoped to one case in one tenant.

Read [`docs/architecture.md`](../../docs/architecture.md) and [`AGENTS.md`](../../AGENTS.md) before starting work here, and open an issue first.
