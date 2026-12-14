// Copy blocks shared across pages. Plain words, no claims the code cannot back yet.

export type Feature = { icon: string; title: string; body: string; href?: string };

export const features: Feature[] = [
  {
    icon: 'list-checks',
    title: 'Screening',
    body: 'Sanctions, PEP and adverse media checks for every person and company on a case, with each match explained.',
  },
  {
    icon: 'scroll-text',
    title: 'Policies as code',
    body: 'Versioned policies say what a case must prove and who may decide it. Review them like code.',
  },
  {
    icon: 'folder-open',
    title: 'Case management',
    body: 'Queues, assignment, second approvals and requests for information, in one case file.',
  },
  {
    icon: 'file-clock',
    title: 'Audit trail',
    body: 'An append-only record of every agent step and every human decision, ready to export for an audit.',
  },
  {
    icon: 'webhook',
    title: 'API and webhooks',
    body: 'Open cases from your own onboarding and receive signed webhooks when a case changes state.',
  },
  {
    icon: 'plug',
    title: 'MCP server',
    body: 'Let your own agents open cases and read decisions, with tokens scoped to what they may do.',
  },
];

export const principles: Feature[] = [
  {
    icon: 'user-check',
    title: 'People decide',
    body: 'Agents recommend. Declines and sanctions hits go to a person, and auto-approval only happens where your policy allows it.',
  },
  {
    icon: 'quote',
    title: 'Every claim cites a source',
    body: 'A recommendation that cannot point to its evidence is not shown as one. Reviewers check sources, not prose.',
  },
  {
    icon: 'file-lock',
    title: 'Documents are data',
    body: 'Text inside an upload or a web page cannot instruct an agent. Each step gets only the tools it needs.',
  },
  {
    icon: 'map-pin',
    title: 'Your infrastructure',
    body: 'Self-host in the region you choose, with your own keys. No hosted vendor is required to run the core.',
  },
  {
    icon: 'timer',
    title: 'Keep less, for less time',
    body: 'Collect what the policy requires and nothing more. Retention schedules delete images and data on time.',
  },
  {
    icon: 'layers',
    title: 'Tenants never mix',
    body: 'Every read and write is scoped to the signed-in tenant on the server, never to an ID the client sent.',
  },
];

export type Provider = { name: string; note: string };

// Real data sources an adapter can wrap. The notes are deliberately plain about cost and licence.
export const providers: Provider[] = [
  { name: 'GLEIF LEI', note: 'Open data' },
  { name: 'UK Companies House', note: 'Free API key' },
  { name: 'OpenSanctions', note: 'Licence for commercial use' },
  { name: 'Your ID and liveness vendor', note: 'Your contract' },
  { name: 'Your model', note: 'Hosted or local' },
];
