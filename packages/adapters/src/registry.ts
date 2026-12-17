import type {
  AdapterDescriptor,
  RegistryAdapter,
  RegistryCompanyRecord,
  RegistryLookupQuery,
  RegistryOfficer,
  RegistryOwner,
} from './contracts.ts';
import { safeFetch } from './http.ts';

export class UkCompaniesHouseAdapter implements RegistryAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 'uk-companies-house',
    family: 'registry',
    name: 'UK Companies House',
    description: 'Official free UK registry for company profiles, officers, and PSC beneficial owners.',
    countries: ['GB', 'UK'],
    costTier: 'free',
    requiresCredentials: true,
  };

  private readonly apiKey: string;
  private readonly fetchImpl?: typeof fetch;

  constructor(options: { apiKey: string; fetchImpl?: typeof fetch }) {
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetchImpl;
  }

  supportsJurisdiction(jurisdiction: string): boolean {
    const code = jurisdiction.toUpperCase();
    return code === 'GB' || code === 'UK';
  }

  async lookupCompany(query: RegistryLookupQuery): Promise<RegistryCompanyRecord | null> {
    if (!query.registrationNumber && !query.legalName) return null;
    const authHeader = `Basic ${Buffer.from(`${this.apiKey}:`).toString('base64')}`;
    const headers = { Authorization: authHeader, Accept: 'application/json' };

    let companyNumber = query.registrationNumber?.trim();
    if (!companyNumber && query.legalName) {
      const searchRes = await safeFetch(
        `https://api.company-information.service.gov.uk/search/companies?q=${encodeURIComponent(query.legalName)}&items_per_page=1`,
        { headers, fetchImpl: this.fetchImpl },
      );
      if (!searchRes.ok) return null;
      const searchJson = JSON.parse(searchRes.text) as { items?: Array<{ company_number?: string }> };
      companyNumber = searchJson.items?.[0]?.company_number;
      if (!companyNumber) return null;
    }

    const base = `https://api.company-information.service.gov.uk/company/${encodeURIComponent(companyNumber ?? '')}`;
    const [profileRes, officersRes, pscRes] = await Promise.all([
      safeFetch(base, { headers, fetchImpl: this.fetchImpl }),
      safeFetch(`${base}/officers`, { headers, fetchImpl: this.fetchImpl }),
      safeFetch(`${base}/persons-with-significant-control`, { headers, fetchImpl: this.fetchImpl }),
    ]);

    if (!profileRes.ok) return null;
    const profile = JSON.parse(profileRes.text) as Record<string, unknown>;
    const officersJson = officersRes.ok
      ? (JSON.parse(officersRes.text) as { items?: Array<Record<string, unknown>> })
      : { items: [] };
    const pscJson = pscRes.ok
      ? (JSON.parse(pscRes.text) as { items?: Array<Record<string, unknown>> })
      : { items: [] };

    const officers: RegistryOfficer[] = (officersJson.items ?? [])
      .filter((o) => !o['resigned_on'])
      .map((o) => {
        const dob = o['date_of_birth'] as { year?: number } | undefined;
        return {
          name: String(o['name'] ?? ''),
          role: String(o['officer_role'] ?? 'officer'),
          appointedOn: o['appointed_on'] ? String(o['appointed_on']) : undefined,
          nationality: o['nationality'] ? String(o['nationality']) : undefined,
          birthYear: typeof dob?.year === 'number' ? dob.year : undefined,
        };
      });

    const owners: RegistryOwner[] = (pscJson.items ?? [])
      .filter((p) => !p['ceased_on'])
      .map((p) => {
        const kindRaw = String(p['kind'] ?? '');
        const isCompany = kindRaw.includes('corporate');
        const natures = Array.isArray(p['natures_of_control']) ? (p['natures_of_control'] as string[]) : [];
        const pct = parseUkControlPercent(natures);
        const ident = p['identification'] as
          { registration_number?: string; country_registered?: string } | undefined;
        return {
          name: String(p['name'] ?? ''),
          kind: isCompany ? 'company' : 'person',
          ownershipPercent: pct,
          jurisdiction: ident?.country_registered,
          registrationNumber: ident?.registration_number,
          natureOfControl: natures,
        };
      });

    const addr = profile['registered_office_address'] as Record<string, string> | undefined;
    const registeredAddress = addr
      ? [
          addr['address_line_1'],
          addr['address_line_2'],
          addr['locality'],
          addr['postal_code'],
          addr['country'],
        ]
          .filter(Boolean)
          .join(', ')
      : undefined;

    return {
      provider: this.descriptor.id,
      jurisdiction: 'GB',
      registrationNumber: String(profile['company_number'] ?? companyNumber ?? ''),
      legalName: String(profile['company_name'] ?? ''),
      status: String(profile['company_status'] ?? 'unknown'),
      incorporationDate: profile['date_of_creation'] ? String(profile['date_of_creation']) : undefined,
      registeredAddress,
      officers,
      owners,
      sourceUrl: `https://find-and-update.company-information.service.gov.uk/company/${encodeURIComponent(companyNumber ?? '')}`,
      raw: profile,
    };
  }
}

