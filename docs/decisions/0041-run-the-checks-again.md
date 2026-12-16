# 0041. Running a case's checks again

Status: accepted
Date: 2026-12-16

## Context

A case is investigated once, when it is submitted. If a provider was set up afterwards, or the document reader got better, a case already in the queue kept results that no longer reflected what the server could do. A real case showed this: its passport photo was read before the reader handled phone photos, and it was screened before any screening source was on. The only way to get a fresh read was to open a new case and have the applicant start again.

The lifecycle had no way back from `ready_for_review` to `investigating`. A second run was also only half supported. It happened when an applicant resubmitted after a request for information. It replaced the checks, but added a second copy of every screening match and every source, and mixed both runs' steps in the trace.

## Decision

- **A new event, `rerun_requested`, moves a case from `ready_for_review` to `investigating`.** It goes through the transition function like every other move. The usual effects apply: timers, the job, the audit entry, and a `case.status_changed` webhook with `trigger: "rerun_requested"`.
  - Only an owner or admin may send it. It applies only to a case waiting in the queue, never one a reviewer holds or one already decided. A reason is optional and kept on the audit entry.
  - It is refused while any applicant file the checks read has been removed by retention or an erasure. A run without the files would replace what was read with "nothing was sent".
- **A run of the checks again always ends with a person.** It returns the case to the queue whatever it finds, even where the policy would approve a fresh submission on its own. Otherwise what reviewers judged on the case, such as dismissing a match, could turn into an approval nobody recorded.
- **The identity photos are read afresh first.** The job carries `rerun`, so a retried job reads again too and still ends with a person.
  - The newest photo for each side is read outside any transaction with the current reader.
  - The new readings are written in one short transaction that first confirms the case is still being investigated. Each replacement is recorded as `case.documents_reread`.
  - A photo whose file is gone, a photo the reader fails on, or a reading that could not be made because the models are missing, leaves the stored reading as it was. A selfie frame counts as an applicant file, like the uploads.
- **Every investigation, a re-run or a resubmission, replaces the previous run's findings without losing what a person did.**
  - Checks and the ownership tree are replaced, as before.
  - Screening matches nobody reviewed are replaced for each name the run screened, and only those. A name the run could not screen, because the list was not ready or the provider failed, keeps its open hits. So does a name it did not screen at all, such as a director the registry did not return this time. A match a person confirmed, dismissed or escalated stays, and is not added again when the run finds the same hit unchanged. A hit is the same when everything the reviewer judged is: the names, birth years and nationalities on both sides, the list, its category and its programmes. A hit whose list entry has changed since, such as a new birth year or a move from a PEP list to sanctions, is added again for a person to review.
  - The transition counts the matches still open and the ones confirmed, rather than the run's own matches. So a case run again after a reviewer confirmed a match is never approved automatically.
  - Each run's evidence names the run in its metadata (`runId`), and new evidence is numbered on from the case's highest number. The case page shows the latest run's sources and trace; earlier runs' sources stay on record, folded under the latest. Migration 0027 names the run for evidence written before this, matching each run and its evidence by the transaction time both were written at.

## Consequences

- An admin can bring a queued case up to date with one action, and the audit log says who did it, why and when.
- An integrator sees the status go from `in_review` to `processing` and back. It is the same webhook as any other status change.
- A re-run calls the configured providers again, at their usual cost.
- Nothing is deleted. Earlier runs' sources stay in the database and in the case export; their traces and recommendations stay in the database.
- A run that started before the newest request saves nothing: under the case lock, a job finds whether a newer investigation of the case was queued after it, as when a case timed out while a provider call was still going and an admin ran its checks again.
