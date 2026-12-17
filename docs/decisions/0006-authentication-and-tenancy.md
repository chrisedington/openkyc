# 0006. Authentication, multi-tenancy, and deployment modes

Status: accepted
Date: 2026-12-14

## Context

Reviewers handle sensitive identity documents, screening matches, and irreversible onboarding decisions. Account takeover or cross-tenant leakage is a primary threat. At the same time, OpenKYC must work cleanly both for single-host self-hosters (often without an SMTP relay on day one) and for multi-tenant hosted cloud deployments built from the exact same repository.

## Decision

- Use **Better Auth** backed by PostgreSQL (via Drizzle adapter) for authentication and organization-based multi-tenancy.
- Support passwordless **6-digit email verification codes (OTP)**, **WebAuthn passkeys**, **Google OAuth** (when configured), **TOTP two-factor authentication** with encrypted single-use recovery codes, and optional email/password with breached-password checks.
- Store sessions in PostgreSQL and validate them against the database on every request so revocation takes effect immediately. Expose active sessions in the dashboard with per-session revoke and "sign out other sessions".
- Enforce **step-up re-authentication** (a 5-minute confirmation window) before sensitive actions: enrolling a passkey, creating or revoking API keys, managing webhooks, inviting or changing member roles, publishing policies, or exporting case archives from a signed-in session. Integration keys with `cases:read` retain their delegated export access. Check both passkey challenge creation and registration completion so a challenge cannot outlive the confirmation.
- Prevent locking out accounts by refusing to remove the user's last remaining sign-in method.
- Issue tenant-scoped API keys (`okyc_live_...` / `okyc_test_...`) with 256 bits of entropy, storing only the SHA-256 hash and a non-secret display prefix, scoped to explicit permissions.
- Support `DEPLOYMENT_MODE=self_hosted` (default) and `DEPLOYMENT_MODE=cloud`:
  - `self_hosted` defaults to `DISABLE_REGISTRATION=invite_only`. Until the first owner exists, the server prints a single-use setup claim link (stored only as a SHA-256 hash, 24-hour TTL; `OPENKYC_SETUP_TOKEN` fixes the token for unattended installs), and email is written to the log until SMTP is configured. Every sign-in method creates accounts through one policy: the setup claim, an invitation, or open registration.
  - `cloud` enables self-service signup, email verification, multi-tenant workspace provisioning, and optional usage metering hooks while keeping the core independent of any external billing service.
- Fail fast on startup in `APP_ENV=production` if `APP_URL`, `BETTER_AUTH_SECRET`, or `OPENKYC_MASTER_KEY` is missing or set to a development default.

## Consequences

- Self-hosters get strong security defaults (closed registration, hashed claim tokens, passkeys, TOTP) without being blocked by missing third-party services.
- A managed cloud offering runs on the identical open-source codebase via configuration rather than a closed fork.
- Every protected route resolves tenant identity exclusively from the server-side session or verified API key, never from client-supplied tenant headers or parameters.
