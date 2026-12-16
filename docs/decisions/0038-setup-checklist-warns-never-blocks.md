# 0038. A workspace's setup checklist warns, never blocks, and reads the investigation's own rules

Status: accepted
Date: 2026-12-16

## Context

A new workspace has no screening source. Screening falls back to the workspace's own lists, which start empty, so every case's sanctions check ends `PROVIDER_NOT_CONFIGURED` and goes to a person. Nothing in the console said so before a case was opened, and the Providers page marked the empty lists "In use". Turning on OpenSanctions without a key made it worse: the hosted service refuses every request without one, so each case read as an outage instead.

The checks also hold rules nobody could see from the console: Companies House turned on without a key is left out, OpenSanctions replaces the lists while it is on, and documents without a machine-readable zone are not read automatically yet.

## Decision

- **Warn, never block.** A workspace can always create cases. Until screening has a source, the cases page shows a setup card, the New verification dialog warns, and each case checked without a source says so on its page. A business case also warns when no company register is on.
- **The card follows the state, not a dismissal.** It shows while screening goes to a person and goes once it has a source. There is no "dismiss" to store and no migration. In a workspace that already has cases it starts folded to its heading, so the case list stays in view. The case banner reads the case's own reason codes, so it describes what was set up when that case was checked, not what is set up now.
- **One function says what each check uses.** `assessReadiness` in `@openkyc/core` turns the saved providers, the list entries and the model plan into a state per check (automatic, a person, or off), its source, a plain reason, and the action that changes it. It reads `planSources` and `planModels`, the same plans `buildTenantAdapters` builds the investigation from, and a pipeline test holds the two together for each screening source. `GET /api/v1/providers` returns it to every member, computed from the workspace in the session.
- **OpenSanctions' hosted service needs a key.** Its coverage is not ready without one, so a case gets `PROVIDER_NOT_CONFIGURED`, not `PROVIDER_UNREACHABLE`. A self-hosted `yente` needs no key.
- **In cloud mode, server-level checks are the operator's.** Reading documents and device checks are shown as run by the service's operator, with nothing for the workspace to do.
- **The device check names the IP location database.** A self-hosted server without one still runs the device check; the row says the network address is not placed, and how to install the database (decision 0037).

## Consequences

- An admin sees, before the first case, what each check uses and the one action that changes it, with a link to where each key is made. Someone who is not an admin is told to ask one.
- A rule added to `buildTenantAdapters` that is not added to `planSources` breaks the pipeline test.
- A workspace that saved hosted OpenSanctions without a key now gets "not set up" on each case, as it should, instead of an outage.
- When documents without a zone are read automatically, the checklist's last line changes with them.
