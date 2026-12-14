# 0007. PostgreSQL durable jobs, row-level security, and envelope encryption

Status: accepted; the row-level security decision is superseded by [0009](0009-application-layer-tenant-isolation.md)
Date: 2026-12-14

## Context

Two open architecture decisions from Phase 0 need to be closed before implementing the case engine:

1. How background jobs and state-machine timers run without adding extra infrastructure to single-host deployments.
2. Whether PostgreSQL row-level security (RLS) ships from day one or later, and how sensitive fields and documents are encrypted at rest.

## Decision

- **Durable jobs in PostgreSQL**: Implement a lightweight transactional job queue table (`jobs`) claimed with `SELECT ... FOR UPDATE SKIP LOCKED`, exponential backoff retries, dead-letter tracking, idempotency keys, and scheduled `run_at` timestamps. State-machine transitions insert or cancel timer jobs and enqueue investigation/webhook jobs in the same SQL transaction as the case state update and audit log append.
- **Row-Level Security from day one**: Every tenant-owned table carries `tenant_id` and enables PostgreSQL RLS policies referencing `current_setting('app.current_tenant_id', true)`. All tenant-scoped database access goes through `withTenant(tenantId, fn)`, which opens a transaction, sets `SET LOCAL app.current_tenant_id = $1`, and passes a scoped client to the caller. This provides defence in depth alongside application-level `WHERE tenant_id = ...` filters.
- **Envelope encryption**: Generate a random 256-bit data encryption key (DEK) per tenant, wrapped with AES-256-GCM by a master key-encryption key (KEK) behind the `KmsAdapter` interface (local `KMS_LOCAL_MASTER_KEY` by default, pluggable cloud KMS later). Provider credentials, webhook signing secrets, uploaded documents, and sensitive identity fields are encrypted with the tenant's DEK before leaving memory.
- **Tamper-evident audit log**: `audit_events` is append-only (enforced in code and via PostgreSQL trigger blocking `UPDATE`/`DELETE`), with a per-case SHA-256 hash chain (`prev_hash`, `entry_hash`) verifiable on export.

## Consequences

- Single-host deployments require no Redis or external message broker.
- Case transitions, timer scheduling, webhook queueing, and audit entries succeed or roll back atomically.
- Cross-tenant data access is blocked at both the repository layer and the database engine layer.
- Rotating the master KEK only requires re-wrapping per-tenant DEKs rather than re-encrypting every document.
