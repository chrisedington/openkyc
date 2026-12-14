# 0001. License under Apache 2.0

Status: accepted
Date: 2026-12-14

## Context

OpenKYC will run inside regulated businesses, whose legal teams review every licence they depend on. The project wants operators to self-host freely, to embed it in their own products, and to contribute adapters for their own countries. It also hopes to fund itself with an optional managed service.

The options considered were MIT, Apache 2.0, AGPL 3.0, and a source-available licence.

## Decision

Apache License 2.0 for all code in this repository, with sign-off under the Developer Certificate of Origin rather than a contributor licence agreement.

## Consequences

- The explicit patent grant and termination clause are familiar to legal teams at banks and fintechs, which lowers the cost of adoption.
- Anyone, including a competitor, may run OpenKYC as a hosted service. The project accepts this: a hosted offering has to compete on running it well, not on owning the code.
- The licence covers code, not the OpenKYC name and logo. Forks use their own name.
- Moving to a stricter licence later would need every contributor's agreement or a rewrite, so this is close to permanent.