function parseUkControlPercent(natures: string[]): number | undefined {
  for (const n of natures) {
    if (n.includes('75-to-100')) return 75;
    if (n.includes('50-to-75')) return 51;
    if (n.includes('25-to-50')) return 26;
  }
  return undefined;
}

export class GleifAdapter implements RegistryAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 'gleif',
    family: 'registry',
    name: 'GLEIF Global LEI Registry',
    description:
      'Official free global Legal Entity Identifier registry (Level 1 entity & Level 2 parent links). No API key required.',
    costTier: 'free',
    requiresCredentials: false,
  };

  private readonly fetchImpl?: typeof fetch;

  constructor(options: { fetchImpl?: typeof fetch } = {}) {
    this.fetchImpl = options.fetchImpl;
  }

  supportsJurisdiction(): boolean {
    return true;
  }

  async lookupCompany(query: RegistryLookupQuery): Promise<RegistryCompanyRecord | null> {
    let url: string;
    if (query.lei) {
      url = `https://api.gleif.org/api/v1/lei-records/${encodeURIComponent(query.lei)}`;
    } else if (query.legalName) {
      url = `https://api.gleif.org/api/v1/lei-records?filter[entity.legalName]=${encodeURIComponent(query.legalName)}&page[size]=1`;
    } else {
      return null;
    }

    const res = await safeFetch(url, {
      headers: { Accept: 'application/vnd.api+json' },
      fetchImpl: this.fetchImpl,
    });
    if (!foundOrThrow(res, this.descriptor.name)) return null;

    const json = JSON.parse(res.text) as {
      data?: Record<string, unknown> | Array<Record<string, unknown>>;
    };
    const item = Array.isArray(json.data) ? json.data[0] : json.data;
    if (!item) return null;

    const attrs = (item['attributes'] ?? {}) as Record<string, unknown>;
    const entity = (attrs['entity'] ?? {}) as Record<string, unknown>;
    const legalNameObj = (entity['legalName'] ?? {}) as { name?: string };
    const legalAddr = (entity['legalAddress'] ?? {}) as {
      addressLines?: string[];
      city?: string;
      postalCode?: string;
      country?: string;
    };
    const lei = String(item['id'] ?? query.lei ?? '');

    return {
      provider: this.descriptor.id,
      jurisdiction: String(entity['jurisdiction'] ?? query.jurisdiction),
      registrationNumber: String((entity['registeredAs'] as string | undefined) ?? lei),
      legalName: legalNameObj.name ?? '',
      status: String(entity['status'] ?? 'unknown').toLowerCase(),
      registeredAddress: [
        ...(legalAddr.addressLines ?? []),
        legalAddr.city,
        legalAddr.postalCode,
        legalAddr.country,
      ]
        .filter(Boolean)
        .join(', '),
      lei,
      officers: [],
      owners: [],
      sourceUrl: `https://search.gleif.org/#/record/${encodeURIComponent(lei)}`,
      raw: item,
    };
  }
}

