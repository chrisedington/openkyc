# 0031. The built-in selfie check counts by default

Status: superseded for new workspaces by [ADR 0055](0055-built-in-selfies-need-review-by-default.md)
Date: 2026-12-15

## Context

[ADR 0011](0011-verification-results-come-from-the-server.md) left OpenKYC's head-turn challenge out of automatic approval unless a policy turned on `autoApprove.trustBuiltInLiveness`. With it off, every KYC case with a selfie step waits for a person, even one with a valid document, a strong face match and clear screening. A hosted verification service approves those cases on its own, so a workspace moving from one would review every case by hand.

No passive anti-spoofing model trained on commercially usable data is available to ship ([ADR 0010](0010-server-side-face-checks.md)). The head-turn challenge is the strongest check that runs without a vendor.

## What was tested

`apps/web/server/liveness-attacks.test.ts` sends attack frames through the real face models, as the hosted flow sends them, on a clock the test controls. None of these passes:

- a photo held still in front of the camera;
- a turn the other way from the one asked;
- someone else taking over after the first frame: the challenge fails;
- a recording that turns once each way, played against the other order;
- a turn that arrives faster than a head can move.

What does pass: photos of the person looking straight and turned to each side, shown in turn. The test's own control is exactly that, and the end-to-end suite's camera is a looping video of the same kind. A video of the person turning both ways passes too.

## Decision

- **New workspaces start with `trustBuiltInLiveness` on**, in both starter policies. A pass counts towards automatic approval like any other passed check.
- **A policy saved without the field reads it as off**, as before. Existing workspaces keep the policies they published; an admin turns it on under **Policies**.
- **A case whose workspace has no policy published for it approves nothing on its own.** Before, it fell back to the starter policy, which approves low-risk cases; now that fallback keeps automatic approval and the built-in check off, so only a published policy can turn either on.
- **Nothing else about approval changes.** The selfie must still match the portrait on the photo the MRZ was read from, the MRZ must validate, screening must be clear and the risk must be within the policy's limit. To pass on someone else's behalf, an attacker needs their identity document and photos or video of their face from the front and both sides.

## Consequences

- More KYC cases approve without a person. A workspace that onboards higher-risk customers should turn the setting off, or use a liveness provider once an adapter exists; this switch never applies to a provider's results.
- The policy page says what the check stops and that a video of the person can pass it.
- The attack tests run in CI, so a change that lets one of those attacks through fails the build.
