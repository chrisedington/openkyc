# 0045. Keep the last usable sign-in method

Status: accepted
Date: 2026-12-17

## Context

A stored account is not always a working sign-in method. Password login can be disabled, and Google sign-in works only while configured. The method deletion route counted stored accounts without checking either setting. Concurrent deletions could also each pass its count before removing different methods. The auth library's account unlink endpoint used another count that did not know OpenKYC's settings.

## Decision

Use the OpenKYC method route for deletion of passkeys and linked accounts. Count only enabled account providers, and serialize the count and deletion for one user with a row lock in one transaction. Close the library's separate account unlink endpoint.

## Consequences

A stored but disabled account cannot justify deleting the last usable passkey. Simultaneous requests cannot both pass the last-method check, and account unlinking cannot bypass it.
