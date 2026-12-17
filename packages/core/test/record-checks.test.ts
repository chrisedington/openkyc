import { describe, expect, it } from 'vitest';
import {
  assessReadiness,
  consentNotice,
  RECORD_CATALOGUE,
  recordService,
  countryCode,
  DIDIT_RECORD_SERVICES,
  diditRecordService,
  planSources,
  recordSettingsSchema,
  recordFields,
  serviceApplies,
  servicesTurnedOn,
  type PersonProfile,
  type ProviderSetup,
  type RecordField,
  type RecordService,
  type RecordSubject,
} from '../src/index.ts';
import { parseServiceRows } from '../src/record-services.ts';

const service = (id: string): RecordService => {
  const found = diditRecordService(id);
  if (!found) throw new Error(`No service ${id}`);
  return found;
};

// Invented people only.
const person = (over: Partial<PersonProfile> = {}): PersonProfile => ({
  fullName: 'Anna Maria Eriksson',
  dateOfBirth: '1984-03-12',
  nationality: 'GB',
  email: 'anna@example.com',
  phone: '+44 7700 900123',
  address: { line1: '1 Test Street', city: 'Testville', postalCode: 'TE1 1ST', country: 'GB' },
  ...over,
});

describe('the record check catalogue', () => {
  it('names each check once, in a country that exists, with the fields it needs', () => {
    const ids = DIDIT_RECORD_SERVICES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThan(60);
    for (const s of DIDIT_RECORD_SERVICES) {
      expect(countryCode(s.country), s.id).toBeDefined();
      expect(s.required.length, s.id).toBeGreaterThan(0);
    }
  });

  it('leaves out checks whose answer cannot be read, and company look-ups', () => {
    for (const id of ['usa_states_death_check', 'aus_death_check', 'zaf_company_registry', 'glb_swap']) {
      expect(diditRecordService(id)).toBeUndefined();
    }
  });

  it('refuses a row with a field, kind or basis it does not know', () => {
    expect(() =>
      parseServiceRows(['gbr_x | X | credit_bureau | residence | first_name shoe_size | ']),
    ).toThrow(/shoe_size/);
    expect(() => parseServiceRows(['gbr_x | X | gossip | residence | first_name | '])).toThrow(/Bad record/);
  });
});

describe('VerifyNow', () => {
  it('offers South African ID checks only, and takes only its own checks', () => {
    expect(RECORD_CATALOGUE.verifynow.map((s) => s.country)).toEqual(['ZAF', 'ZAF']);
    expect(recordSettingsSchema('verifynow').safeParse({ services: ['zaf_said_verification'] }).success).toBe(
      true,
    );
    expect(
      recordSettingsSchema('verifynow').safeParse({ services: ['gbr_kingdom_residential'] }).success,
    ).toBe(false);
  });

  it('says when two providers check, and bill for, the same record in one country', () => {
    const plan = planSources(
      [
        {
          family: 'identity_records',
          provider: 'didit',
          enabled: true,
          hasKey: true,
          settings: { services: ['zaf_africa_national_id', 'gbr_kingdom_residential'] },
        },
        {
          family: 'identity_records',
          provider: 'verifynow',
          enabled: true,
          hasKey: true,
          settings: { services: ['zaf_said_verification'] },
        },
      ],
      { fixtures: false },
    );
    expect(plan.recordOverlaps).toEqual([
      { country: 'ZAF', kind: 'civil_register', providers: ['didit', 'verifynow'] },
    ]);
    expect(recordService('verifynow', 'zaf_said_verification')?.required).toEqual([
      'national_id',
      'last_name',
    ]);
    const records = assessReadiness({
      providers: [
        {
          family: 'identity_records',
          provider: 'didit',
          enabled: true,
          hasKey: true,
          settings: { services: ['zaf_africa_national_id'] },
        },
        {
          family: 'identity_records',
          provider: 'verifynow',
          enabled: true,
          hasKey: true,
          settings: { services: ['zaf_said_verification'] },
        },
      ],
      listEntries: 0,
      models: { judges: [], summary: null },
      fixtures: false,
      deploymentMode: 'self_hosted',
      ipLocation: null,
    }).find((c) => c.id === 'records');
    expect(records?.hint).toBe(
      'South Africa: the same kind of record (government ID register) is checked by Didit record checks and VerifyNow (South Africa), and each bills for it. Turn one off unless you want both.',
    );
  });
});

