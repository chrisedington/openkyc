<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="brand/logo/logo-light.svg">
    <img src="brand/logo/logo-light.svg" alt="OpenKYC" width="360">
  </picture>

  <p><strong>Know your customer. Show your work.</strong></p>
  <p>The open-source agentic KYC and KYB platform.</p>

  <p>
    <a href="#status"><img src="https://img.shields.io/badge/status-pre--alpha-B45309?style=flat-square" alt="Status: pre-alpha" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-0E7A6D?style=flat-square" alt="License: Apache 2.0" /></a>
    <a href="https://github.com/chrisedington/openkyc/discussions"><img src="https://img.shields.io/badge/discussions-join-0B1517?style=flat-square&logo=github" alt="GitHub Discussions" /></a>
  </p>

  <p>
    <a href="#what-it-does">What it does</a> ·
    <a href="#how-it-works">How it works</a> ·
    <a href="#principles">Principles</a> ·
    <a href="#documentation">Docs</a> ·
    <a href="#roadmap">Roadmap</a> ·
    <a href="#contributing">Contributing</a> ·
    <a href="#security">Security</a>
  </p>
</div>

## OpenKYC

OpenKYC verifies people and businesses with agents that do the legwork and show their work. They read documents, query company registries, trace owners through holding companies and screen every name, then hand a reviewer a recommendation with every source cited. A person makes the call.

It runs on your infrastructure, with your data providers and your choice of model, and the decision logic is code and policy files anyone can read.

<p align="center">
  <img src="docs/assets/case-review-concept.png" alt="Design concept of the OpenKYC case review screen, showing an agent recommendation with cited sources, a list of checks and a possible sanctions match waiting for a reviewer" width="100%" />
  <br />
  <sub>Design concept with fictional data. The product is not built yet.</sub>
</p>

## Status

