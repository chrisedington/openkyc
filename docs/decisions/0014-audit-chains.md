# 0014. One audit chain per case, kept in order by a lock

Status: accepted
Date: 2026-12-14

## Context

Every audit entry stores the hash of the entry before it, so an entry that is changed, or removed from the middle of its chain, shows. The chain cannot show the newest entries or a whole chain being removed; the trigger that refuses updates and deletes covers that. Writing an entry read the latest one in its chain, ordered by `created_at`, and hashed onto it. Three things were wrong:

- Two transactions writing to the same case at once could both read the same latest entry. The chain then forked, and verification reported it broken although nothing had been changed.
- Entries written in one transaction can share a timestamp, so "the latest" was ambiguous.
- Each case's entries form their own chain, and entries about the workspace (API keys, webhooks, imports) another. The check for a whole workspace walked every entry as one chain, so any workspace with more than one case reported tampering that had not happened.

## Decision

- A chain is the entries of one case, or the workspace's entries that belong to no case.
- Appending takes a transaction-scoped Postgres advisory lock on the chain, so writers to one chain go one at a time. Writers to different chains do not wait for each other.
- `audit_events.seq`, an identity column, records insertion order. Chains are read and verified in `seq` order, never by timestamp.
- `appendAuditEvent` and `verifyAuditLog` in `packages/db/src/audit.ts` are the only code that builds an entry's hashed fields. The routes, the export and the tests all verify through them.
- The verify answer gives `chainCount` and the first entry that does not follow (`brokenAtId`).

## Consequences

- The lock is held until the transaction commits, so writes to one chain wait for each other. The rule that keeps this free of deadlocks is lock order: a transaction that changes a case takes the case row's lock before the chain's, as `applyCaseTransition` does. A route may claim and then decide in one transaction, because both steps lock the row first and the chain lock is re-entrant. Do not append to a case's chain and then update its row, and do not append to two chains in one transaction.
- Slow work stays outside these transactions. The investigation runs its checks first and then opens one short transaction to store the results and move the case.
- The lock depends on Postgres's default isolation level, read committed. A transaction must read the latest entry after taking the lock, which `appendAuditEvent` does.
- **Existing audit logs will not verify.** The old code chained an entry about the workspace onto the latest entry of any chain, often a case's. Under the new rule the workspace's chain starts at its first entry, so a database written before this change reports its workspace chain broken. Case chains verify unless their entries tied on `created_at` or were written at the same moment. No instance holds production data yet, so nothing converts old logs. An instance with data to keep would need a one-off migration that records the old chains as closed.
- Existing rows get `seq` values in the order the table stores them.
