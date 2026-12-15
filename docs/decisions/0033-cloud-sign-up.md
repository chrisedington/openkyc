# 0033. In cloud mode, people sign up and create their own workspaces

Status: accepted
Date: 2026-12-15

## Context

`DEPLOYMENT_MODE=cloud` was meant for running OpenKYC as a hosted service, where each business signs up on its own ([0006](0006-authentication-and-tenancy.md)). Until now the mode only opened registration. A new account had no way to get a workspace: one was created only by the first-owner claim, so a person who signed in to a cloud server was told to wait for an invitation that no one could send.

Open registration also let anyone create an account by email and password for an address they did not own. The person who really owns that address would find an account waiting when they signed up, with a password someone else knows.

## Decision

- **Signing up is proving an address.** With registration open, an account is created only for an address shown to be the person's: by a code emailed to it, or by a verified Google account. A password sign-up for an unproven address is refused, on self-hosted servers with open registration too.
- **A signed-up person creates and owns workspaces.** `POST /api/workspaces` makes one with the same starter policies, flows and questionnaires as a claimed server, a key of its own, and the person as its owner, then opens it in their session. `/new-workspace` in the console asks for a workspace name, and for the person's name if their account has none. The workspace switcher offers another, and the screen for someone in no workspace offers one.
- **Limits.** One person may create workspaces until they own `CLOUD_MAX_WORKSPACES_PER_USER`, 3 unless set. Each client address may create 10 an hour. The limit is on creating: the owner of another workspace can still make someone an owner there, by invitation or by changing their role. That is that owner's decision, and it is not counted. Workspace names follow the rule for names everywhere: plain text, with no links or email addresses, since they appear in invitation emails.
- **The operator's terms.** When `CLOUD_TERMS_URL` is set, the owner must agree to it to create a workspace. `CLOUD_PRIVACY_URL` is linked beside it. The new workspace's audit log records `workspace.created` with the terms address agreed to, and the privacy notice address when the form says it showed it. The form sends the account, the terms and the privacy notice it showed, "none" included. If any has changed since, the request is refused and the form shows the current ones.
- **One request, one workspace.** The workspace, its owner, its starter setup, the owner's name and the `workspace.created` record are written in one transaction, so a failure leaves nothing to count against the limit. The form sends one key with every try, kept on the workspace with its creator, so a retry after a lost answer returns the workspace already created, whatever the person's role there now. It does not move them back to it if they have since chosen another.
- **What a cloud server needs at boot.** In production, it needs SMTP, since sign-up depends on an emailed code. It also refuses `OUTBOUND_ALLOWED_NETWORKS`, which would let every workspace's webhooks reach those networks ([0024](0024-outbound-address-checks.md)). Outbound calls ignore the setting in cloud mode wherever they run, so a worker started with it reaches no private network either.
- **Claiming is separate from signing up.** A cloud server takes sign-ups before its operator claims it. As on a self-hosted server, the operator's setup link creates their account and first workspace, and then stops working. Claiming gives no access to anyone else's workspace.

## Consequences

- A cloud server is usable by the public as soon as it boots with SMTP. Its operator is responsible for the terms and privacy notice it links, and for the mail it sends.
- Out of this decision, and still to do for a paid service:
  - billing, metering and plan limits (every workspace is on `cloud_starter`, which limits nothing);
  - an operator's view of all workspaces;
  - suspending or deleting a workspace;
  - deleting an account.
- `DISABLE_REGISTRATION=invite_only` on a cloud server closes sign-up, and the server grows by invitation, as a self-hosted one does. `true` closes it further: an invited person cannot create an account either, so only people who already have one can join.