export class FranceEntreprisesAdapter implements RegistryAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 'france-annuaire',
    family: 'registry',
    name: 'France Annuaire des Entreprises',
    description:
      'Official free French government company registry (SIREN/SIRET, directors, address). No API key required.',
    countries: ['FR'],
    costTier: 'free',
    requiresCredentials: false,
  };

  private readonly fetchImpl?: typeof fetch;

  constructor(options: { fetchImpl?: typeof fetch } = {}) {
    this.fetchImpl = options.fetchImpl;
  }

  supportsJurisdiction(jurisdiction: string): boolean {
    return jurisdiction.toUpperCase() === 'FR';
  }

  async lookupCompany(query: RegistryLookupQuery): Promise<RegistryCompanyRecord | null> {
    const q = query.registrationNumber ?? query.legalName;
    if (!q) return null;
    const res = await safeFetch(
      `https://recherche-entreprises.api.gouv.fr/search?q=${encodeURIComponent(q)}&per_page=1`,
      { headers: { Accept: 'application/json' }, fetchImpl: this.fetchImpl },
    );
    if (!foundOrThrow(res, this.descriptor.name)) return null;
    const json = JSON.parse(res.text) as { results?: Array<Record<string, unknown>> };
    const first = json.results?.[0];
    if (!first) return null;

    const siege = (first['siege'] ?? {}) as { adresse?: string };
    const dirigeants = Array.isArray(first['dirigeants'])
      ? (first['dirigeants'] as Array<Record<string, unknown>>)
      : [];

    const officers: RegistryOfficer[] = dirigeants.map((d) => ({
      name: `${String(d['prenoms'] ?? '')} ${String(d['nom'] ?? d['denomination'] ?? '')}`.trim(),
      role: String(d['qualite'] ?? 'dirigeant'),
    }));

    const siren = String(first['siren'] ?? q);
    return {
      provider: this.descriptor.id,
      jurisdiction: 'FR',
      registrationNumber: siren,
      legalName: String(first['nom_complet'] ?? ''),
      status: first['etat_administratif'] === 'A' ? 'active' : 'inactive',
      incorporationDate: first['date_creation'] ? String(first['date_creation']) : undefined,
      registeredAddress: siege.adresse,
      officers,
      owners: [],
      sourceUrl: `https://annuaire-entreprises.data.gouv.fr/entreprise/${encodeURIComponent(siren)}`,
      raw: first,
    };
  }
}

export class EuViesVatAdapter implements RegistryAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 'eu-vies-vat',
    family: 'registry',
    name: 'EU VIES VAT Validation',
    description: 'Official free European Commission VAT number validation service. No API key required.',
    countries: [
      'AT',
      'BE',
      'BG',
      'CY',
      'CZ',
      'DE',
      'DK',
      'EE',
      'EL',
      'ES',
      'FI',
      'FR',
      'HR',
      'HU',
      'IE',
      'IT',
      'LT',
      'LU',
      'LV',
      'MT',
      'NL',
      'PL',
      'PT',
      'RO',
      'SE',
      'SI',
      'SK',
    ],
    costTier: 'free',
    requiresCredentials: false,
  };

  private readonly fetchImpl?: typeof fetch;

  constructor(options: { fetchImpl?: typeof fetch } = {}) {
    this.fetchImpl = options.fetchImpl;
  }

  supportsJurisdiction(jurisdiction: string): boolean {
    return (this.descriptor.countries ?? []).includes(jurisdiction.toUpperCase());
  }

  async lookupCompany(query: RegistryLookupQuery): Promise<RegistryCompanyRecord | null> {
    if (!query.vatNumber) return null;
    const cleaned = query.vatNumber.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    const countryCode = cleaned.slice(0, 2);
    const vatNumber = cleaned.slice(2);
    if (!countryCode || !vatNumber) return null;

    const res = await safeFetch(
      `https://ec.europa.eu/taxation_customs/vies/rest-api/ms/${encodeURIComponent(countryCode)}/vat/${encodeURIComponent(vatNumber)}`,
      { headers: { Accept: 'application/json' }, fetchImpl: this.fetchImpl },
    );
    if (!foundOrThrow(res, this.descriptor.name)) return null;
    const data = JSON.parse(res.text) as {
      isValid?: boolean;
      name?: string;
      address?: string;
    };
    if (typeof data.isValid !== 'boolean') throw new Error('VAT registry did not return a validity result.');
    return {
      provider: this.descriptor.id,
      jurisdiction: countryCode,
      registrationNumber: cleaned,
      legalName: data.name && data.name !== '---' ? data.name : '',
      status: data.isValid ? 'active' : 'invalid_vat',
      registeredAddress: data.address && data.address !== '---' ? data.address : undefined,
      vatValid: data.isValid,
      officers: [],
      owners: [],
      sourceUrl: 'https://ec.europa.eu/taxation_customs/vies/',
      raw: data as Record<string, unknown>,
    };
  }
}

