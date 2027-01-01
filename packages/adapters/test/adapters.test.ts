import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  BuiltinDeviceIpAdapter,
  DeterministicDecisionAdapter,
  EuViesVatAdapter,
  FranceEntreprisesAdapter,
  GdeltMediaAdapter,
  GleifAdapter,
  LocalEncryptedStorageAdapter,
  LocalSanctionsAdapter,
  LogMailAdapter,
  OpenSanctionsAdapter,
  parseOfficialSanctionsCsv,
  safeFetch,
  ScreeningRefusedError,
  UkCompaniesHouseAdapter,
} from '../src/index.ts';

function mockFetch(
  responses: Record<string, { status?: number; body: string; headers?: Record<string, string> }>,
): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const match = Object.entries(responses).find(([prefix]) => url.startsWith(prefix))?.[1];
    if (!match) return new Response('Not found', { status: 404 });
    return new Response(match.body, {
      status: match.status ?? 200,
      headers: match.headers ?? { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
}

describe('safeFetch SSRF protection', () => {
  it('blocks private IPs, metadata hosts, and redirects into internal networks', async () => {
    await expect(safeFetch('http://169.254.169.254/latest/meta-data')).rejects.toThrow();
    await expect(safeFetch('http://127.0.0.1:5432/')).rejects.toThrow();

    const redirectAttack = mockFetch({
      'https://public.example.com/start': {
        status: 302,
        body: '',
        headers: { location: 'http://169.254.169.254/latest/meta-data' },
      },
    });
    await expect(
      safeFetch('https://public.example.com/start', { fetchImpl: redirectAttack }),
    ).rejects.toThrow(/Blocked/);
  });
});

describe('Free government registry adapters (offline fixtures)', () => {
  it('parses UK Companies House profile, officers, and PSC beneficial owners', async () => {
    const fetcher = mockFetch({
      'https://api.company-information.service.gov.uk/company/99481736/officers': {
        body: JSON.stringify({
          items: [
            {
              name: 'OKAFOR, Amara',
              officer_role: 'director',
              nationality: 'British',
              date_of_birth: { year: 1982 },
            },
          ],
        }),
      },
      'https://api.company-information.service.gov.uk/company/99481736/persons-with-significant-control': {
        body: JSON.stringify({
          items: [
            {
              name: 'Amara Okafor',
              kind: 'individual-person-with-significant-control',
              natures_of_control: ['ownership-of-shares-50-to-75-percent'],
            },
          ],
        }),
      },
      'https://api.company-information.service.gov.uk/company/99481736': {
        body: JSON.stringify({
          company_number: '99481736',
          company_name: 'KESTRELMOOR TRADING LTD',
          company_status: 'active',
          date_of_creation: '2015-03-02',
          registered_office_address: {
            address_line_1: '14 Coppergate Lane',
            locality: 'Manchester',
            country: 'GB',
          },
        }),
      },
    });

    const adapter = new UkCompaniesHouseAdapter({ apiKey: 'test-key', fetchImpl: fetcher });
    const rec = await adapter.lookupCompany({ jurisdiction: 'GB', registrationNumber: '99481736' });
    expect(rec?.legalName).toBe('KESTRELMOOR TRADING LTD');
    expect(rec?.status).toBe('active');
    expect(rec?.officers).toHaveLength(1);
    expect(rec?.owners[0]?.ownershipPercent).toBe(51);
  });

  it('parses GLEIF LEI, France Annuaire, and EU VIES VAT fixtures', async () => {
    const fetcher = mockFetch({
      'https://api.gleif.org/api/v1/lei-records/549300EXAMPLELEI0001': {
        body: JSON.stringify({
          data: {
            id: '549300EXAMPLELEI0001',
            attributes: {
              entity: {
                legalName: { name: 'Vossmeer Holdings B.V.' },
                jurisdiction: 'NL',
                status: 'ACTIVE',
                registeredAs: 'KVK-80412910',
                legalAddress: { addressLines: ['Keizersgracht 401'], city: 'Amsterdam', country: 'NL' },
              },
            },
          },
        }),
      },
      'https://recherche-entreprises.api.gouv.fr/search': {
        body: JSON.stringify({
          results: [
            {
              siren: '900123456',
              nom_complet: 'SOLAIRE LOGISTIQUE SAS',
              etat_administratif: 'A',
              date_creation: '2020-05-01',
              siege: { adresse: '10 Rue Exemple, 75001 Paris' },
              dirigeants: [{ prenoms: 'Claire', nom: 'Dupont', qualite: 'Président' }],
            },
          ],
        }),
      },
      'https://ec.europa.eu/taxation_customs/vies/rest-api/ms/NL/vat/804129100B01': {
        body: JSON.stringify({ isValid: true, name: 'VOSSMEER HOLDINGS BV', address: 'AMSTERDAM' }),
      },
    });

    const gleif = await new GleifAdapter({ fetchImpl: fetcher }).lookupCompany({
      jurisdiction: 'NL',
      lei: '549300EXAMPLELEI0001',
    });
    expect(gleif?.legalName).toBe('Vossmeer Holdings B.V.');

    const fr = await new FranceEntreprisesAdapter({ fetchImpl: fetcher }).lookupCompany({
      jurisdiction: 'FR',
      registrationNumber: '900123456',
    });
    expect(fr?.status).toBe('active');
    expect(fr?.officers[0]?.name).toBe('Claire Dupont');

    const vat = await new EuViesVatAdapter({ fetchImpl: fetcher }).lookupCompany({
      jurisdiction: 'NL',
      vatNumber: 'NL804129100B01',
    });
    expect(vat?.vatValid).toBe(true);
  });

  it('does not copy an applicant name when a valid VAT record withholds its name', async () => {
    const fetcher = mockFetch({
      'https://ec.europa.eu/taxation_customs/vies/rest-api/ms/NL/vat/804129100B01': {
        body: JSON.stringify({ isValid: true, name: '---' }),
      },
    });
    const record = await new EuViesVatAdapter({ fetchImpl: fetcher }).lookupCompany({
      jurisdiction: 'NL',
      vatNumber: 'NL804129100B01',
      legalName: 'Unrelated Specimen Ventures Ltd',
    });
    expect(record?.legalName).toBe('');
  });
});

describe('Screening, GDELT media, decision model, storage, and mail adapters', () => {
  it('parses official sanctions CSV and matches via LocalSanctionsAdapter and OpenSanctionsAdapter', async () => {
    const csv = `id,name,type,program,nationality,birth_year\n101,"Daniel Reyes Mora",individual,OFAC-SDN,VE,1961\n`;
    const { entries } = parseOfficialSanctionsCsv(csv, 'OFAC_SDN');
    expect(entries).toHaveLength(1);

    const local = new LocalSanctionsAdapter(async () => entries);
    const hits = await local.screen({
      name: 'Daniel Reyes',
      entityType: 'person',
      birthYear: 1979,
      nationality: 'ES',
    });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.matchedName).toBe('Daniel Reyes Mora');

    const osFetch = mockFetch({
      'https://api.opensanctions.org/match/default': {
        body: JSON.stringify({
          responses: {
            q1: {
              status: 200,
              results: [
                {
                  id: 'os-1',
                  caption: 'Daniel Reyes Mora',
                  score: 0.91,
                  datasets: ['us_ofac_sdn'],
                  properties: { birthDate: ['1961-04-01'], nationality: ['ve'], topics: ['sanction'] },
                },
              ],
            },
          },
        }),
      },
    });
    const osHits = await new OpenSanctionsAdapter({ fetchImpl: osFetch }).screen({
      name: 'Daniel Reyes',
      entityType: 'person',
    });
    expect(osHits).toHaveLength(1);
    expect(osHits[0]?.category).toBe('sanctions');
    expect(osHits[0]?.matchedNationality).toBe('VE');

    // OpenSanctions reads two-letter codes, so a passport's three-letter nationality is converted.
    const sent: string[] = [];
    const capture = (async (_input: string | URL | Request, init?: RequestInit) => {
      sent.push(typeof init?.body === 'string' ? init.body : '');
      const results = [
        { id: 'os-co', caption: 'Invented Company', score: 0.93, properties: { jurisdiction: ['za'] } },
      ];
      return new Response(JSON.stringify({ responses: { q1: { status: 200, results } } }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
    await new OpenSanctionsAdapter({ fetchImpl: capture }).screen({
      name: 'Invented Person',
      entityType: 'person',
      nationality: 'IRN',
    });
    expect(JSON.parse(sent[0] ?? '{}').queries.q1.properties.nationality).toEqual(['ir']);
    const companyHits = await new OpenSanctionsAdapter({ fetchImpl: capture }).screen({
      name: 'Invented Company',
      entityType: 'company',
      nationality: 'ZAF',
    });
    expect(JSON.parse(sent[1] ?? '{}').queries.q1).toEqual({
      schema: 'Company',
      properties: { name: ['Invented Company'], jurisdiction: ['za'] },
    });
    expect(companyHits[0]?.matchedNationality).toBe('ZA');

    // An outage must not look like a clear result.
    const down = mockFetch({ 'https://api.opensanctions.org/match': { status: 503, body: 'unavailable' } });
    await expect(
      new OpenSanctionsAdapter({ fetchImpl: down }).screen({ name: 'Daniel Reyes', entityType: 'person' }),
    ).rejects.toThrow(/503/);
  });

  it('rejects malformed company jurisdictions while allowing a missing country', async () => {
    const query = { name: 'Invented Company', entityType: 'company' as const };
    const lookup = (jurisdiction: unknown) => {
      const results = [{ id: 'co', caption: query.name, score: 0.9, properties: { jurisdiction } }];
      const fetchImpl = mockFetch({
        'https://api.opensanctions.org/match/default': {
          body: JSON.stringify({ responses: { q1: { status: 200, results } } }),
        },
      });
      return new OpenSanctionsAdapter({ fetchImpl }).screen(query);
    };
    for (const invalid of ['za', [123], ['za', null]]) {
      await expect(lookup(invalid)).rejects.toThrow(/incomplete matching response/);
    }
    for (const missing of [undefined, []]) {
      expect((await lookup(missing))[0]?.matchedNationality).toBeUndefined();
    }
  });

  it.each([
    [402, '', true],
    [403, '{"detail":"Insufficient API credits"}', true],
    [403, '{"code":"insufficient_balance"}', true],
    [403, 'Your credit balance is depleted', true],
    [429, 'Your account has run out of credits.', true],
    [200, '{"responses":{"q1":{"status":402,"results":[]}}}', true],
    [429, 'Rate limit exceeded', false],
    [401, 'Invalid API key', false],
    [403, 'Access denied', false],
    [403, 'A credit card is required', false],
  ] as const)(
    'recognizes a refused lookup without exposing its response (%i, %s)',
    async (status, body, exhausted) => {
      const fetchImpl = mockFetch({
        'https://api.opensanctions.org/match': {
          status,
          body: status === 200 ? body : body + ' private detail',
        },
      });
      const lookup = new OpenSanctionsAdapter({ fetchImpl }).screen({
        name: 'Invented Person',
        entityType: 'person',
      });
      await expect(lookup).rejects.toBeInstanceOf(ScreeningRefusedError);
      await expect(lookup).rejects.toMatchObject({ creditsExhausted: exhausted });
      await expect(lookup).rejects.not.toThrow(/private detail/);
    },
  );

  it('keeps a self-hosted service independent of hosted credits', async () => {
    const baseUrl = 'https://yente.example.com';
    const fetchImpl = mockFetch({ [baseUrl]: { status: 403, body: 'Out of credits' } });
    await expect(
      new OpenSanctionsAdapter({ baseUrl, fetchImpl }).screen({
        name: 'Invented Person',
        entityType: 'person',
      }),
    ).rejects.toMatchObject({ creditsExhausted: false });
  });

  it('does not forward a screening request and credentials to a billing redirect', async () => {
    const fetchImpl = vi.fn(
      mockFetch({
        'https://api.opensanctions.org/match': {
          status: 302,
          body: '',
          headers: { location: 'https://billing.example.com' },
        },
      }),
    );
    await expect(
      new OpenSanctionsAdapter({ apiKey: 'dummy', fetchImpl }).screen({
        name: 'Invented Person',
        entityType: 'person',
      }),
    ).rejects.toThrow(/302/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('does not clear a name when a matching response is incomplete or its query failed', async () => {
    const query = { name: 'Invented Person', entityType: 'person' as const };
    for (const body of [
      {},
      { responses: { q1: {} } },
      { responses: { q1: { status: 503, results: [] } } },
      { responses: { q1: { status: 200, results: [{ id: 'os-1', caption: 'Invented Person' }] } } },
    ]) {
      const fetchImpl = mockFetch({
        'https://api.opensanctions.org/match/default': { body: JSON.stringify(body) },
      });
      await expect(new OpenSanctionsAdapter({ fetchImpl }).screen(query)).rejects.toThrow(
        /OpenSanctions screening failed/,
      );
    }

    const fetchImpl = mockFetch({
      'https://api.opensanctions.org/match/default': {
        body: JSON.stringify({ responses: { q1: { status: 200, results: [] } } }),
      },
    });
    await expect(new OpenSanctionsAdapter({ fetchImpl }).screen(query)).resolves.toEqual([]);
  });

  it('screens nothing with OpenSanctions’ hosted service until it has a key, as the service refuses every request without one', async () => {
    expect(await new OpenSanctionsAdapter().coverage()).toEqual({
      ready: false,
      detail: "OpenSanctions' hosted service needs an API key, and none is saved.",
    });
    expect((await new OpenSanctionsAdapter({ apiKey: 'os-key' }).coverage()).ready).toBe(true);
    // A yente server of the workspace's own needs no key.
    expect((await new OpenSanctionsAdapter({ baseUrl: 'https://yente.example.com' }).coverage()).ready).toBe(
      true,
    );
  });

  it('rejects an incomplete GDELT response instead of treating it as clear', async () => {
    const incomplete = mockFetch({
      'https://api.gdeltproject.org/api/v2/doc/doc': { body: '{}' },
    });
    await expect(
      new GdeltMediaAdapter({ fetchImpl: incomplete }).search({ name: 'Fictional Corp' }),
    ).rejects.toThrow(/article list/);

    const empty = mockFetch({
      'https://api.gdeltproject.org/api/v2/doc/doc': { body: '{"articles":[]}' },
    });
    await expect(
      new GdeltMediaAdapter({ fetchImpl: empty }).search({ name: 'Fictional Corp' }),
    ).resolves.toEqual([]);
  });

  it('runs GDELT media, deterministic decision model, model extractor, device IP, local storage, and log mail', async () => {
    const gdeltFetch = mockFetch({
      'https://api.gdeltproject.org/api/v2/doc/doc': {
        body: JSON.stringify({
          articles: [
            {
              title: 'Fictional Corp fined for AML failure',
              url: 'https://news.example.com/1',
              domain: 'news.example.com',
            },
          ],
        }),
      },
    });
    const articles = await new GdeltMediaAdapter({ fetchImpl: gdeltFetch }).search({
      name: 'Fictional Corp',
    });
    expect(articles).toHaveLength(1);

    const dm = new DeterministicDecisionAdapter();
    const sj = await dm.judgeScreeningMatch({
      subjectName: 'Daniel Reyes',
      subjectBirthYear: 1979,
      subjectNationality: 'ES',
      matchedName: 'Daniel Reyes Mora',
      matchedBirthYear: 1961,
      matchedNationality: 'VE',
      listName: 'OFAC',
      programs: ['SDN'],
    });
    expect(sj.falsePositiveProbability).toBeGreaterThan(0.75);

    const devIp = await new BuiltinDeviceIpAdapter().analyze({
      ipAddress: '127.0.0.1',
      userAgent: 'Mozilla/5.0 (Macintosh) Chrome/130.0.0.0',
    });
    expect(devIp.isPrivateIp).toBe(true);

    const dir = await mkdtemp(join(tmpdir(), 'openkyc-store-'));
    try {
      const store = new LocalEncryptedStorageAdapter(dir);
      await store.putObject('tenant-a/doc1.bin', Buffer.from('cipher-bytes'));
      expect((await store.getObject('tenant-a/doc1.bin')).toString('utf8')).toBe('cipher-bytes');
      await expect(store.putObject('../escape.bin', Buffer.from('x'))).rejects.toThrow();
      await store.deleteObject('tenant-a/doc1.bin');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }

    // Unless told otherwise, the log says a message was not sent but never what it says: a subject
    // can hold a sign-in code, or the name of the person sending an invitation.
    const logged: string[] = [];
    const info = vi.spyOn(console, 'info').mockImplementation((line: string) => void logged.push(line));
    try {
      const mail = new LogMailAdapter();
      const res = await mail.send({
        to: 'reviewer@example.com',
        subject: 'Your OpenKYC sign-in code: 123456',
        text: 'Use code 123456 to continue signing in to OpenKYC.',
      });
      expect(res.transport).toBe('log');
      expect(mail.sent).toHaveLength(1);
      expect(logged.join('\n')).not.toContain('123456');
      expect(logged.join('\n')).not.toContain('sign-in code');
      await new LogMailAdapter({ showMessages: true }).send({
        to: 'reviewer@example.com',
        subject: 'Your OpenKYC sign-in code: 654321',
        text: 'Use code 654321 to continue signing in to OpenKYC.',
      });
      expect(logged.join('\n')).toContain('code 654321');
    } finally {
      info.mockRestore();
    }
  });
});
