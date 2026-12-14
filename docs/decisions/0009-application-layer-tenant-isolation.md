# 0009. Tenant isolation in the application, without row-level security

Status: accepted (supersedes the row-level security part of 0007)
Date: 2026-12-14

## Context

ADR 0007 added PostgreSQL row-level security (RLS) as a second layer behind the application's tenant filters. In practice the layer never applied:

- The app connected as the role that owns the tables, and the official Postgres image makes that role a superuser. Owners and superusers bypass RLS unless every table is set to `FORCE ROW LEVEL SECURITY`, which it was not.
- The only test that showed RLS working created its own restricted role that production never used.
- Making RLS real would need two database roles (an owner for migrations and a restricted runtime role), `FORCE` on every table, a tenant setting on every connection including the auth library's, and care in every background job. That is a large amount of ongoing complexity for a self-hosted, single-database product, and a mistake in any of it fails silently.

## Decision

- Remove the RLS policies and the `app.current_tenant_id` setting.
- Tenant isolation is enforced in the application, and only there:
  - The tenant comes from the verified server-side session or API key, never from the request.
  - Every query on a tenant-owned table filters on `tenant_id`; `withTenant()` takes the tenant and runs the work in one transaction.
  - Every route that reads or writes tenant data has a test that tries to reach another tenant's records.
- Schema changes ship as versioned SQL migrations generated from the Drizzle schema (`packages/db/migrations`), applied once each under an advisory lock.

## Consequences

- One database role and no hidden per-connection state; behaviour is the same in the web process, the worker and tests.
- A missing `tenant_id` filter is no longer caught by the database. The cross-tenant tests and code review are the safety net, so they are required for every new route.
- Operators who want database-level isolation can run one OpenKYC deployment per tenant.
