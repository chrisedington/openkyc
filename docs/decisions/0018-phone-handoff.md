# 0018. A computer hands the hosted flow to a phone with the same link, drawn as a QR code in the page

Status: accepted
Date: 2026-12-15

## Context

Many applicants open the verification link on a computer. A webcam takes poor photos of an identity document, and some computers have no camera at all, so the flow needs a way to move to the person's phone. Afterwards the person must end up back where they started, on the computer, where their session with the business lives.

## Decision

- The phone opens the same applicant link, with `?handoff=1` added. The link is already the credential for the flow, and no second token is issued. The handoff therefore adds no new trust boundary: whoever can read the link could already use it.
- The QR code is drawn in the browser by [`uqr`](https://github.com/unjs/uqr) (MIT, no dependencies; a port of Project Nayuki's QR encoder). It is drawn as an SVG path from the module matrix, with no `innerHTML`. A hosted QR image service is never used: it would receive the link, and so the applicant's access.
- The computer follows the phone through `GET /api/applicant/:token/status`. That route returns the case state, upload counts and liveness progress, and none of the person's details. It has its own rate limit, so polling every 4 seconds does not use up the phone's allowance on a shared connection. The computer stops polling while its tab is hidden.
- When the phone submits, the computer shows the finished screen and goes back to the business's return address. The phone tells the person to go back to their computer and never redirects itself.
- The handoff is offered, never forced. It appears only on a device with a fine pointer, hover and a wide screen, and only while a camera step is unfinished. "Continue on this computer" is always there, and so is a "Use your phone's camera instead" link on camera steps.

## Consequences

- The link appears on screen as a QR code, as it already does in the address bar. Anyone who can photograph the screen can open the flow, as they could by reading the URL.
- A tablet with a trackpad, or a narrow computer window, is treated as a phone. The person can still use the copy-link button.
- Each device starts at the first step not yet done once anything has been sent, so switching between devices, or reloading after the phone's camera app, does not start over.
