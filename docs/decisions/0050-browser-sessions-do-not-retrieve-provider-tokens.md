# 0050. Browser sessions do not retrieve provider tokens

Status: accepted
Date: 2026-12-17

## Context

The auth library stores Google tokens for sign-in and exposes endpoints that return them to a signed-in browser. A returned ID token can be used to create another OpenKYC session while valid, even after the original session is revoked. The console has no need to read or refresh provider tokens.

## Decision

Close the auth library's token retrieval and refresh endpoints before its wildcard route. Keep Google sign-in and internal token storage unchanged.

## Consequences

A browser session cannot retrieve stored provider credentials through these endpoints. Session revocation remains effective against a browser that held only that session.
