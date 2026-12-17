# 0011. Verification results come from the server; liveness is a guided head turn

Status: accepted; the proof of address part is superseded by [0040](0040-proof-of-address-pdfs-read-in-the-worker.md)
Date: 2026-12-14

## Context

The hosted flow accepted JSON describing an upload: MRZ lines, extracted text, an issue date, a
liveness flag and a face-match score. The agents trusted those fields, and several checks passed
when a field was missing. ADR 0010 put the readers on the server; this decision moves the trust
boundary there too.

## Decision

- The applicant sends files and nothing that describes them. `POST /api/applicant/:token/documents`
  takes a slot (`id_front`, `id_back`, `proof_of_address`, `corporate_document`) and one file of
  at most 12 MB. Images are normalised and read on arrival; what was read is stored in the
  evidence row's `metadata.reading`, which only server code writes. Proof of address and company
  documents may also be PDFs, which are stored as sent and never parsed on the server.
- Every upload is kept. The investigation uses the newest upload for each slot, so a retake
  replaces the photo it retakes without deleting evidence.
- Checks fail closed. An identity document passes only on an MRZ read by the server with valid
  check digits, in date, not a specimen, and matching the details the business gave. A South
  African ID card read from its barcodes always goes to a person, because nothing yet ties the
  barcode on the back to the portrait on the front. Proof of address always goes to a person.
- The applicant cannot change identity details the business supplied. The profile route fills in
  missing fields only, after checking them against the profile schema.
- Liveness is a guided head turn checked on the server (`@openkyc/core` liveness): look at the
  camera, then turn to each side in an order the server picks. The browser posts about three
  frames a second; the server measures each one and answers with what to do next. A turn counts
  only as one unbroken run of frames over at least 300 ms that moves at least 0.2 eye-widths
  towards the side asked, without moving back. Only the frame that completes each pose is kept,
  as evidence, and the turned frames must show the same person as the straight one. A challenge
  expires after 90 seconds. Its state is one column, changed only by `advanceLiveness`,
  `failLiveness` and `markLivenessUnavailable`.
- The selfie step never traps the applicant. It settles on a pass, on a failure, when the server
  cannot run the check (no face models: the challenge ends as `unavailable` at once), or once
  three attempts are used up (`livenessStepSettled`). Anything but a pass goes to a person, who
  sees the straight-on frame of any attempt that kept one.
- The selfie is compared with the document portrait during the investigation, not at capture.
  The portrait comes from the same photo as the MRZ the identity check reads (`identityImages`).
  When they can only be found on separate photos, as on an ID card with its MRZ on the back,
  the face check goes to a person: two photos could be of two different documents.

## What the liveness challenge does not prove

It shows that someone followed live instructions in front of a camera. It is not tested against
presentation attacks: a replayed video, or photos of the person turning the right way, can pass.
So policy decides whether it counts without a person: `autoApprove.trustBuiltInLiveness`. It was
off by default; [ADR 0031](0031-built-in-liveness-counts-by-default.md) turned it on for new
workspaces, then [ADR 0055](0055-built-in-selfies-need-review-by-default.md) restored the safer
default. While it is off, a passed challenge with a matching face still goes to a person.
No liveness provider adapter exists yet. When one is added, its results will carry its own
method name, and this switch will not apply to them.

## Consequences

- Clients written against the old JSON upload route break; there were none outside this
  repository.
- Applicants need a camera for the selfie step. Without one they use up the step and a person
  compares their photos, which is slower for them and costs reviewer time.
- With `trustBuiltInLiveness` off, which is the default, no case with a selfie step is approved
  automatically. Turning it on is a decision for each business, made knowing the limits above.
- The e2e suite drives the camera with a generated video of an invented person
  (`e2e/fake-camera.ts`).