describe('the checks a workspace turns on', () => {
  it('takes only checks that are offered, each once', () => {
    expect(recordSettingsSchema('didit').parse({})).toEqual({ services: [] });
    expect(recordSettingsSchema('didit').safeParse({ services: ['gbr_kingdom_residential'] }).success).toBe(
      true,
    );
    expect(recordSettingsSchema('didit').safeParse({ services: ['made_up'] }).success).toBe(false);
    expect(
      recordSettingsSchema('didit').safeParse({
        services: ['gbr_kingdom_residential', 'gbr_kingdom_residential'],
      }).success,
    ).toBe(false);
    expect(
      recordSettingsSchema('didit').safeParse({ services: [], baseUrl: 'https://x.example' }).success,
    ).toBe(false);
  });

  it('reads the saved list in catalogue order, and nothing from settings that no longer parse', () => {
    const on = servicesTurnedOn('didit', { services: ['usa_states_residential', 'gbr_kingdom_residential'] });
    expect(on.map((s) => s.id)).toEqual(['gbr_kingdom_residential', 'usa_states_residential']);
    expect(servicesTurnedOn('didit', { services: 'everything' })).toEqual([]);
  });

  it('asks a provider only with a key and a check on, and says why one is left out', () => {
    const setup = (over: Partial<ProviderSetup>): ProviderSetup => ({
      family: 'identity_records',
      provider: 'didit',
      enabled: true,
      hasKey: true,
      settings: { services: ['gbr_kingdom_residential'] },
      ...over,
    });
    expect(planSources([setup({})], { fixtures: false }).records).toEqual([
      { provider: 'didit', services: [service('gbr_kingdom_residential')] },
    ]);
    expect(planSources([setup({ hasKey: false })], { fixtures: false })).toMatchObject({
      records: [],
      recordsNotReady: [{ provider: 'didit', why: 'no_key' }],
    });
    expect(planSources([setup({ settings: {} })], { fixtures: false })).toMatchObject({
      records: [],
      recordsNotReady: [{ provider: 'didit', why: 'no_checks' }],
    });
    expect(planSources([setup({ enabled: false })], { fixtures: false })).toMatchObject({
      records: [],
      recordsNotReady: [],
    });
  });
});

describe('which checks belong to a person', () => {
  const ukResidentWithNigerianPassport: RecordSubject = {
    document: { country: 'NGA', passport: true },
    person: person(),
  };

  it('asks a civil register of the identity country and an address file of the home country', () => {
    expect(serviceApplies(service('nga_passport'), ukResidentWithNigerianPassport)).toBe(true);
    expect(serviceApplies(service('gbr_kingdom_residential'), ukResidentWithNigerianPassport)).toBe(true);
    expect(serviceApplies(service('zaf_africa_national_id'), ukResidentWithNigerianPassport)).toBe(false);
    expect(serviceApplies(service('usa_states_residential'), ukResidentWithNigerianPassport)).toBe(false);
  });

  it('takes the identity country from the application when no document was read', () => {
    const subject = { person: person({ idCountry: 'ZAF', address: undefined }) };
    expect(serviceApplies(service('zaf_africa_national_id'), subject)).toBe(true);
    expect(serviceApplies(service('gbr_kingdom_residential'), subject)).toBe(false);
  });
});

describe('a person with no address', () => {
  it('plans the credit and address checks of the country whose identity they hold, and asks none of them', () => {
    const subject = { document: { country: 'GBR', passport: true }, person: person({ address: undefined }) };
    expect(serviceApplies(service('gbr_kingdom_residential'), subject)).toBe(true);
    // Even a check whose address is optional needs one to know the person lives there.
    expect(
      recordFields(service('usa_states_financial_services'), {
        person: person({ address: undefined, nationality: 'US' }),
      }).missing,
    ).toEqual(['address']);
    expect(recordFields(service('gbr_kingdom_residential'), subject).missing).toEqual(['address']);
  });
});

describe('a typed ID number', () => {
  it('is not sent as a national number when it is the number of the passport the server read', () => {
    const fields = recordFields(service('ken_national_id'), {
      document: {
        country: 'KEN',
        passport: true,
        documentNumber: 'AK1234567',
        firstName: 'ANNA',
        lastName: 'ERIKSSON',
        dateOfBirth: '1984-03-12',
      },
      person: person({ idNumber: 'AK 1234567' }),
    });
    expect(fields.missing).toEqual(['national_id']);
  });

  it('is sent as a tax number only where people give their tax number as their ID', () => {
    const br = recordFields(service('bra_cpf'), {
      person: person({ idCountry: 'BRA', idNumber: '12345678909' }),
    });
    expect(br.values.tax_number).toBe('12345678909');
    const it = recordFields(service('ita_credit_bureau'), {
      person: person({
        idCountry: 'ITA',
        idNumber: 'CA00000AA',
        address: { line1: 'Via Prova 1', city: 'Testa', country: 'IT' },
      }),
    });
    expect(it.missing).toEqual(['tax_number']);
  });

  it('is not sent to South Africa unless its check digit is valid', () => {
    const fields = recordFields(service('zaf_africa_national_id'), {
      person: person({ idCountry: 'ZAF', idNumber: '8001015009088', address: undefined }),
    });
    expect(fields.missing).toEqual(['national_id']);
  });
});

