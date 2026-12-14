# 0010. Face checks and document reading on the server with pinned open models

Status: accepted
Date: 2026-12-14

## Context

The applicant flow used to send its own verdicts: the browser said whether liveness passed and
what the face-match score was, and the server stored them. Anyone could post `livenessPassed: true`.
Verification has to happen where the applicant cannot change the answer, and the core must run
without a hosted vendor (ADR 0004).

## Decision

- Face detection and face comparison run on the server with onnxruntime-node (CPU only) and two
  open models: YuNet (MIT) and SFace (Apache-2.0), from OpenCV Zoo.
- Machine-readable zones are read with Tesseract (tesseract.js) and an OCR-B model
  (Apache-2.0), and ID card barcodes with zxing-wasm (Apache-2.0). Both run locally; neither may
  fetch data from a CDN.
- Model files are not committed. They are downloaded from pinned revisions and checked against
  SHA-256 hashes in `packages/vision/models.json` by `pnpm models:fetch`, in CI and the Docker
  build. The server hashes each file again before loading it.
- Uploaded images are re-encoded on arrival (`normaliseUpload`), which removes metadata and
  trailing bytes, and only JPEG, PNG and WebP are accepted, recognised by their bytes.
- Face embeddings are never stored. Scores and the decision they led to are.
- A check that cannot run (a model missing, no face found) sends the case to a person. It never
  passes.

### Passive anti-spoofing is left out

The small open anti-spoofing models we evaluated (MiniFASNet variants) carry Apache-2.0 licences
on the weights, but the ones with published ONNX files were trained on CelebA-Spoof, whose
agreement limits the data to non-commercial research. Whether that reaches the trained weights is
unsettled, and OpenKYC is meant for commercial use. We do not ship them.

Liveness instead rests on an active challenge issued and checked by the server (head turns in a
random order, the same face in every frame, time limits). It is weaker than passive liveness
that an accredited lab has tested against presentation attacks. A model trained on commercially usable data can be added later behind the same check.

## Consequences

- New runtime dependencies (onnxruntime-node; tesseract.js; zxing-wasm) and about 39 MB of model
  files in the image. onnxruntime-node installs builds for every system, about 300 MB; the image
  keeps only its own, about 25 MB. It runs on glibc only, so the image is Debian, not Alpine.
- ONNX Runtime's Linux and macOS builds send usage telemetry to Microsoft unless
  `ORT_DISABLE_TELEMETRY=1` is set when the library loads. OpenKYC sends nothing it was not
  configured to, so the switch is required: the image sets it, and without it the face models stay
  off (see `packages/vision/src/onnx.ts`). The vision self-check fails when it is missing.
- Verification no longer trusts the browser. Liveness has not been tested against ISO/IEC
  30107-3 by any lab, and the docs say so wherever liveness is described.
- HEIC uploads are refused, because the prebuilt image library cannot decode HEVC. Browsers
  convert camera captures and library picks to JPEG.
