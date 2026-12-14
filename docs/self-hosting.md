# Self-hosting

OpenKYC ships as a single-host Docker Compose stack with Postgres 17, MinIO S3-compatible storage, the `web` server, the `worker` and an optional Caddy reverse proxy for automatic HTTPS.

## What you run

| Component | Notes |
| --- | --- |
| `web` | Reviewer console, hosted applicant flow, REST API, Better Auth and webhook dispatcher. Single Bun container serving the compiled Vite SPA and Hono API. |
| `worker` | Agent investigations, state-machine timers, signed webhook delivery and retention purge. Same container image, different command (`bun run apps/worker/src/index.ts`). |
| `postgres` | PostgreSQL 17. Holds cases, policies, workflows, questionnaires, RLS isolation, the append-only audit log and the `SKIP LOCKED` job queue. |
| `minio` | S3-compatible object storage for encrypted evidence uploads. Swap for AWS S3, Cloudflare R2 or local encrypted disk via environment variables. |
| `caddy` (optional) | Automatic TLS reverse proxy (`--profile tls`) with strict security headers. |

External data providers, LLM gateways and decision models are optional and remain off until configured.

## Quick start (single host)

1. Copy `.env.example` to `.env` and generate strong secrets:

```sh
cp .env.example .env
# Generate 32-byte hex values for BETTER_AUTH_SECRET and OPENKYC_MASTER_KEY:
openssl rand -hex 32
openssl rand -hex 32
```

2. Set `APP_URL` to your canonical public origin (for example `https://verify.example.com` or `http://localhost:3000` for local evaluation). Production boot fails if `APP_URL`, `BETTER_AUTH_SECRET` or `OPENKYC_MASTER_KEY` is missing.

3. Start the stack:

```sh
# Local or behind your own reverse proxy:
docker compose up -d --build

# Or with automatic HTTPS via Caddy:
OPENKYC_DOMAIN=verify.example.com APP_URL=https://verify.example.com \
  docker compose --profile tls up -d --build
```

4. Claim the instance: check `docker compose logs web` for the one-time setup link (`/setup?token=...`) to create the first owner account. In `DEPLOYMENT_MODE=self_hosted`, public registration closes automatically after the first owner claims the instance.

5. Verify deployment health:

```sh
pnpm doctor
curl -fsS http://127.0.0.1:3000/api/health
```

## Self-hosted vs cloud mode

Both deployments run from the same open-source codebase controlled by `DEPLOYMENT_MODE`:

- `DEPLOYMENT_MODE=self_hosted` (default): single-instance first-owner claim flow (`/setup`), invite-only team members, full local control.
- `DEPLOYMENT_MODE=cloud`: self-service workspace signup with per-organization RLS tenant isolation, separate tenant encryption keys, API keys and webhooks.

## Key rotation and backups

- **Master key rotation**: place the previous `OPENKYC_MASTER_KEY` into `OPENKYC_MASTER_KEY_READ_KEYS` (comma-separated) when rotating `OPENKYC_MASTER_KEY`. Existing tenant keys remain readable while new records wrap under the primary key.
- **Backups**: back up Postgres (`pg_dump`) and your S3 bucket (`S3_BUCKET`) together, and store `OPENKYC_MASTER_KEY` separately in your secrets manager.
- **Upgrades**: schema migrations (`runMigrations`) run automatically on startup and are idempotent (`IF NOT EXISTS` + additive columns).
