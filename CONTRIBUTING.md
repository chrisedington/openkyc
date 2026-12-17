# Contributing to OpenKYC

Thanks for considering it. OpenKYC is pre-alpha: the most useful contributions right now are clear issues about real verification problems, reviews of the design documents, and fixes to the site and docs.

## Before you start

- Read [`VISION.md`](VISION.md), [`PRODUCT.md`](PRODUCT.md) and [`AGENTS.md`](AGENTS.md). AGENTS.md holds the rules every change follows, whether a person or a coding agent wrote it.
- **Open an issue first** for anything beyond a small fix, so we can agree on the approach before you spend time on code. Questions and ideas go in [Discussions](https://github.com/chrisedington/openkyc/discussions).
- **Never include real personal data**: not in code, tests, issues, screenshots or examples, and not your own. Use the specimen data described in [`docs/data-handling.md`](docs/data-handling.md).
- Security problems go through private reporting, never a public issue. See [`SECURITY.md`](SECURITY.md).

## Setup

You need Node 26.15.1 and pnpm 10 (`npm install -g corepack && corepack enable` installs the version pinned in `package.json`).

```sh
pnpm install
pnpm dev            # the marketing site at http://localhost:4321
pnpm check          # repository checks and type checks
pnpm build          # production build of every app
```

To rebuild the logo files, favicons and social images, see [`brand/README.md`](brand/README.md).

## Making a change

1. Fork the repository and branch from `main`.
2. Keep the change to one feature or fix.
3. Run `pnpm check` and `pnpm build`. For site changes, look at the page at desktop and mobile widths.
4. Sign off every commit under the [Developer Certificate of Origin](https://developercertificate.org/): `git commit -s`. The sign-off says you wrote the change or have the right to submit it under the project's licence.
5. Open a pull request using the template.

### Pull request description

```md
## What
Plain-language summary of the change.

## Why
The problem it solves, for whom.

## Changes
The decisions a reviewer needs to know about.

## Tested
What you ran and what you did not.
```

Add screenshots for any visible change, before and after.

### Decisions

If your change makes a decision that is hard to reverse, such as a new dependency, a data model, or a trust boundary, add a record to [`docs/decisions/`](docs/decisions/) in the same PR.

## Coding agents

You may use coding agents. You are responsible for every line you submit: read it, run it, and be ready to explain it. AGENTS.md applies to agent output exactly as it does to yours.

## Review

A maintainer reviews every PR. Changes to auth, tenancy, encryption, policies, agent tools, webhooks or the audit log need a maintainer who owns that area (see [`.github/CODEOWNERS`](.github/CODEOWNERS)). Reviews aim to say what must change, what could change, and why.

## Where help is wanted

Once the case engine lands (see [`ROADMAP.md`](ROADMAP.md)):

- **Registry adapters** for your country, with recorded fixtures.
- **Policy templates** for common onboarding programmes.
- **Eval cases**: synthetic, fictional cases that test how agents handle tricky ownership, near-miss screening matches and inconsistent documents.
- **Translations** of the applicant flow.

## Code of conduct

Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).