export class FixtureRegistryAdapter implements RegistryAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 'fixture-registry',
    family: 'registry',
    name: 'Offline Fixture Registry',
    description: 'Deterministic fictional registry fixtures for offline tests and evaluation.',
    countries: ['GB', 'NL', 'FR', 'US'],
    costTier: 'free',
    requiresCredentials: false,
  };

  private readonly records: Map<string, RegistryCompanyRecord>;

  constructor(extraRecords: RegistryCompanyRecord[] = []) {
    const defaults: RegistryCompanyRecord[] = [
      {
        provider: 'fixture-registry',
        jurisdiction: 'GB',
        registrationNumber: '99481736',
        legalName: 'Kestrelmoor Trading Ltd',
        status: 'active',
        incorporationDate: '2015-03-02',
        registeredAddress: '14 Coppergate Lane, Manchester, M1 2AB, GB',
        officers: [
          { name: 'Amara Okafor', role: 'director', nationality: 'GB', birthYear: 1982 },
          { name: 'Daniel Reyes', role: 'director', nationality: 'ES', birthYear: 1979 },
          { name: 'Priya Nair', role: 'secretary', nationality: 'GB', birthYear: 1985 },
        ],
        owners: [
          {
            name: 'Amara Okafor',
            kind: 'person',
            ownershipPercent: 52,
            jurisdiction: 'GB',
            natureOfControl: ['ownership-of-shares-50-to-75-percent'],
          },
          {
            name: 'Vossmeer Holdings B.V.',
            kind: 'company',
            ownershipPercent: 30,
            jurisdiction: 'NL',
            registrationNumber: 'KVK-80412910',
            natureOfControl: ['ownership-of-shares-25-to-50-percent'],
          },
        ],
        sourceUrl: 'https://openkyc.dev/docs/fixtures/99481736',
        raw: { fixture: true },
      },
      {
        provider: 'fixture-registry',
        jurisdiction: 'NL',
        registrationNumber: 'KVK-80412910',
        legalName: 'Vossmeer Holdings B.V.',
        status: 'active',
        incorporationDate: '2012-11-18',
        registeredAddress: 'Keizersgracht 401, 1016 EK Amsterdam, NL',
        officers: [{ name: 'Lotte de Vries', role: 'director', nationality: 'NL', birthYear: 1976 }],
        owners: [{ name: 'Lotte de Vries', kind: 'person', ownershipPercent: 100, jurisdiction: 'NL' }],
        sourceUrl: 'https://openkyc.dev/docs/fixtures/KVK-80412910',
        raw: { fixture: true },
      },
    ];

    this.records = new Map();
    for (const rec of [...defaults, ...extraRecords]) {
      this.records.set(rec.registrationNumber.toUpperCase(), rec);
      this.records.set(rec.legalName.toLowerCase(), rec);
    }
  }

  supportsJurisdiction(): boolean {
    return true;
  }

  async lookupCompany(query: RegistryLookupQuery): Promise<RegistryCompanyRecord | null> {
    if (query.registrationNumber) {
      const hit = this.records.get(query.registrationNumber.toUpperCase());
      if (hit) return hit;
    }
    if (query.legalName) {
      const hit = this.records.get(query.legalName.toLowerCase());
      if (hit) return hit;
    }
    return null;
  }
}

/**
 * A 404 means the registry has no such company. Any other failure throws: treating an outage as
 * "not found" would tell a reviewer the company does not exist.
 */
function foundOrThrow(res: { ok: boolean; status: number }, registry: string): boolean {
  if (res.ok) return true;
  if (res.status === 404) return false;
  throw new Error(`${registry} lookup failed with HTTP ${res.status}`);
}
