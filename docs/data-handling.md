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
- Traces store references to evidence, not copies of images.

### Retention and deletion

- Each policy sets retention for images, extracted data and the case record. Defaults are conservative and must be set before a policy goes live.
- Deletion runs on schedule as a durable job and writes an audit entry, keeping the decision and its reasons where the policy and law require.
- Subject access requests are answered with the case export. An admin erases a person from **People** in the console once their cases are closed: files, profile, findings and reports go, and the outcome, reason codes, decisions and audit log stay ([ADR 0016](decisions/0016-erasure-keeps-the-decision.md)).

### Logging

Logs and error reports carry case and tenant IDs, never names, document numbers, addresses or file contents. A check in CI will flag logging calls that pass case objects whole.

### Exports

Cases, evidence and the audit log export in open formats (JSON and the original files), for auditors or for leaving.
