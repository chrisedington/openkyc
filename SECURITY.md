# Security policy

OpenKYC will hold identity documents and the reasons customers were accepted or refused. We take reports seriously and want to hear about problems early, including in the design documents.

## Reporting a vulnerability

**Do not open a public issue.** Report privately through GitHub:

**[Report a vulnerability](https://github.com/chrisedington/openkyc/security/advisories/new)**

Please include:

- What the problem is and where (file, page, document or component).
- How to reproduce it, with fictional data only.
- What an attacker could do with it.
- Whether you would like credit, and under what name.

## What to expect

- We aim to acknowledge a report within five working days.
- We will confirm whether we can reproduce it and keep you updated while we fix it.
- We will agree a disclosure date with you, publish an advisory, and credit you unless you prefer otherwise.

There is no bug bounty.

## Scope

In scope:

- Code in this repository, including the marketing site.
- The design documents: a flaw in [`docs/threat-model.md`](docs/threat-model.md) or [`docs/architecture.md`](docs/architecture.md) is worth reporting before it becomes code.
- Real personal data or secrets found anywhere in the repository or its history.

Out of scope:

- Third-party services and providers. Report those to their owners.
- Deployments run by operators other than the project. Contact the operator.
- Findings from automated scanners without a demonstrated impact.

## Supported versions

OpenKYC has no releases yet. Once it does, this section will list which versions receive security fixes.

## Safe harbour

We will not pursue legal action against research done in good faith that stays within this policy: test only against your own deployment, use only fictional data, do not access or change other people's data, and give us reasonable time to fix a problem before disclosing it.
