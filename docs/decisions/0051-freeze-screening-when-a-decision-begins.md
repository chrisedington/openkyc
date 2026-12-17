# 0051. Freeze screening when a decision begins

Status: accepted
Date: 2026-12-17

## Context

Resolving a screening match changes both the match and the case's current screening check. The route could change a final case's record, or change it after the first reviewer had proposed a decision awaiting second approval. A concurrent decision could also read the old screening result before resolution finished.

## Decision

A reviewer may resolve a match only while the case is ready for review or in review. The resolution locks the case row before changing the match or check. Both decision routes lock the same row before reading screening results. The open screening queue includes only matches a reviewer can still resolve. A case in any other state returns a conflict without a new screening audit event.

## Consequences

Reviewers cannot change a screening resolution after a decision starts or a case closes. Any later correction needs a separate recorded action.
