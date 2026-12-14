// The public roadmap. Keep it in step with ROADMAP.md at the repository root.

export type PhaseStatus = 'done' | 'now' | 'next' | 'later';
export type Phase = {
  id: string;
  title: string;
  status: PhaseStatus;
  summary: string;
  items: RoadmapItem[];
};

/** A roadmap line. Wrap it with done() once it has shipped in a phase still in progress. */
export type RoadmapItem = string | { text: string; done: true };
const done = (text: string): RoadmapItem => ({ text, done: true });

export const phases: Phase[] = [
  {
    id: '0',
    title: 'Foundations',
    status: 'now',
    summary: 'The decisions that everything else builds on, made in public.',
    items: [
      done('Vision, product definition and architecture'),
      done('Case lifecycle as an explicit state machine'),
      done('Threat model and data-handling rules'),
      done('Brand, website and contribution guide'),
      'Decisions: auth library, job queue, row-level security timing',
    ],
  },
  {
    id: '1',
    title: 'Case engine',
    status: 'next',
    summary: 'The core every check plugs into, usable without any agent.',
    items: [
      'Tenants, roles and sign-in',
      'Cases, queues, second approvals and requests for information',
      'Policies as code, versioned and reviewed',
      'Append-only audit log, API and signed webhooks',
    ],
  },
  {
    id: '2',
    title: 'KYB agent',
    status: 'later',
    summary: 'The first agent: business verification, where manual work hurts most.',
    items: [
      'Registry adapters, starting with UK Companies House and GLEIF',
      'Ownership resolution through holding companies',
      'Screening adapter for self-hosted sanctions and PEP data',
      'Case agent with a replayable trace, and a public eval suite',
    ],
  },
  {
    id: '3',
    title: 'KYC',
    status: 'later',
    summary: 'Verifying people, with the vendor you already trust.',
    items: [
      'Hosted, embeddable applicant flow',
      'Adapters for document and liveness vendors',
      'Document reading with MRZ validation',
      'Proof of address',
    ],
  },
  {
    id: '4',
    title: 'Operate',
    status: 'later',
    summary: 'Running OpenKYC for years, not just for onboarding.',
    items: [
      'Ongoing monitoring and periodic review',
      'One-command self-hosting with backups',
      'MCP server for your own agents',
      'Optional managed cloud, on the same open code',
    ],
  },
];
