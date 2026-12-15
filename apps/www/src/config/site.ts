// Names, links and navigation for the marketing site. Change the project's
// name or repository here and every page follows.

const REPO = 'https://github.com/chrisedington/openkyc';
const blob = (path: string) => `${REPO}/blob/main/${path}`;

export const site = {
  name: 'OpenKYC',
  tagline: 'Know your customer. Show your work.',
  description:
    'OpenKYC is the open-source agentic KYC and KYB platform: AI agents investigate customers and businesses, cite every source, and hand the decision to your team. Self-host it, bring your own providers and models.',
  status: 'Pre-alpha',
  license: 'Apache-2.0',
  repo: REPO,
  links: {
    github: REPO,
    issues: `${REPO}/issues`,
    newIssue: `${REPO}/issues/new/choose`,
    discussions: `${REPO}/discussions`,
    releases: `${REPO}/releases`,
    securityReport: `${REPO}/security/advisories/new`,
    contributing: blob('CONTRIBUTING.md'),
    license: blob('LICENSE'),
    vision: blob('VISION.md'),
    product: blob('PRODUCT.md'),
    agents: blob('AGENTS.md'),
    architecture: blob('docs/architecture.md'),
    caseLifecycle: blob('docs/case-lifecycle.md'),
    threatModel: blob('docs/threat-model.md'),
    dataHandling: blob('docs/data-handling.md'),
    decisions: `${REPO}/tree/main/docs/decisions`,
    docs: `${REPO}/tree/main/docs`,
    brandFolder: `${REPO}/tree/main/brand`,
  },
} as const;

export type NavLink = { label: string; href: string; description?: string; icon?: string };

export const productNav: NavLink[] = [
  {
    label: 'KYC',
    href: '/kyc',
    description: 'Verify people: documents, liveness, screening',
    icon: 'scan-face',
  },
  {
    label: 'KYB',
    href: '/kyb',
    description: 'Verify businesses: registries, owners, directors',
    icon: 'building',
  },
  {
    label: 'Agents',
    href: '/agents',
    description: 'How the agents investigate and what they may not do',
    icon: 'sparkles',
  },
  {
    label: 'Self-hosting',
    href: '/self-hosting',
    description: 'Run it on your infrastructure, keep your data',
    icon: 'server',
  },
];

export const mainNav: NavLink[] = [
  { label: 'Security', href: '/security' },
  { label: 'Open source', href: '/open-source' },
  { label: 'Roadmap', href: '/roadmap' },
  { label: 'Docs', href: site.links.docs },
];

export const footerNav: { title: string; links: NavLink[] }[] = [
  {
    title: 'Product',
    links: [
      { label: 'KYC', href: '/kyc' },
      { label: 'KYB', href: '/kyb' },
      { label: 'Agents', href: '/agents' },
      { label: 'Self-hosting', href: '/self-hosting' },
    ],
  },
  {
    title: 'Project',
    links: [
      { label: 'Open source', href: '/open-source' },
      { label: 'Roadmap', href: '/roadmap' },
      { label: 'Vision', href: site.links.vision },
      { label: 'Brand', href: '/brand' },
    ],
  },
  {
    title: 'Build',
    links: [
      { label: 'GitHub', href: site.links.github },
      { label: 'Architecture', href: site.links.architecture },
      { label: 'Contributing', href: site.links.contributing },
      { label: 'Discussions', href: site.links.discussions },
    ],
  },
  {
    title: 'Trust',
    links: [
      { label: 'Security', href: '/security' },
      { label: 'Threat model', href: site.links.threatModel },
      { label: 'Report a vulnerability', href: site.links.securityReport },
      { label: 'Privacy', href: '/privacy' },
      { label: 'Cloud terms', href: '/cloud/terms' },
      { label: 'Cloud privacy', href: '/cloud/privacy' },
    ],
  },
];

export const isExternal = (href: string) => /^https?:\/\//.test(href);
