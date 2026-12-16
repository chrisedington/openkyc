import { describe, expect, it } from 'vitest';
import { FixtureMediaAdapter, type MediaSearchAdapter } from '@openkyc/adapters';
import { EvidenceLedger, runScreeningAndMediaSpecialist } from '../src/index.ts';
import { agentAdapters } from './agent-adapters.ts';

// A KYB case names a company and the people behind it. Media is searched for every one of them, and
// the check clears only when every search ran and found nothing relevant.
const NOW = new Date('2026-12-14T00:00:00Z');
const COMPANY = { name: 'Specimen Holdings', kind: 'company' as const, role: 'Applicant company' };
const OFFICER = { name: 'Anna Maria Eriksson', kind: 'person' as const, role: 'Director' };
const media = new FixtureMediaAdapter({
  'anna maria eriksson': [
    {
      title: 'Anna Maria Eriksson indicted in money laundering case',
      url: 'https://news.example.com/specimen',
      domain: 'news.example.com',
      snippet: 'Prosecutors say Anna Maria Eriksson ran a fraud scheme.',
    },
  ],
});

describe('adverse media in a KYB case', () => {
  it('searches the company and each officer before clearing the case', async () => {
    const searched: string[] = [];
    const trackedMedia: MediaSearchAdapter = {
      descriptor: media.descriptor,
      search: async (query) => {
        searched.push(query.name);
        return media.search(query);
      },
    };
    const { checks } = await runScreeningAndMediaSpecialist(
      [COMPANY, OFFICER],
      agentAdapters({ media: trackedMedia }),
      new EvidenceLedger(NOW),
      true,
    );
    expect(searched).toEqual([COMPANY.name, OFFICER.name]);
    const mediaChecks = checks.filter((check) => check.kind === 'adverse_media');
    expect(mediaChecks).toHaveLength(1);
    expect(mediaChecks[0]?.status).toBe('review');
    expect(mediaChecks[0]?.reasonCodes).toContain('ADVERSE_MEDIA_FOUND');
  });

  it('keeps the check in review when one search fails', async () => {
    const { checks } = await runScreeningAndMediaSpecialist(
      [COMPANY, OFFICER],
      agentAdapters({
        media: {
          descriptor: media.descriptor,
          search: async ({ name }) => {
            if (name === OFFICER.name) throw new Error('fixture media outage');
            return [];
          },
        },
      }),
      new EvidenceLedger(NOW),
      true,
    );
    const mediaCheck = checks.find((check) => check.kind === 'adverse_media');
    expect(mediaCheck?.status).toBe('review');
    expect(mediaCheck?.reasonCodes).toContain('PROVIDER_UNREACHABLE');
  });
});
