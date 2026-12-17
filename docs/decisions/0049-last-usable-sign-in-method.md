# 0049. Keep the last usable sign-in method

Status: accepted
Date: 2026-12-17

## Context

A stored account is not always a working sign-in method. Password login can be disabled, and Google sign-in works only while configured. The method deletion route counted stored accounts without checking either setting. Concurrent deletions could also each pass its count before removing different methods. The auth library's account unlink endpoint used another count that did not know OpenKYC's settings.

## Decision

Use the OpenKYC method route for deletion of passkeys and linked accounts. Exclude the method being removed, then check for an enabled account provider or a passkey that has verified the user during sign-in. Hold the user row lock through this check and deletion in one transaction. Close the library's separate account unlink endpoint.

Record the first successful user-verified authentication on the credential itself. Existing and newly registered keys start unproven. A registration, device type or signature counter alone cannot show that sign-in works under the verification policy in [0036](0036-second-factor-without-a-password.md).

## Consequences

A stored but disabled account cannot justify deleting the last usable passkey. Simultaneous requests cannot both pass the last-method check, and account unlinking cannot bypass it.
