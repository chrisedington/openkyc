// Fictional data for the product mocks. Every name, number and match here is invented.
// Never replace it with a real person or company (see AGENTS.md).
// Before changing a name or number, check it resolves to nothing: the company name and
// number against Companies House, and every person against OpenSanctions. The number
// 99481736 sits far above the range Companies House has issued. Last checked 2026-12-14.

export const sampleCase = {
  id: 'KYB-2041',
  company: 'Kestrelmoor Trading Ltd',
  number: '99481736',
  jurisdiction: 'England & Wales',
  policy: 'kyb-standard v7',
  customer: 'Acme Pay',
};

export type Check = {
  label: string;
  detail: string;
  tone: 'approved' | 'review' | 'declined';
  cite?: number[];
};

export const checks: Check[] = [
  { label: 'Registry match', detail: 'Active, incorporated 2 Mar 2015', tone: 'approved', cite: [1] },
  { label: 'Directors', detail: '3 of 3 identified', tone: 'approved', cite: [1, 3] },
  { label: 'Beneficial owners', detail: '2 people over 25%', tone: 'approved', cite: [3, 4] },
  { label: 'Sanctions and PEP', detail: '1 possible match', tone: 'review', cite: [5] },
  { label: 'Adverse media', detail: 'Nothing in 24 months', tone: 'approved', cite: [6] },
  { label: 'Documents', detail: 'Certificate matches registry', tone: 'approved', cite: [2] },
];

export const sources = [
  { n: 1, title: 'Company registry profile', meta: 'Fetched 10:41 · registry adapter' },
  { n: 2, title: 'certificate-of-incorporation.pdf', meta: 'Uploaded by applicant · page 1' },
  { n: 3, title: 'Register of significant control', meta: 'Fetched 10:41 · 2 entries' },
  { n: 4, title: 'Vossmeer Holdings B.V. extract', meta: 'Fetched 10:42 · NL registry adapter' },
  { n: 5, title: 'Screening result #8812', meta: '6 names · sanctions, PEP lists' },
  { n: 6, title: 'Media search', meta: '41 articles reviewed · 0 relevant' },
];

export type TraceStep = {
  time: string;
  kind: 'plan' | 'tool' | 'reason' | 'handoff';
  title: string;
  call?: string;
  result: string;
  ms?: string;
  tone?: 'approved' | 'review';
};

export const trace: TraceStep[] = [
  {
    time: '10:41:02',
    kind: 'plan',
    title: 'Plan',
    result: 'Verify Kestrelmoor Trading Ltd against policy kyb-standard v7: 6 checks.',
  },
  {
    time: '10:41:04',
    kind: 'tool',
    title: 'Registry lookup',
    call: 'registry.lookup({ jurisdiction: "GB", number: "99481736" })',
    result: 'Active · 3 officers · 2 persons with significant control',
    ms: '1.2s',
    tone: 'approved',
  },
  {
    time: '10:41:09',
    kind: 'tool',
    title: 'Read document',
    call: 'documents.extract("certificate-of-incorporation.pdf")',
    result: 'Name and number match the registry',
    ms: '3.4s',
    tone: 'approved',
  },
  {
    time: '10:41:31',
    kind: 'tool',
    title: 'Map ownership',
    call: 'ownership.resolve({ depth: 3 })',
    result: 'Vossmeer Holdings B.V. (30%) resolves to one person',
    ms: '8.1s',
    tone: 'approved',
  },
  {
    time: '10:42:10',
    kind: 'tool',
    title: 'Screen names',
    call: 'screening.search({ names: 6, lists: ["sanctions", "pep"] })',
    result: '1 possible match: D. Reyes',
    ms: '2.7s',
    tone: 'review',
  },
  {
    time: '10:43:58',
    kind: 'reason',
    title: 'Assess match',
    result:
      'Birth year 1979 against 1961, different nationality. Likely a false positive, but policy requires a person to confirm any sanctions hit.',
  },
  {
    time: '10:45:14',
    kind: 'handoff',
    title: 'Hand off',
    result: 'Recommendation drafted. Assigned to the KYB review queue.',
  },
];
