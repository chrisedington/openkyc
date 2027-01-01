# 0059. Keep one service in charge of a copied case

Status: accepted
Date: 2027-01-01

## Context

During a migration the original service can still accept evidence and decisions. A copied case needs to show that status without asking a second team to handle it.

## Decision

Only trusted imports may set a case's external source. While it is set, reviewers can find the case in the full list. The original service owns decisions and deadlines. OpenKYC excludes the copy from local work queues and refuses local transitions. The source is independent of the status, so an open review stays an open review.

## Consequences

An import must preserve the source identifier, record updates on the audit chain, respect erasure and retention, and omit applicant tokens and local jobs. An administrator can erase a copy even while the original is open. A handover of open cases requires an explicit separate operation.
