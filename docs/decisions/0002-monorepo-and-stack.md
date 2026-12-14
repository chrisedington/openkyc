# 0002. One pnpm monorepo; Astro for the site, Next.js for the app

Status: superseded by 0005
Date: 2026-12-14

## Context

OpenKYC will have a marketing site, a web app with an API, a worker, and shared packages for the domain model, data access, adapters and agents. Contributors should be able to change a contract and every consumer of it in one PR.

The marketing site is static and content-led. The app is interactive and needs server rendering, auth, and API routes.

## Decision

- One repository, managed with pnpm workspaces: `apps/*` and `packages/*`. Exact dependency versions; one lockfile.
- `apps/www` uses Astro with Tailwind CSS. It ships no client framework; the few scripts it needs are inline.
- `apps/web` will use Next.js 16 (App Router, `proxy.ts`) with TypeScript in strict mode, Prisma on Postgres, and Tailwind CSS.
- Node 24 for development and CI.

## Consequences

- The site loads fast and needs almost no maintenance, and its stack is separate from the app's. Two frameworks is the cost; the shared parts (tokens, brand) are plain CSS and SVG, so they move between them easily.
- A Postgres-backed job queue keeps the self-hosted footprint to Postgres and object storage. The queue library is a separate decision.
