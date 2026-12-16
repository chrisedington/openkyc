# 0035. The console names the workspace it shows on every request

Status: accepted
Date: 2026-12-15

## Context

A signed-in person's session holds one active workspace ([0006](0006-authentication-and-tenancy.md)), and every tab of their browser shares that session. In cloud mode one person can belong to several workspaces ([0033](0033-cloud-sign-up.md)). When a second tab switches workspace, the session moves, and the first tab still shows the old workspace. Its next request then acts in the new one: publishing a flow, adding a key or inviting someone would land in a workspace the person is not looking at.

The session can also move without a switch. Turning on two-factor authentication replaces the session with a copy of the one it read, so a switch made while that request runs is lost from the copy.

## Decision

- **The console names its workspace.** Once the console has read who is signed in, every request it sends carries `x-openkyc-workspace` with the ID of the workspace it shows (`WORKSPACE_HEADER` in `@openkyc/core`). Pages outside the console, such as the switching page and the applicant flow, send none.
- **The server compares, and never chooses.** For a session, the guard compares the named workspace with the session's before any route runs. When they differ, the request is refused with `409 workspace_changed`, and nothing is written. The workspace a request acts in still comes only from the session. A request without the header is unchanged, and so is a request with an API key, whose workspace is the key's.
- **One answer for every mismatch.** The refusal is the same whether the named workspace is another of the person's or one they do not belong to, so it says nothing about other workspaces.
- **The switch route is exempt.** `POST /api/security/switch-workspace` chooses the session's workspace itself and checks membership, so a page that shows the old workspace can move the session back to it.
- **The console stops and asks.** On a refusal, the console shows one notice. The person either moves the session back to the workspace the page shows, keeping the page and any unpublished edits, or opens the workspace the session is in.
- **Reads wait for the answer; nothing else is repeated.** A read the server refused waits until the person chooses, and is sent again once they continue here, so the page fills in where it is. A write is not repeated: it changed nothing, and the person does it again. Nor is a read the person asked for by an action that the server records, such as a case export (`action: true`): it runs only when asked. A held read is dropped, never sent, when the view that asked for it has closed (its signal is aborted) or when the console that held it closes. A refusal that arrives after its console has closed holds nothing.

## Consequences

- This is a consistency check for an honest console, not an access control. A client can leave the header out, and then gets what its session allows, as before.
- Two tabs in two workspaces at once are not possible in one browser. A tab used after another switched asks first, and moving it back moves the other tab too, which asks in turn when it is next used.
- A future client that wants this protection sends the header. Integrations with API keys need nothing.
