# 0052. Approval waits for screening resolution

Status: accepted
Date: 2026-12-17

## Context

An API decision already refuses approval while a screening match is unresolved. A console reviewer could propose approval without that check, and a second approver could confirm a proposal saved before the check existed.

## Decision

The console refuses approval while any screening match remains pending or escalated. It checks under the same case-row lock used to resolve matches. Confirmation of an earlier approval proposal repeats the check. Declines remain available when screening is unresolved.

## Consequences

A reviewer must resolve the match before proposing approval. If an older proposal is waiting, the second approver can return it to review so the match can be resolved.
