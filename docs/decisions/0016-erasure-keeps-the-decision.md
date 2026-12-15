# 0016. Erasing a person removes what describes them and keeps what was decided

Status: accepted
Date: 2026-12-15

## Context

A person can ask a business to delete their data. The business may also have to keep a record of its checks for years under anti-money-laundering rules. Before this decision, the erase action replaced the person's name and profile and left everything else: the passport photos in storage, what was read from them, screening and device reports, questionnaire answers and the investigation's notes.

## Decision

Erasing a subject (`POST /api/v1/subjects/{id}/erase`) runs only when all of the subject's cases are final. An admin does it, with a recent identity confirmation and a reason.

**Removed**, across every case about the subject:

- every stored file, deleted from storage;
- the subject's profile, name and identifiers;
- evidence titles, sealed details and hashes;
- what each check found, its detail and its warnings;
- the subject's side of screening matches, and the list entry of every match a reviewer did not confirm (it is someone else, whose name resembles the subject's);
- ownership records, questionnaire answers, device and IP reports, and liveness sessions;
- ongoing monitoring of those cases;
- the investigation's trace and recommendation.

**Kept:**

- the case and its final state, and the business's own reference (`externalRef`) and metadata;
- each check's kind, status and reason codes;
- a confirmed screening match's list entry, the record of the screening decision;
- decisions and their reasons, and reviewers' notes;
- the audit log, with a `subject.erased` entry that records who erased the subject, why, and how many cases and files.
- webhook events already sent or still being sent, in the delivery log and the job queue, until their 30 days are up. An event carries only fields this list keeps: the case's IDs, reference code, `externalRef` and metadata, its states and the decline reason's code.

The business can still show that it checked someone, what the outcome was and why. What is left can still point to the person in three ways, each kept on purpose:

- `externalRef` links the record to the business's own customer, which is how the business finds it again;
- a confirmed sanctions or PEP match names the list entry the person was found to be;
- reviewers' text (decision reasons, notes, requests for information) is kept as written.

Files are deleted first, then the database rows in one transaction. If the transaction fails, running erasure again finishes the job: deleting a file that is already gone is not an error.

## Consequences

- Reviewers should not copy personal details into reasons or notes, because erasure keeps them. The console says what stays before anyone confirms.
- A subject with an open case cannot be erased. Withdraw the case first, which stops the applicant's link.
- Erasure is not reversible, and backups are outside its reach. Operators set their own backup retention.
