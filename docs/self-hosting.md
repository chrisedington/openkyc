# Self-hosting

Status: **planned**. OpenKYC cannot be installed yet. This page describes the deployment it is being built for, so operators can say early whether it fits; open an issue if it does not.

## What you will run

| Component | Notes |
| --- | --- |
| Web app | Reviewer dashboard, applicant flow, API and webhooks. One container. |
| Worker | Checks, agent steps and provider calls as durable jobs. Same image, different command. |
| Postgres | Version to be fixed at first release. Holds cases, policies, the audit log and the job queue. |
| S3-compatible storage | AWS S3, Cloudflare R2, MinIO and similar. Documents and images, encrypted before upload. |

Optional: your identity vendor, registry and screening adapters, and a model provider or local model.

## Configuration

Configuration will come from environment variables, documented in an `.env.example` next to each app, plus per-tenant settings in the dashboard for providers and models. The base URL (`APP_URL`) is required; the app refuses to start in production without it.

## First targets

1. Docker Compose for a single machine, with MinIO, for evaluation.
2. A container image and Helm chart for production.

Which platforms come after that depends on what operators ask for in issues.

## Upgrades and backups

Migrations will run on upgrade and keep working with the previous release, so upgrades can roll. Back up Postgres and the bucket together; the restore guide ships with the first release.
