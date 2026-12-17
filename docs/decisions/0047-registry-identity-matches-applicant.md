# 0047. Registry identity must match the applicant

Status: accepted
Date: 2026-12-17

## Context

A registry adapter can return an active company for a number supplied in an application. The investigation accepted that record as a match without comparing its legal name with the applicant's. Its officers and owners could then be presented as the applicant's.

## Decision

Adapters leave undisclosed registry names empty instead of copying the applicant's name into the result. Compare the returned legal name with the applicant's using the existing company-name normalization. If either name is empty after normalization, or the names differ, keep the registry record as evidence, mark the registry check for human review, and do not attribute its officers or owners to the applicant. A name discrepancy does not automatically decline the case.

An explicit negative VAT verdict fails the registry check even when the registry withholds the name. Without a verdict the lookup is incomplete. The applicant's website and declared activity are checked independently of registry identity.

## Consequences

An applicant cannot use another active company's number to get a passed registry match. Name variations that normalization does not cover need a reviewer to verify them.