describe('the details a check sends', () => {
  it('sends what the server read off the document before what was typed, and says which is which', () => {
    const fields = recordFields(service('gbr_kingdom_credit_bureau'), {
      document: {
        country: 'GBR',
        passport: true,
        firstName: 'ANNA MARIA',
        lastName: 'ERIKSSON',
        dateOfBirth: '1984-03-12',
      },
      person: person({ dateOfBirth: '1999-01-01' }),
    });
    expect(fields.values).toMatchObject({
      first_name: 'ANNA MARIA',
      last_name: 'ERIKSSON',
      date_of_birth: '1984-03-12',
      address: { street_1: '1 Test Street', city: 'Testville', postal_code: 'TE1 1ST', country: 'GB' },
    });
    expect(fields.from).toEqual({
      first_name: 'document',
      last_name: 'document',
      date_of_birth: 'document',
      address: 'application',
    });
    expect(fields.missing).toEqual([]);
  });

  it('splits a typed name when no document was read, and lists what is missing', () => {
    const fields = recordFields(service('gbr_kingdom_credit_bureau'), {
      person: person({ address: undefined }),
    });
    expect(fields.values).toMatchObject({ first_name: 'Anna Maria', last_name: 'Eriksson' });
    expect(fields.missing).toEqual(['address']);
  });

  it("sends a national number only to the register of the person's own country", () => {
    const zaPerson = person({ idCountry: 'ZAF', idNumber: '800101 5009 087', address: undefined });
    const za = recordFields(service('zaf_africa_national_id'), { person: zaPerson });
    expect(za.values.national_id).toBe('8001015009087');
    expect(za.from.national_id).toBe('application');
    // The same typed number is not sent to Kenya's register as if it were a Kenyan one.
    const ke = recordFields(service('ken_national_id'), { person: zaPerson });
    expect(ke.values.national_id).toBeUndefined();
    expect(ke.missing).toEqual(['national_id']);
  });

  it('prefers the number read off the ID card to the one typed', () => {
    const fields = recordFields(service('zaf_africa_national_id'), {
      document: { country: 'ZAF', passport: false, nationalNumber: '8001015009087' },
      person: person({ idCountry: 'ZAF', idNumber: '0000000000000' }),
    });
    expect(fields.values.national_id).toBe('8001015009087');
    expect(fields.from.national_id).toBe('document');
  });

  it('sends passport fields only from a passport the server read', () => {
    const passport = recordFields(service('nzl_new_zealand_passport'), {
      document: {
        country: 'NZL',
        passport: true,
        firstName: 'ANNA',
        lastName: 'ERIKSSON',
        dateOfBirth: '1984-03-12',
        documentNumber: 'LA123456',
        expiryDate: '2030-01-01',
      },
    });
    expect(passport.missing).toEqual([]);
    expect(passport.values).toMatchObject({
      passport_number: 'LA123456',
      passport_expiration_date: '2030-01-01',
    });
    const idCard = recordFields(service('nzl_new_zealand_passport'), {
      document: {
        country: 'NZL',
        passport: false,
        firstName: 'ANNA',
        lastName: 'ERIKSSON',
        documentNumber: 'X1',
      },
      person: person({ dateOfBirth: '1984-03-12' }),
    });
    expect(idCard.missing).toEqual(['passport_number', 'passport_expiration_date']);
  });
});

describe('what the notice tells a person', () => {
  // Each detail a check can send, as the notice names it.
  const NAMED: Record<RecordField, string> = {
    first_name: 'name',
    last_name: 'name',
    full_name: 'name',
    date_of_birth: 'date of birth',
    gender: 'sex',
    nationality: 'nationality',
    address: 'address',
    phone: 'phone',
    email: 'email',
    national_id: 'ID',
    personal_number: 'ID',
    document_number: 'ID',
    tax_number: 'ID',
    passport_number: 'passport',
    passport_issue_country: 'passport',
    passport_expiration_date: 'passport',
  };

  it('names every detail any check can send, and both countries a check can go to', () => {
    const notice = consentNotice({
      business: 'Acme Pay',
      subjectType: 'person',
      steps: ['id_document', 'identity_records'],
      retentionDays: 90,
    });
    const paragraph = notice.paragraphs.find((p) => p.includes('verification service')) ?? '';
    const sent = new Set(DIDIT_RECORD_SERVICES.flatMap((s) => [...s.required, ...s.optional]));
    for (const field of sent) expect(paragraph, field).toContain(NAMED[field]);
    expect(paragraph).toContain('the country that issued your ID and the country you live in');
  });

  it('says nothing of records in a flow without the check, or to a business', () => {
    const without = consentNotice({
      business: 'Acme Pay',
      subjectType: 'person',
      steps: ['id_document'],
      retentionDays: 90,
    });
    const business = consentNotice({
      business: 'Acme Pay',
      subjectType: 'business',
      steps: ['identity_records'],
      retentionDays: 90,
    });
    for (const n of [without, business]) expect(n.paragraphs.join(' ')).not.toContain('verification service');
  });
});
