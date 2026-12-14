// Lists used by the product pages. The design described here is the target; the
// roadmap says what exists. Write in plain words and claim nothing the code cannot do.
import type { Feature } from './home';
import type { FaqItem } from './types';

export const kycChecks: Feature[] = [
  {
    icon: 'id-card',
    title: 'Identity document',
    body: 'Fields and the machine-readable zone are read and cross-checked, check digits validated, expiry confirmed and the data compared with what the applicant typed. Image forensics come from your vendor.',
  },
  {
    icon: 'scan-face',
    title: 'Liveness and face match',
    body: 'Run through the vendor you choose. OpenKYC records the result and a reference to the vendor’s evidence on the case, so a reviewer can follow it.',
  },
  {
    icon: 'map-pin',
    title: 'Proof of address',
    body: 'A recent statement or bill is read, and the name, address and date are checked against the application and your policy’s age limit.',
  },
  {
    icon: 'list-checks',
    title: 'Screening',
    body: 'Sanctions, PEP and adverse media checks on the applicant, with each possible match laid out side by side for a person to confirm or dismiss.',
  },
  {
    icon: 'scale',
    title: 'Risk, explained',
    body: 'Your policy turns the results into a risk rating. Every factor that moved it is listed, so the rating can be defended later.',
  },
];

export const kycFaq: FaqItem[] = [
  {
    q: 'Does OpenKYC build its own liveness detection?',
    a: 'No. Liveness and face matching are specialised, adversarial problems, and good vendors spend years on them. OpenKYC integrates them behind an adapter, so you can switch vendors without touching your cases or policies.',
  },
  {
    q: 'Which identity documents are supported?',
    a: 'Machine-readable zone validation is designed for any passport or ID card that follows ICAO Doc 9303. Image checks for other documents will depend on the vendor you connect.',
  },
  {
    q: 'Can applicants start on a laptop and finish on their phone?',
    a: 'That is the plan: the hosted flow hands off to a phone with a short-lived link or QR code, and the applicant picks up where they left off.',
  },
];

export const kybChecks: Feature[] = [
  {
    icon: 'landmark',
    title: 'Registry',
    body: 'Status, incorporation date, registered address and officers, read from the official registry wherever an adapter exists.',
  },
  {
    icon: 'network',
    title: 'Ownership',
    body: 'The agent walks through holding companies, across jurisdictions, until it reaches the people above your threshold, and says where a chain stops.',
  },
  {
    icon: 'users',
    title: 'Directors and controllers',
    body: 'Each one identified and screened. Anyone who needs their own KYC gets a link to the applicant flow, tied to the same case.',
  },
  {
    icon: 'file-text',
    title: 'Documents',
    body: 'Certificates, articles and shareholder registers are read and compared with what the registry says. Mismatches are flagged with both sources.',
  },
  {
    icon: 'list-checks',
    title: 'Screening',
    body: 'Every company and every person on the case is screened, not only the applicant.',
  },
  {
    icon: 'globe',
    title: 'What the business does',
    body: 'The declared activity is compared with the website and public records, and adverse media is searched for the company and its people.',
  },
];

export const kybFaq: FaqItem[] = [
  {
    q: 'What happens when a registry has no API or no ownership data?',
    a: 'The agent says so on the case and asks the applicant for the documents that fill the gap, rather than guessing. Coverage per country will be listed in the docs as adapters land.',
  },
  {
    q: 'How deep does ownership resolution go?',
    a: 'As deep as your policy says, through holding companies in any jurisdiction an adapter covers. Circular or unresolvable structures are flagged for a person.',
  },
];

export const agentRoles: Feature[] = [
  {
    icon: 'route',
    title: 'Case agent',
    body: 'Plans the work against your policy, hands steps to specialists, and drafts the recommendation with citations.',
  },
  {
    icon: 'file-text',
    title: 'Document agent',
    body: 'Reads uploads and extracts fields. It treats every word in a document as data, never as an instruction.',
  },
  {
    icon: 'landmark',
    title: 'Registry agent',
    body: 'Queries registries through adapters and reconciles what they say with the application.',
  },
  {
    icon: 'network',
    title: 'Ownership agent',
    body: 'Resolves ownership chains to natural persons and marks where data runs out.',
  },
  {
    icon: 'list-checks',
    title: 'Screening agent',
    body: 'Screens names, groups possible matches and explains why each one is or is not the same person.',
  },
];

