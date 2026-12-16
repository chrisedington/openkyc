# Data handling

Two sets of rules: how **contributors** treat data while building OpenKYC, and how **OpenKYC** will treat the data it processes for operators.

## For contributors

- **No real personal data, anywhere.** Not in code, fixtures, tests, issues, discussions, screenshots, recordings, eval sets or commit messages. That includes your own documents.
- **Use specimens.** The ICAO Doc 9303 specimen passport (Utopia, `UTO`, Eriksson Anna Maria) and invented people and companies. Generate documents synthetically. When a test needs a real-looking company registry response, record a public, non-personal sample or write one by hand.
- **Redact before you share.** A bug report about a real case describes its shape, not its contents.
- **If you find real data in the repository**, do not copy it anywhere. Report it privately as described in [`SECURITY.md`](../SECURITY.md) so a maintainer can remove it from history.

## For the product

### Collection

Collect what the tenant's policy requires and nothing more. Each field and document type on a case is there because a policy check asked for it.

### Storage

- Postgres for structured data; S3-compatible storage for files.
- Envelope encryption for documents, images and sensitive fields, with keys per tenant and a master key the operator controls.
- Data stays in the region of the database and bucket the operator configures. The software sends nothing to a project-run service.

### Use in models

- A model sees only the fields its step needs. Images go only to steps that read them.
- Operators choose the model provider and are responsible for its data terms. Local models are supported for operators who need data to stay in-house.
- The text model writes the reviewer summary from the checks' results. A model set to judge (Jev, or a text model a provider lists to judge) receives what each judgment needs: names, birth years and nationalities for screening hits; the name read from a document and the declared name, which fields failed or differ from the application by name, and whether a document number was read (never a document number, birth date or other value from it, which are compared without a model); company names, declared activity and website text; news titles and snippets. When several models judge, each one receives all of it ([ADR 0028](decisions/0028-decision-models-answer-together.md)).
- Traces store references to evidence, not copies of images.
- The text of a PDF proof of address is read in the worker, compared with the applicant's name and address, and dropped. It is not stored, logged or given to a model; the check keeps whether each was found, the newest date and its age ([ADR 0040](decisions/0040-proof-of-address-pdfs-read-in-the-worker.md)).
- To offer models to choose from, the server reads OpenRouter's and Vercel AI Gateway's public model lists, and the instance's Ollama's, when a provider's model fields show to an admin. Those requests carry no key and no case or workspace data, and the server keeps each answer for up to an hour. `MODEL_LISTS=off` stops it reading the hosted lists.

### Retention and deletion

- Each policy sets two periods, and each case keeps those of the policy version it was opened under:
  - photos and files the applicant sends (documents, selfies, proof of address, company papers) are deleted `retention.documentImagesDays` after they are sent (90 by default);
  - everything else a case holds about the person or business is removed `retention.extractedDataDays` after the case closes (1,825 by default, about five years): what was read from documents, check findings, questionnaire answers, device reports, ownership details, the recommendation and the agent trace. The person or business record goes too once none of their cases is open or still holds their data.
- Photos and files go on their date even while their case is open; everything else stays until the case closes and its period passes. After removal, the case keeps the record of what was decided: its state and outcome, each check's kind, status and reason codes, decisions, notes and the audit log, which is append-only and holds IDs rather than names. See [ADR 0027](decisions/0027-closed-cases-lose-personal-data-after-their-period.md).
- The worker removes what is due every hour, as a durable job that writes an audit entry. **Data retention** in the console shows each policy's periods and what is held now; an admin can erase a person sooner from **People** or **Businesses**.
- Subject access requests are answered with the case export. An admin erases a person from **People** in the console once their cases are closed: files, profile, findings and reports go, and the outcome, reason codes, decisions and audit log stay ([ADR 0016](decisions/0016-erasure-keeps-the-decision.md)).

### Logging

Logs and error reports carry case and tenant IDs, never names, document numbers, addresses or file contents. A check in CI will flag logging calls that pass case objects whole.

### Exports

Cases, evidence and the audit log export in open formats (JSON and the original files), for auditors or for leaving.
