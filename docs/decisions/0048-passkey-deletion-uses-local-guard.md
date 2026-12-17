# 0048. Passkey deletion uses the local guard

Status: accepted
Date: 2026-12-17

## Context

OpenKYC refuses to remove a person's last sign-in method. The auth library also exposes a passkey deletion endpoint that checks ownership but does not check for another sign-in method. A signed-in passwordless account could remove its only passkey through that endpoint.

## Decision

Close the library's passkey deletion endpoint. Passkeys can be removed only through OpenKYC's method route, which checks the signed-in user and refuses removal of the last sign-in method.

## Consequences

A session cannot bypass the last-method rule by calling the library endpoint. Passkey removal clients must use the OpenKYC route.
