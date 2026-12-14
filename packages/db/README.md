# Database

**Not started.** Planned for roadmap phase 1; see [`ROADMAP.md`](../../ROADMAP.md). This README describes what will live here so the layout is clear before code arrives.

The Prisma schema, migrations and tenant-scoped data access.

## Planned

- Every tenant-owned table carries `tenant_id`; data access helpers require a tenant context.
- Append-only audit log with a per-case hash chain.
- Migrations created with `prisma migrate dev`, never written by hand, and compatible with the previous release.

Read [`docs/architecture.md`](../../docs/architecture.md) and [`AGENTS.md`](../../AGENTS.md) before starting work here, and open an issue first.
