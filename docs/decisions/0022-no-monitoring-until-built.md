# 0022. Ongoing monitoring is refused until it is built

Status: accepted
Date: 2026-12-15

## Context

The create-case API took `monitoringEnabled`, stored it, and nothing read it. No job re-screened anyone, and the console's "Monitoring alerts" queue counted a column nothing ever raised, so it showed only high-risk cases. A business that asked for monitoring got a case that looked watched and was not.

Building it properly needs more than a job. A decided case is final ([case lifecycle](../case-lifecycle.md)), so a new hit has to open a new case linked to the old one. It also has to tell a new match from one a reviewer already cleared, and say who reviews it.

## Decision

- A create call with `monitoringEnabled: true` is refused with `400 monitoring_unavailable`, which says to open a new case to screen someone again. `false` is accepted, since it asks for nothing.
- The `monitoring_enabled` and `monitoring_alert_count` columns are dropped, and the unused `monitoring.rescreen` and `sanctions.sync` job types are removed. The worker now fails a job of a type it has no handler for, instead of counting it as done.
- The queue is renamed **High risk** (`high_risk`). It lists open cases the checks scored high risk; decided cases leave it.
- The self-hosting limitations and the Didit migration guide say monitoring is not built.

## Consequences

- An integration that sent `monitoringEnabled: true` now gets an error, and learns that nothing re-screens.
- [ADR 0016](0016-erasure-keeps-the-decision.md) lists "ongoing monitoring of those cases" among what erasure removes; there is now nothing to remove.
- Building monitoring later starts from the lifecycle: new linked cases, matches already cleared, and a record in this folder.
