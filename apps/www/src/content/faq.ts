import type { FaqItem } from './types';

export const homeFaq: FaqItem[] = [
  {
    q: 'Can I use OpenKYC today?',
    a: 'Not yet. OpenKYC is pre-alpha: the vision, architecture, case lifecycle and contribution framework are public, and the build starts with the case engine. Star or watch the repository to follow along, and see the <a class="text-brand underline underline-offset-4" href="/roadmap">roadmap</a> for what comes first.',
  },
  {
    q: 'Does OpenKYC make my business compliant?',
    a: 'No software can. Your compliance programme, your risk assessment and the people accountable for them decide that. OpenKYC aims to make the work faster and every decision easier to evidence.',
  },
  {
    q: 'Will agents approve or decline customers on their own?',
    a: 'Agents recommend; people decide. By default every case ends with a person. Your policy can allow auto-approval for low-risk cases with no hits, but declines and sanctions hits always go to a reviewer, and every agent step is recorded on the case.',
  },
  {
    q: 'Which AI models can I use?',
    a: 'Any provider behind the model interface: a hosted API or a model you run yourself. Quality depends on the model, so the project will publish an eval suite you can run against your choice before you rely on it.',
  },
  {
    q: 'Where does the verification data come from?',
    a: 'From adapters you configure: company registries, sanctions and PEP data, and the document and liveness vendors you already use. Some sources are open, some need a licence or a contract. OpenKYC does not resell data or mark up checks.',
  },
  {
    q: 'How is customer data protected?',
    a: 'You choose where it lives. The design calls for encryption at rest with keys you control, strict tenant isolation, retention schedules that delete documents on time, and no personal data in logs. The <a class="text-brand underline underline-offset-4" href="/security">security page</a> covers the threat model.',
  },
  {
    q: 'Will there be a hosted version?',
    a: 'A managed cloud is planned for teams that would rather not run it, built from the same open code. Self-hosting stays free under the Apache License 2.0.',
  },
];
