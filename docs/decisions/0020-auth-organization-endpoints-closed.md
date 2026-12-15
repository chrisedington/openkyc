# 0020. The auth library's organization endpoints are closed

Status: accepted
Date: 2026-12-15

## Context

OpenKYC keeps workspaces, members and invitations in the tables Better Auth's organization plugin defines, so sessions can carry the active workspace. The plugin also serves its own HTTP endpoints under `/api/auth/organization/*`. Nothing in OpenKYC calls them, but they were reachable. With an owner's session, one request could delete the workspace, rename it, set its logo to any remote address, or make any member an owner. None of these asked for step-up or wrote an audit entry. The plugin also does not know OpenKYC's roles, so it cannot invite a reviewer.

## Decision

- Every path under `/api/auth/organization/` answers 404 before the request reaches the library. The whole prefix is closed, not a list of paths, so an endpoint a later version adds is closed too.
- Workspaces, members and invitations change only through OpenKYC's own routes. Those routes check OpenKYC's roles, ask for step-up where a change is sensitive, and write the audit log.
- A test reads every organization endpoint the library declares and checks each one is refused for an owner and for a reviewer.
- The plugin stays installed for its tables and for the session's active workspace. Server code may still call it directly; only the HTTP endpoints are closed.

## Consequences

- An OpenKYC route must exist for each team change a workspace needs. Today that means inviting, accepting an invitation, changing a role and removing a member.
- Upgrading Better Auth cannot reopen an organization endpoint without the test failing.
