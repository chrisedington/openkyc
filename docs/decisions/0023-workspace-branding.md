# 0023. Workspaces brand the applicant page, and logos are redrawn on the server

Status: accepted
Date: 2026-12-15

## Context

The applicant page already showed a workspace's name, logo and colour, but nothing could set the logo or colour, so every workspace looked like the default. The notice applicants agree to ([0019](0019-applicant-consent.md)) named the business without a way to reach its privacy policy, which a person deciding whether to send their passport will want to read.

A logo is a file an admin uploads and every applicant's browser then loads. It is also the one image the server shows to people outside the workspace.

## Decision

- **Settings → Workspace** sets the name, logo, colour and privacy policy, with a preview of the top of the applicant page. Anyone in the workspace can read it. Changing it needs an admin with step-up, and each change writes the audit log (`workspace.updated` with before and after, `workspace.logo_changed` with the PNG's hash, `workspace.logo_removed`).
- **The server redraws every logo.** sharp decodes a PNG, JPEG or WebP of up to 2 MB and writes a new PNG of at most 256 pixels on a side, keeping transparency. SVG, GIF and anything sharp cannot decode are refused. Whatever else the upload carried (metadata, extra chunks, script) does not survive the redraw.
- The PNG uses a palette of at most 256 colours. A logo loses nothing visible, and the palette bounds the file at about a byte a pixel: a flat logo is 5 to 15 KB, and even a photograph stays under 70 KB.
- The logo is stored in the workspace row as a `data:image/png` URL. That needs no storage bucket, public route or cache rules. The applicant page loads it once. The handoff screen polls a status route that does not carry it. `/api/security/me` selects named columns, so the logo is not sent with every console page.
- **The colour needs 3:1 contrast on white**, the WCAG minimum for graphics, because it fills the progress bar on the white page. Text on it is white or ink, whichever reads better.
- **The privacy policy must be an https:// address on a public domain.** The notice links it, so it raises `CONSENT_NOTICE_VERSION` to 2. Its pinned hash covers the link, and the link is part of what an agreement records.
- **Changing the name or privacy policy changes the notice.** Someone reading the old notice who then agrees is refused with `notice_changed` and shown the new one, as the agreement carries the hash of what they saw. Someone who already agreed is not asked again: their agreement and the notice they read stay in the audit chain.

## Consequences

- A workspace that never sets a privacy policy gets a notice with no link, as before, under version 2.
- An agreement recorded under version 1 keeps that version and its notice in the audit chain. Nothing is rewritten.
- A larger logo, or one served from a CDN, would need a storage object and a public route. That is a change to this record.
