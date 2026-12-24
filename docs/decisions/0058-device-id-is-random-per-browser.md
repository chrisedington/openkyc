# 0058. The device id is random and kept in the browser

Status: accepted
Date: 2026-12-24

## Context

When an applicant sends everything, the page sends a device id with the submission. The server compares it with earlier submissions in the same workspace, and a match adds the "device seen on other cases" warning and its risk points to the case.

The id was the first 32 characters of the base64 of the browser's user agent and time zone. That is the first 24 characters of the user agent, which for most phones is `Mozilla/5.0 (iPhone; CPU` or the same prefix for Android. Every applicant on the same kind of phone sent the same id, so unrelated people were marked as one device and their cases scored higher for it.

## Decision

The id is a random UUID the applicant page makes once and keeps in the browser's local storage. Where the browser cannot keep it or cannot make one, the page sends no id, and the server skips the comparison as it already does for a missing id. The server, the stored column and the risk rule are unchanged.

## Consequences

Two submissions share an id only when they come from the same browser profile, so the warning means what it says. A person who clears their storage, uses a private window or switches browser gets a new id and is not linked to their earlier cases; the old value did not link them reliably either. The id says nothing about the device or the person, and it stays in that browser until its storage is cleared. Ids stored before this change are user-agent prefixes and will never match a new one, so old cases are not linked to new ones by device.
