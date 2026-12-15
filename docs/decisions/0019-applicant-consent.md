# 0019. The hosted flow takes nothing until the person agrees to a notice the server wrote

Status: accepted
Date: 2026-12-15

## Context

The hosted flow collects identity documents, a selfie compared with the document photo, and device details. A face comparison uses biometric data, which the GDPR (Article 9) and laws such as Illinois' BIPA allow only with the person's explicit, informed agreement. Until now the flow opened straight on the camera. Nothing told the person what would be taken, and nothing recorded that they agreed.

## Decision

- The server writes the notice from the case's own workflow and policy (`consentNotice` in `@openkyc/core`). It names the business and lists what each enabled step asks for. It says when the face is used and how, and that no face template is stored. It covers screening only when the workflow runs it, and always says that IP address, browser and device are noted. It gives the file retention days from the case's policy, which the worker enforces every hour, and says what is kept after that: the details read, each check's result and the decision. A notice built from the workflow cannot claim a step that does not run, or leave one out.
- The page shows that notice and sends back its SHA-256. The server rebuilds the notice and refuses (409 `notice_changed`) a hash that no longer matches, so what is recorded is what the person read.
- Agreement sets `cases.applicant_consented_at` once and appends `applicant.consented` to the case's audit chain. The entry carries the notice version, its hash and the whole notice, which names no person. What the person agreed to can then be read back from the chain alone, whatever the code or the workspace's name say later. A second tap records nothing more.
- A test pins the notice's hash for each version. Changing the wording without raising `CONSENT_NOTICE_VERSION` fails it.
- Every route that takes something from the person goes through one gate, `openForApplicant`: documents, selfie, profile, questionnaire, registry lookup and submit. Before agreement they answer 403 `consent_required`. Reading the flow and its status stays open, because the notice is part of the flow.
- "Not now" sends nothing to the server. The link stays usable, and the notice is shown again.

## Consequences

- A business that sends people to its own capture screens through the API, rather than the hosted flow, must collect agreement itself. The gate covers only the hosted flow's routes.
- Changing the notice's wording changes its hash. A person who has the old page open is asked to read the new one.
- On upgrade, applicants already part-way through a flow are shown the notice on their next visit and must agree before sending anything more. What they sent before the upgrade stays on the case.
- Not covered yet: a link to the business's own privacy policy, and a contact for questions or for withdrawing agreement after sending. Adding the privacy link changes the notice, so it comes with a new version.
- The notice is in English, as is the rest of the flow.
- The notice says what OpenKYC does. A business may still need its own privacy policy and legal basis for the wider relationship with its customer; OpenKYC does not provide one.
