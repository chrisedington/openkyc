# 0017. Each workspace keeps its own sanctions lists

Status: accepted
Date: 2026-12-15

## Context

The local sanctions index was one table for the whole instance. Any workspace's admin could import into it, and every workspace screened against all of it. On an instance shared by several businesses:
- one workspace could add entries that flag another's customers;
- because an import skipped IDs already present, a workspace could take an entry's ID before the official list loaded, keeping the real entry out of every workspace's screening.

The index also never removed anything: importing a newer list left delisted people in it. And screening read only the first 5,000 rows, so the rest of a long list was never checked.

## Decision

- `sanctions_entries` gains `tenant_id`, with the primary key `(tenant_id, id)`. Imports and screening are scoped to the workspace from the session.
- Importing a list replaces every entry under that list's name for the workspace, in one transaction. A delisted entry stops matching at the next import.
- Screening reads every entry the workspace holds, once per investigation.

## Consequences

- An instance that serves several workspaces stores a copy of a shared list once per workspace. That is the price of no workspace being able to change another's screening.
- The migration drops and recreates the table, so upgrading empties the index. Each workspace imports its lists again. There is no production data before this change.
- Nothing downloads official lists on a schedule. A workspace that needs maintained coverage configures OpenSanctions or a self-hosted `yente`.
