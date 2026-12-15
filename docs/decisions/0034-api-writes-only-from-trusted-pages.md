# 0034. API writes are accepted only from the console's own pages

Status: accepted
Date: 2026-12-15

## Context

The console signs people in with a session cookie ([0006](0006-authentication-and-tenancy.md)). The cookie is `SameSite=Lax`, which a browser still sends with a request from a page on a sibling subdomain, since that counts as the same site. A plain-text form post needs no CORS preflight, so such a page could make a signed-in person's browser write through the API without seeing the answer.

Better Auth checks the origin of its own routes, but not every case. A signed-in sign-out sent by a page on another site was accepted. CORS already let the pages in `TRUSTED_ORIGINS` read API answers with a session, but nothing stopped a write from a page that was not listed.

## Decision

- **One list of trusted pages.** The origin of `APP_URL`, the origins in `TRUSTED_ORIGINS`, and the local development addresses outside production are the pages that may act for a signed-in person. They make credentialed CORS reads, are Better Auth's trusted origins, and send writes. A page served from one of them can do all three; any other page can do none.
- **Every write is checked.** A `POST`, `PUT`, `PATCH` or `DELETE` under `/api/`, the sign-in routes included, whose `Origin` header is not in the list is refused with `403 cross_origin` before any route runs.
- **A request without `Origin` goes on.** Browsers name the sending page on every cross-origin write, so a request without the header did not come from a page: an API client with a key, or a provider's callback. Its route's own authentication decides.
- **Values are reduced to origins.** Browsers send `Origin` as `scheme://host:port`, so each configured value is reduced to that before it is compared. A value with a path trusts every page on its origin. `null`, which any sandboxed frame or local file sends, is never trusted. A value with `*` or `?` is passed to Better Auth as a pattern, but never matches a write.

## Consequences

- A console served from another origin, such as an admin subdomain, works only when that origin is listed, and then it can read and write in the signed-in person's session. Only pages that serve the console belong in the list.
- Integrations are unaffected: they send no `Origin` and authenticate with API keys.
- A `TRUSTED_ORIGINS` value that used to match nothing, such as one with a path, now trusts its whole origin. An operator reviews the list when upgrading.
- Before this decision, Docker Compose did not pass `TRUSTED_ORIGINS` to the app, so a value set in `.env` had no effect there. It does now.
