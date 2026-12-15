// The brand page's data. Hex values mirror src/styles/tokens.css.

export type Swatch = { name: string; hex: string; token: string; use: string; dark?: boolean };

export const coreColors: Swatch[] = [
  {
    name: 'Ink',
    hex: '#0B1517',
    token: '--ink-950',
    use: 'Text, primary buttons, the ring of the mark',
    dark: true,
  },
  { name: 'Verdigris', hex: '#0E7A6D', token: '--verdigris-600', use: 'The check, links, focus', dark: true },
  {
    name: 'Verdigris bright',
    hex: '#4FD8C1',
    token: '--verdigris-300',
    use: 'The check on dark backgrounds',
  },
  { name: 'Slate ink', hex: '#5C6E72', token: '--ink-500', use: 'Body copy and secondary text', dark: true },
  { name: 'Wash', hex: '#F5F8F8', token: '--ink-50', use: 'Section bands and quiet fills' },
];

export const paperColors: Swatch[] = [
  { name: 'Sand', hex: '#F3ECE0', token: '--sand', use: 'Document panels' },
  { name: 'Mist', hex: '#E4EEF0', token: '--mist', use: 'Product panels' },
  { name: 'Lilac', hex: '#E9E5F6', token: '--lilac', use: 'Agent panels' },
];

export const statusColors: Swatch[] = [
  { name: 'Approved', hex: '#14783A', token: '--approved', use: 'Passed checks, approved cases', dark: true },
  { name: 'Review', hex: '#A84D08', token: '--review', use: 'Needs a person, possible matches', dark: true },
  { name: 'Declined', hex: '#B91C1C', token: '--declined', use: 'Failed checks, declined cases', dark: true },
  {
    name: 'Agent',
    hex: '#5B47D6',
    token: '--agent',
    use: 'Anything an agent did, as opposed to a person',
    dark: true,
  },
];

export const voice = [
  {
    title: 'Plain over clever',
    body: 'Say what the system does: “agents read documents and query registries”. If a sentence needs a second read, rewrite it.',
  },
  {
    title: 'Specific over impressive',
    body: 'Name the check, the source and the limit. A number needs a source; an adjective needs a reason to exist.',
  },
  {
    title: 'Calm, not alarming',
    body: 'Compliance is serious enough without fear. Never sell with fines, breaches or scandals.',
  },
  {
    title: 'Honest about limits',
    body: 'Say what is planned and what has shipped. Never claim compliance, certifications or customers that are not real.',
  },
  {
    title: 'Agents recommend, people decide',
    body: 'Keep the verbs straight. Agents investigate, cite and recommend. People approve, decline and are accountable.',
  },
];

export const doDont: { do: string; dont: string }[] = [
  { do: 'Agents recommend. People decide.', dont: 'Fully automated compliance.' },
  { do: 'Pre-alpha. The case engine ships first.', dont: 'Trusted by leading fintechs.' },
  { do: 'Screens every name against sanctions and PEP lists.', dont: 'Bulletproof AML protection.' },
  {
    do: 'Your compliance programme decides whether you meet your obligations.',
    dont: 'Guaranteed compliant.',
  },
];

export const avoidWords = [
  'AI-powered',
  'seamless',
  'revolutionary',
  'bank-grade',
  'military-grade',
  'guarantee',
  'effortless',
  'cutting-edge',
];

export const downloads = [
  { label: 'Logo, light backgrounds', file: '/brand/logo-light.svg' },
  { label: 'Logo, dark backgrounds', file: '/brand/logo-dark.svg' },
  { label: 'Logo, one colour ink', file: '/brand/logo-mono-ink.svg' },
  { label: 'Logo, one colour white', file: '/brand/logo-mono-white.svg' },
  { label: 'Mark', file: '/brand/mark.svg' },
  { label: 'Mark, dark backgrounds', file: '/brand/mark-dark.svg' },
  { label: 'App icon', file: '/brand/app-icon.svg' },
];
