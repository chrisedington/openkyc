# 0040. Proof of address PDFs are read in the worker

Status: accepted
Date: 2026-12-16

## Context

Every proof of address went to a person with `PROOF_OF_ADDRESS_NOT_READ`. [ADR 0011](0011-verification-results-come-from-the-server.md) stored PDFs as sent and never parsed them, so the check had nothing to compare.

Most utility bills and bank statements are downloaded as PDFs with a text layer. Didit reads and matches them, and a business moving from it expects the same.

A PDF is complex input that the applicant controls. Parsing one on the request path would put a large parser where a slow or hostile file could hold up the web server.

## Decision

- **The worker reads the text of a PDF proof of address when the case is investigated.** The web server still stores PDFs as sent and never parses them. Photos of a proof of address go to a person, as before.
- **Text is read with pdf.js** (`pdfjs-dist` 6.5.438, Apache-2.0), pinned like every dependency.
  - Only text is read. Its optional native canvas package (`@napi-rs/canvas`), used to draw pages, is left out of the install and the image (`ignoredOptionalDependencies` in `pnpm-workspace.yaml`).
  - Font loading and XFA forms are off. pdf.js 6 has no `eval` or `new Function` left to turn off. The file is passed as bytes, so nothing is fetched.
- **pdf.js runs in a process of its own, started for each file.** The worker runs the reader script with its own runtime (Bun in the image), sends the file on stdin and reads one JSON answer from stdout. A worker thread was tried first and dropped: its resource limits bound only the JavaScript heap, and a compressed stream inflates into memory outside it.
- **The limits, and why:**
  - **5 MB.** A bill or statement with a text layer is far smaller. A scan is larger but has no text to read. Uploads may still be 12 MB, and a larger PDF goes to a person.
  - **The first 4 pages.** A bill states its addressee and date at the start.
  - **8 seconds**, after which the process is killed, so a file built to make the reader spin cannot hold the job.
  - **1,536 MB of address space**, set with `ulimit -v` on Linux.
    - Bun and Node reserve most of it before they run anything. The rest is what a file can make the reader allocate, and an allocation past it fails inside the reader.
    - At 1,280 MB, Bun could not read a stream that inflates to 32 MB, too tight for a real statement.
    - At 1,536 MB, measured in the image: Bun reads a stream that inflates to 256 MB. A 2 MB file that inflates to 2 GB comes back `unreadable` within a second, and the worker's own memory does not move.
    - macOS does not enforce `ulimit -v`, so on a Mac only the time limit applies. The image runs Linux, and the test with that file runs on Linux only.
  - **One file at a time** in each worker process, so several hostile files sent together cannot add up.
  - **Nothing from the server's environment but `PATH`**, so no database address or key reaches a parser of untrusted files.
  - **An answer of at most 1 MB**, checked against the shape the reader writes.
- **pdf.js's own error messages never leave the reader**, because they can quote the file. The answer is the lines of each page, or one reason from a fixed list: `too_large`, `not_pdf`, `encrypted`, `unreadable`, `no_text` or `timeout`. A crash, a signal, a kill or an answer that does not parse counts as `unreadable`, never as an error that fails the job.
- **What the document states is judged by a pure function** (`judgeAddressProof` in `@openkyc/core`).
  - **Name:** the surname, and the first given name or its initial, on one line.
  - **Address:** compared only when the business sent `person.address`.
    - The postcode is matched as whole printed tokens, spaces ignored, so `4018` does not match `4,018.00`.
    - Every number in the first address line must be there, on a line with a word of the street that is not a generic word such as "Road".
    - All of it must be in one block on the same page: from two lines above a line that names the applicant to six below. A postcode elsewhere on a statement does not count.
    - With no postcode, the city is needed instead.
  - **Date:** the newest date up to the day the file was sent.
    - The age is measured to when the applicant sent it, not to when the case is investigated.
    - Due dates and next readings after that day are ignored.
    - A date such as 03/04/2026, which reads two ways, counts as the older reading.
    - Fewer than 40 letters in all means too little text to judge (`too_little_text`).
- **The check passes only when the name, the address and a recent date are all found, and the policy trusts a reading.**
  - A text PDF that states the right details is easy to forge. So a reading counts without a person only where a workspace turns on `autoApprove.trustAddressProof`. It is off in the schema, in both starter policies and in the policy a case gets when none is published, and a policy saved before it existed reads it as off.
  - Where it is off, a document that states everything goes to a person with `PROOF_OF_ADDRESS_NOT_ACCEPTED`. The detail still lists what the document states, so the reviewer only confirms that it looks genuine.
  - Where it is on, the detail says what the document states, and that this is not proof it is genuine.
  - The check cites the file either way.
  - Anything missing sends it to a person with its own code, trusted or not: `PROOF_OF_ADDRESS_NAME_NOT_FOUND`, `PROOF_OF_ADDRESS_ADDRESS_NOT_FOUND`, `PROOF_OF_ADDRESS_NO_DECLARED_ADDRESS`, `PROOF_OF_ADDRESS_TOO_OLD` or `PROOF_OF_ADDRESS_DATE_NOT_FOUND`.
  - A PDF that was not read keeps `PROOF_OF_ADDRESS_NOT_READ`, and the detail says why.
  - The setting follows `trustBuiltInLiveness` ([ADR 0031](0031-built-in-liveness-counts-by-default.md)) but starts off: a selfie check stops someone else stepping in, while nothing here stops a forged file.
- **The document's text goes nowhere.** It is not stored, logged, given to a model or put in the check. The check keeps whether the name was found, the address result, the newest date and its age.

## Consequences

- By default a person still confirms every proof of address. What the reading saves them is finding the name, the address and the date, and working out the document's age.
- A workspace that turns on `trustAddressProof` lets a PDF that states the right details pass without a person, and count towards automatic approval where the policy allows it. A forged PDF that states them passes too: the check reads what a document says, not where it came from. The policy editor says so beside the setting.
- Scanned PDFs (images only), PDFs over 5 MB and photos still go to a person. Reading scans would need text recognition, a separate decision.
- **Known limit: only English month names are read.** A date written with a month name in another language counts as no date, and a person checks it. Numeric dates are read in any language.
- Businesses need to send `person.address`. Without it the check goes to a person, saying whether the name and a recent date were found.
- **This is security-sensitive.** pdf.js is a new parser of files the applicant controls, given the tenant's decrypted file. The separate process, its limits, its empty environment and the fixed list of reasons bound what a hostile file can do. Changes to the reader, its options, its limits or the judge need a maintainer's review, and pdf.js updates follow the dependency cooldown.
- Each read starts a process and loads pdf.js: about 160 ms for a two-page statement, under Bun and under Node.
