# 0021. An invitation names an address, and only its owner can use it

Status: accepted
Date: 2026-12-15

## Context

[0020](0020-auth-organization-endpoints-closed.md) closed the auth library's organization endpoints, so a workspace gains and loses members only through OpenKYC's own routes. Before this record there were no such routes: a self-hosted workspace could not add a second person, and no case that needs a second approval could get one.

An invitation link is passed around by email and chat, and may be forwarded, logged or left open on a shared computer. It cannot be what grants access.

## Decision

- An owner or admin invites an email address with a role. Only an owner may invite an owner. Inviting and changing roles need step-up; withdrawing an invitation does not, because it narrows access.
- Accepting needs a signed-in person whose verified address equals the invited one. On an invite-only server, the invited address can create an account only by proving the mailbox, by an emailed code or a verified Google account. Holding the link proves nothing.
- An invitation is `pending` until it is `accepted`, `revoked` or `expired` (48 hours), through one transition function in `@openkyc/core`. None of the last three moves again. An unknown stored status reads as `revoked`. Inviting the same address again withdraws the earlier link.
- An invitation is only as good as its sender's access. Changing or removing a member withdraws the pending invitations they sent that their new role could not send, in the same transaction. Accepting checks the sender again, so a link left by any other path is refused.
- A workspace always keeps an owner, and only owners change or remove owners. Owner rows are locked while they are counted.
- Every change writes the audit log: `team.invited`, `team.invitation_revoked`, `team.joined`, `team.role_changed` and `team.member_removed`.
- The link comes from the configured base URL. Without a mail server, the console shows it to pass on by hand.
- A server with no way to prove an address (no mail server and no Google sign-in, in production) refuses to create invitations and says what to set up. A link no one could complete is not offered.
- An account made by an emailed code has no name. Accepting asks for one, and only fills an empty name.

## Consequences

- Someone whose mail goes to a different address than their account cannot join until invited at the address they sign in with.
- An invitation for an address that later changes owner (a reused mailbox) is as safe as that mailbox; 48 hours keeps that window short.
- A future single sign-on or SCIM integration has to go through the same routes, or a reviewed route of its own, so roles, step-up and the audit log still apply.
