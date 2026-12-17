# 0055. Built-in selfies need review by default

Status: accepted
Date: 2026-12-17

## Context

[ADR 0031](0031-built-in-liveness-counts-by-default.md) let new workspaces count OpenKYC's head-turn challenge towards automatic approval. Its model-backed test also demonstrates that stored photos of the document holder looking straight and to either side can pass. The challenge cannot establish that the person is present now. A copied identity document and those photos could therefore reach automatic approval if the other checks pass.

## Decision

Both starter policies set `autoApprove.trustBuiltInLiveness` to false. A pass from the built-in challenge goes to a person; the other checks and an explicitly configured provider liveness result keep their existing rules. An owner or admin may publish a versioned policy that turns the setting on after reading the limitation. Existing published policies and case snapshots are not rewritten.

## Consequences

New KYC workspaces review cases that rely on built-in liveness. Existing workspaces that previously published a trusting policy must review that choice themselves; changing a starter policy cannot revoke their versioned decisions. The test of the starter policy's face check guards the new default.