**Pre-alpha. There is nothing to install yet.** This repository holds the product definition, architecture, threat model, brand, website and contribution framework. The case engine is next; see the [roadmap](ROADMAP.md). Star or watch the repository to follow along, and [open an issue](https://github.com/chrisedington/openkyc/issues/new/choose) to tell us what your team needs.

## What it does

The design, as specified in [`PRODUCT.md`](PRODUCT.md):

- **KYC**: identity documents with machine-readable zone validation, liveness and face match through the vendor you choose, proof of address, and screening.
- **KYB**: registry lookups, directors, beneficial owners resolved through holding companies, document cross-checks, and screening of every person and company on the case.
- **Screening**: sanctions, PEP and adverse media, with each possible match laid out for a person to confirm or dismiss.
- **Policies as code**: versioned files that say what a case must prove, what may be automatic, and when a second approver is needed.
- **Case management**: queues, assignment, second approvals and requests for information.
- **Audit trail**: an append-only record of every agent step and every human decision.
- **API, webhooks and MCP**: open cases from your own product or your own agents.

## How it works

```mermaid
flowchart LR
  A["Applicant flow<br/>or your API"] --> C["Case"]
  C --> AG["Agents investigate<br/>documents · registries · ownership · screening"]
  AG --> E[("Evidence<br/>with sources")]
  AG --> R["Recommendation<br/>every claim cited"]
  R --> P{"Your policy"}
  P -- "needs a person" --> H["Reviewer decides<br/>and writes why"]
  P -- "low risk, all clear,<br/>policy allows" --> OK["Approved"]
  H --> L[("Append-only<br/>audit log")]
  OK --> L
```

1. **Collect.** A hosted flow, or your own screens on the API, asks the applicant for what your policy requires.
2. **Investigate.** A case agent plans the work and hands steps to specialists with narrow tools. Every call and source is recorded.
3. **Apply your policy.** Your versioned policy decides what can be automatic and what needs a person.
4. **Decide, with evidence.** A reviewer approves, declines or asks for more, and the reason is kept with the decision.

The case lifecycle is an explicit state machine with an exit and a timeout for every state: [`docs/case-lifecycle.md`](docs/case-lifecycle.md).

## Principles

- **Agents recommend; people decide.** Declines and sanctions matches always reach a person.
- **No citation, no claim.** A finding that cannot point to its evidence is not shown as one.
- **Documents are data.** Text in an upload or a web page cannot instruct an agent.
- **Your infrastructure.** No hosted vendor is required to run the core.
- **Keep less, for less time.** Retention is part of every policy.
- **Tenants never mix.** Every read and write is scoped on the server.

## Repository layout

```
apps/
  www/          Marketing site (Astro)                          built
  web/          Dashboard, applicant flow, API (Next.js)        planned
  worker/       Durable jobs: checks, agents, providers         planned
packages/
  core/         Domain types, case state machine, policies      planned
  db/           Prisma schema and tenant-scoped data access     planned
  adapters/     Registries, screening, ID vendors, models       planned
  agents/       Agent definitions, tools, prompts, evals        planned
  sdk/          TypeScript client and webhook verification      planned
  mcp/          MCP server for operators' agents                planned
brand/          Logo, generator scripts and brand rules
docs/           Architecture, lifecycle, threat model, decisions
scripts/checks/ Repository checks run in CI
```

## Documentation

| Document | What it covers |
| --- | --- |
| [Vision](VISION.md) | Why OpenKYC exists, who it is for, what it is not |
| [Product definition](PRODUCT.md) | Concepts, checks, surfaces, the case lifecycle |
| [Architecture](docs/architecture.md) | Components, data, jobs, agents, adapters |
| [Case lifecycle](docs/case-lifecycle.md) | States, transitions, timeouts |
| [Threat model](docs/threat-model.md) | What we protect, from whom, and how |
| [Data handling](docs/data-handling.md) | Rules for contributors and for the product |
| [Decision records](docs/decisions/) | Choices that are hard to reverse |
| [Design](DESIGN.md) and [brand](brand/README.md) | Interface principles, tokens, logo and voice |
| [AGENTS.md](AGENTS.md) | Rules for every change, by people or coding agents |

## Roadmap

| Phase | Focus | Status |
| --- | --- | --- |
| 0 | Foundations: product, architecture, threat model, brand | In progress |
| 1 | Case engine: tenants, cases, policies, audit log, API | Next |
| 2 | KYB agent: registries, ownership, screening, evals | Later |
| 3 | KYC: applicant flow, ID and liveness adapters, MRZ | Later |
| 4 | Operate: monitoring, one-command self-hosting, MCP | Later |

Details in [`ROADMAP.md`](ROADMAP.md).

## Development

The marketing site is the only runnable code today.

```sh
corepack enable
pnpm install
pnpm dev        # http://localhost:4321
pnpm check      # repository checks and type checks
pnpm build
```

Node 24 and pnpm 10. See [`CONTRIBUTING.md`](CONTRIBUTING.md) for the full workflow.

## Contributing

Issues about real verification problems are the most useful contribution right now. Read [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`AGENTS.md`](AGENTS.md), open an issue before large changes, and sign off your commits (`git commit -s`). Never include real personal data, anywhere.

## Community

- [GitHub Discussions](https://github.com/chrisedington/openkyc/discussions) for questions and ideas
- [GitHub Issues](https://github.com/chrisedington/openkyc/issues) for bugs and feature requests
- [Code of Conduct](CODE_OF_CONDUCT.md) for everyone, everywhere
- [Governance](GOVERNANCE.md) for how decisions are made

## Security

Please do not open public issues for security problems. Report them privately through [GitHub's vulnerability reporting](https://github.com/chrisedington/openkyc/security/advisories/new). See [`SECURITY.md`](SECURITY.md).

## License

[Apache License 2.0](LICENSE). The licence covers the code; the OpenKYC name and logo are covered in [`GOVERNANCE.md`](GOVERNANCE.md#name-and-logo).

OpenKYC is software, not a regulated service. Your compliance programme, not a tool, decides whether you meet your obligations.
