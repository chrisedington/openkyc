# 0036. People without a password can use an authenticator app, and the operator can take it away

Status: accepted
Date: 2026-12-16

## Context

Sign-in asks for an authenticator app's code after a password and, since the fix to sign-in codes, after an emailed code. Better Auth's two-factor plugin protects each change to the second factor (setting it up, showing its secret, making new recovery codes, turning it off) by asking for the account's password. Most people in OpenKYC have no password: they sign in with an emailed code or a passkey. So they could not set an authenticator up, and an inbox was all anyone needed to get into their account.

The plugin's `allowPasswordless` option lets an account without a password make those changes, but on its own it asks for nothing: any session could turn the second factor off or read its secret.

Someone who loses both the app and their recovery codes had no way back in.

## Decision

- **`allowPasswordless` is on, and the console's confirmation stands in for the password.** Before each of the four endpoints, a hook asks an account without a password for a step-up confirmation, the same one admin changes need. It must be made in this session in the last five minutes. Otherwise the request is refused with `403 STEP_UP_REQUIRED` before the endpoint runs. Better Auth still asks an account with a password for it.
- **A confirmation belongs to its session.** Turning the app on or off makes Better Auth replace the session, and a confirmation does not carry over, so the next change asks again. A replaced session keeps the time of the sign-in it came from, so confirming by a recent sign-in stays honest.
- **Turning it off forgets every trusted browser.** Better Auth forgets only the browser that turns it off. The others would otherwise skip a second factor set up again later.
- **The operator takes a lost second factor away.** `packages/db/src/reset-second-factor.ts`, run on the server, removes the second factor of one account by its email address, ends its sessions, and forgets its trusted browsers. The person then signs in with their first factor alone and can set the app up again. Each workspace they belong to records `team.second_factor_reset` in its audit log.
- **Workspace admins cannot reset it.** In cloud mode one account can belong to workspaces run by different people, so an admin of one could weaken that person's sign-in to all of them. A reset needs the server's operator, who checks first that it is the person, through a channel they already trust.
- **Passkeys require WebAuthn user verification.** Both registration and sign-in must prove the authenticator's fingerprint, face or PIN, because a passkey sign-in skips the authenticator app.

## Consequences

- An emailed code no longer gets anyone into an account whose owner set up the app.
- A passkey sign-in skips the authenticator step only after WebAuthn user verification. Registration and sign-in require the authenticator's fingerprint, face or PIN verification; possession of a security key alone is insufficient.
- A previously registered passkey without user verification will no longer sign in. Its owner needs another sign-in method to replace it.
- So does a Google sign-in, where an instance turns Google on: Google checks the person itself, with its own second factor if they set one up. Whoever controls the linked Google account can therefore sign in, confirm it is them, and turn the app off. The app protects an account against someone with its password or inbox, not against someone with its Google account.
- Losing the app and the recovery codes means asking the operator, and on cloud, waiting for them.
- An upgrade to Better Auth must keep `allowPasswordless`'s behaviour and the four endpoint paths the hook names. The server tests cover each.
