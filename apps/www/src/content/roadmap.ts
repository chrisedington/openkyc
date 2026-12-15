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
    status: 'done',
    summary: 'The decisions that everything else builds on, made in public.',
    items: [
      done('Vision, product definition and architecture'),
      done('Case lifecycle as an explicit state machine'),
      done('Threat model and data-handling rules'),
      done('Brand, website and contribution guide'),
      done(
        'Decisions: runtime stack, auth, Postgres job queue, tenant isolation, workflows and decision models',
      ),
    ],
  },
  {
    id: '1',
    title: 'Case engine',
    status: 'done',
    summary: 'The core every check plugs into, usable without any agent.',
    items: [
      done('Tenants, roles, passkeys, email OTP, Google OAuth, TOTP MFA and step-up sessions'),
      done('Cases, queues, second approvals and requests for information'),
      done('Policies as code, versioned workflows and conditional questionnaires'),
      done('Append-only hash-chained audit log, REST API, TypeScript SDK and signed webhooks'),
    ],
  },
  {
    id: '2',
    title: 'KYB agent',
    status: 'done',
    summary: 'The first agent: business verification, where manual work hurts most.',
    items: [
      done('Registry adapters: UK Companies House, GLEIF, France Annuaire and EU VIES'),
      done('Ownership resolution through holding companies'),
      done('Screening adapters for self-hosted sanctions lists, OpenSanctions and GDELT adverse media'),
      done('Case agent with calibrated decision models, replayable trace and a public eval suite'),
    ],
  },
  {
    id: '3',
    title: 'KYC',
    status: 'done',
    summary: 'Verifying people, with a calm applicant experience and pluggable providers.',
    items: [
      done('Hosted, embeddable applicant flow with mobile QR handoff'),
      done('Document reading with ICAO MRZ validation and proof of address'),
      done('Selfie / liveness step and device and IP intelligence report'),
      done('Visual Simple and Advanced workflow builder and dynamic questionnaire builder'),
    ],
  },
  {
    id: '4',
    title: 'Operate',
    status: 'now',
    summary: 'Running OpenKYC for years, not just for onboarding.',
    items: [
      done('One-command single-host Docker Compose self-hosting with Caddy TLS'),
      done('Scoped MCP server for your own agents'),
      done('Self-hosted and cloud deployment modes on the same open code'),
      'Scheduled ongoing sanctions re-screening and periodic case review automation',
      'Additional registry and eID adapters contributed by operators',
    ],
  },
];
