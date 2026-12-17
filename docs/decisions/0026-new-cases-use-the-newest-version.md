# 0026. New cases use the newest published version of a flow, policy and questionnaire

Status: accepted
Date: 2026-12-15

## Context

Flows, policies and questionnaires are published as numbered versions of a slug: each publish adds a row with a new id and the next version number. Nothing chose between the versions. A case opened without a flow took any row marked active, with no order, and every version stayed active; a flow named its policy and its questionnaire by one version's id. In practice a new case got the first version of everything, so publishing a policy that accepts declines through the API, a flow with a new branch or a reworded questionnaire changed nothing, while the console said new cases would use it.

## Decision

- The newest version of a slug, the highest version number in the workspace, is the one new cases use. Nothing else marks it, so `workflows.active` and `policies.status` are dropped.
- An id names its slug, not one version. A case opened with a `workflowId` or `policyId` gets the newest version of that flow or policy, and a flow's policy and questionnaire steps resolve the same way when a case is opened. An integration keeps one id in its configuration while the flow is edited.
- A case opened without a flow uses the subject type's first-published flow: the starter flow in a new workspace. Publishing another flow does not change it; name that flow's id to use it.
- The case stores what it was opened with, in `policySnapshot` and `workflowSnapshot`, with each questionnaire step pointing at the version resolved then. An open case keeps those versions when something is published later.
- A slug keeps the subject type it was first published with. A business version of a people flow would otherwise become the default flow for people; it is refused (`subject_type_changed`) and belongs under its own slug.
- Publishing takes a lock on the workspace and slug, so versions published at the same time are numbered one after the other. A flow that names a policy or questionnaire the workspace does not have is refused (`unknown_policy`, `unknown_questionnaire`), where the database used to answer with an error.
- `GET /api/v1/workflows`, `/policies` and `/questionnaires` list the newest version of each slug, once.
- Publishing a flow, a questionnaire or a policy takes an admin signed in to the console, as publishing a policy already did. A flow's steps decide which checks a case requires and a questionnaire's rules decide which decisions need a second approver, so once a publish reaches every new case, an API key with `workflows:manage` could otherwise weaken them for all. Keys with that scope still read the lists.

## Consequences

- Publishing is now a live control. A policy published in the console applies to every case opened afterwards; a signed-in admin must first confirm their identity as [0006](0006-authentication-and-tenancy.md) requires.
- An API key can no longer publish a flow or a questionnaire. Nothing in the SDK or the guides did.
- **Existing workspaces change on upgrade.** Versions published before this change never reached a case. After it, the newest version of each slug does, so whatever an admin published last, perhaps as an experiment that seemed to do nothing, applies to the next case. Admins should look over Flows, Questionnaires and Policies after upgrading.
- A flow and its policy both say which checks a case needs, and the flow wins: its enabled steps become the case's required checks, as they did before this change (`compileWorkflowToPolicySnapshot`). A flow without document and selfie steps opens cases that need neither, whatever the policy lists. Making the policy a floor the flow cannot go below is a separate decision.
- There is no way to keep new cases on an older version except publishing it again as the newest.
- Older versions stay in the database, and cases opened under them keep pointing at them. The lists no longer show them.
- Choosing a default flow other than the first-published one would need a setting; nothing in the console creates a second flow for a subject type today.