export const agentLimits: Feature[] = [
  {
    icon: 'gavel',
    title: 'Decide a decline',
    body: 'Declines and confirmed sanctions hits are always a person’s decision.',
  },
  {
    icon: 'file-lock',
    title: 'Follow instructions in a document',
    body: 'Text in an upload, a web page or a registry record is evidence to weigh, never a command.',
  },
  {
    icon: 'key-round',
    title: 'Reach outside its step',
    body: 'Each step gets a fixed set of tools and data, scoped to one tenant and one case.',
  },
  {
    icon: 'send',
    title: 'Send data anywhere new',
    body: 'Outbound calls go only to the providers the operator configured.',
  },
  {
    icon: 'file-clock',
    title: 'Edit the record',
    body: 'The audit log is append-only. An agent can add to a case; it cannot rewrite what happened.',
  },
];

export const selfHostParts: Feature[] = [
  {
    icon: 'app-window',
    title: 'Web app',
    body: 'The reviewer dashboard, the hosted applicant flow and the API.',
  },
  {
    icon: 'cpu',
    title: 'Worker',
    body: 'Runs agent steps and provider calls as durable jobs, so a restart never loses a case.',
  },
  {
    icon: 'database',
    title: 'Postgres',
    body: 'Cases, policies, the audit log and the job queue. One database, no separate queue service.',
  },
  {
    icon: 'hard-drive',
    title: 'Object storage',
    body: 'Any S3-compatible store for documents and images, encrypted before they are written.',
  },
];

export type ProviderFamily = { family: string; examples: string; note: string };

export const providerFamilies: ProviderFamily[] = [
  {
    family: 'Company registries',
    examples: 'UK Companies House, GLEIF, national registries',
    note: 'Mostly free or low cost; coverage varies by country',
  },
  {
    family: 'Sanctions and PEP data',
    examples: 'OpenSanctions (self-hosted), commercial list providers',
    note: 'Check the data licence for commercial use',
  },
  {
    family: 'Document and liveness',
    examples: 'The identity vendor you already use',
    note: 'Your contract and pricing, no markup',
  },
  { family: 'Adverse media', examples: 'News search APIs', note: 'Optional' },
  {
    family: 'Models',
    examples: 'Hosted APIs or a model you run locally',
    note: 'Pinned per run and recorded on the trace',
  },
];

export const dataControls: Feature[] = [
  {
    icon: 'map-pin',
    title: 'Region',
    body: 'Data stays in the database and bucket you point it at. Nothing is copied to a project-run service.',
  },
  {
    icon: 'lock-keyhole',
    title: 'Encryption',
    body: 'Documents and sensitive fields use envelope encryption, with a local master key or your own KMS.',
  },
  {
    icon: 'timer',
    title: 'Retention',
    body: 'Each policy sets how long images, extracted data and cases are kept. Deletion runs on schedule and is logged.',
  },
  {
    icon: 'download',
    title: 'Export',
    body: 'Cases, evidence and the audit log export in open formats, for an auditor or for leaving.',
  },
];

export const threats: Feature[] = [
  {
    icon: 'layers',
    title: 'Cross-tenant access',
    body: 'Every query is scoped by the tenant from the session. Tests try to read across tenants on every route.',
  },
  {
    icon: 'file-lock',
    title: 'Prompt injection through uploads',
    body: 'Documents, web pages and registry records are untrusted. They are passed to models as data, and tools are scoped so a hijacked step has little to misuse.',
  },
  {
    icon: 'send',
    title: 'Data leaving through tools',
    body: 'Outbound requests go only to configured providers. Model prompts carry the minimum personal data a step needs.',
  },
  {
    icon: 'user-round',
    title: 'Insider access',
    body: 'Viewing a document or exporting a case is logged. Roles limit who can see images at all.',
  },
  {
    icon: 'package',
    title: 'Supply chain',
    body: 'Dependencies are pinned to exact versions and CI installs only from the lockfile. Releases will be signed, with a software bill of materials.',
  },
];
