# 0015. What checks find is sealed like the profile

Status: accepted
Date: 2026-12-15

## Context

A person's profile and the files they send are sealed with the tenant's data key (AES-256-GCM, envelope encryption). What the checks read from those files was not:

- `checks.data` held what each check found: the passport's MRZ (name, date of birth, document number), the South African ID number and its PDF417 text, registry officers, the device's IP address.
- `evidence.metadata` held what was read from each uploaded photo, and the investigation's own notes on each source.

A copy of the database therefore gave away much of what the encryption was meant to protect.

## Decision

- `checks.data` is replaced by `checks.encrypted_data`: the whole findings object, sealed with the tenant's key. It is opened only to show a case to someone who may read it (the case detail and the export).
- `evidence.metadata` keeps only what is not personal, such as the upload slot the pipeline looks up. What was read from a photo, and what the investigation noted about a source, go in `evidence.encrypted_payload`. That field already held sealed details, and reading one item records the read.
- The pipeline is handed a `seal` function, so `persistInvestigation` cannot store a finding in the clear.

## Consequences

- A check's status, kind, reason codes and label stay in the clear. The queue, the decision read and webhooks need them, and they hold no personal data. `detail` and `warnings` are reviewer prose that may quote what was read (ADR 0012). They stay in the clear for now, and erasure clears them.
- Agent traces and the recommendation's claims are prose about the case, also still in the clear. They are cited by evidence ID, and erasure removes them.
- Existing findings are not converted: migration 0008 drops the plain column. No instance holds production data yet. Investigating a case again writes its findings sealed.
