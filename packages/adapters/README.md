# Adapters

**Not started.** Planned for roadmap phase 2; see [`ROADMAP.md`](../../ROADMAP.md). This README describes what will live here so the layout is clear before code arrives.

Provider-neutral interfaces to outside services, and their implementations. See [ADR 0004](../../docs/decisions/0004-provider-neutral-adapters.md).

## Planned

- Families: `registry`, `screening`, `identity`, `media`, `storage`, `kms`, `model`.
- Each adapter declares its capabilities and reads configuration from tenant settings.
- Off until configured. Tested offline against recorded fixtures with no personal data.

Read [`docs/architecture.md`](../../docs/architecture.md) and [`AGENTS.md`](../../AGENTS.md) before starting work here, and open an issue first.
