# 0004. Provider-neutral adapters for every outside service

Status: accepted
Date: 2026-12-14

## Context

KYC depends on outside services: company registries, sanctions and PEP data, document and liveness vendors, media search, storage, key management and models. Operators already have contracts with some of these, and coverage varies by country. Lock-in to one vendor is one of the problems OpenKYC exists to solve.

## Decision

- Every outside service sits behind an interface in `packages/adapters`, grouped by family: `registry`, `screening`, `identity`, `media`, `storage`, `kms`, `model`.
- An adapter declares its capabilities (for example, which countries a registry covers) and takes configuration from tenant settings, not environment variables.
- Adapters are off until configured. The core runs with none.
- Adapters are tested offline against recorded fixtures with no personal data.
- No one-off integration with a single vendor outside an adapter.

## Consequences

- Operators can switch providers without migrating cases or policies.
- Contributors can add their country's registry without touching the core.
- An interface has to fit several vendors, so vendor-specific features need a capability flag or wait until a second vendor supports them.
