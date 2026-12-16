import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KYB_POLICY,
  DEFAULT_KYC_POLICY,
  PolicyConfigSchema,
  datesIn,
  judgeAddressProof,
  unpublishedPolicy,
  type AddressProofInput,
} from '../src/index.ts';

const ADDRESS = { line1: '12 Harbour Lane', city: 'Port Utopia', postalCode: 'UT1 2AB', country: 'UTO' };
const HEADER = ['Utopia Water Company', 'Customer services 0800 000 000', 'Statement date: 2 December 2026'];
const BLOCK = ['Anna Maria Eriksson', '12 Harbour Lane', 'Port Utopia', 'UT1 2AB'];
const FOOTER = ['Your water use this period was 14 cubic metres.', 'Amount due: 42.10'];

const judge = (pages: string[][], over: Partial<AddressProofInput> = {}) =>
  judgeAddressProof({
    pages,
    name: 'Anna Maria Eriksson',
    address: ADDRESS,
    submittedAt: new Date('2026-12-16T10:00:00Z'),
    maxAgeDays: 90,
    ...over,
  });

const filler = (n: number) =>
  Array.from({ length: n }, (_, i) => `Meter reading line ${i + 1} for the period`);

describe('a proof of address', () => {
  it('states the name, the address near it, and a recent date', () => {
    expect(judge([[...HEADER, ...BLOCK, ...FOOTER]])).toEqual({
      legible: true,
      nameFound: true,
      address: 'found',
      date: { status: 'recent', newest: '2026-12-02', ageDays: 14 },
    });
  });

  it('knows the applicant by surname and a given name in full, in any case and order', () => {
    const block = ['ERIKSSON, ANNA M', '12 HARBOUR LANE', 'PORT UTOPIA UT1 2AB'];
    expect(judge([[...HEADER, ...block, ...FOOTER]])).toMatchObject({ nameFound: true, address: 'found' });
    const middle = ['Mrs Maria Eriksson', ...BLOCK.slice(1)];
    expect(judge([[...HEADER, ...middle, ...FOOTER]])).toMatchObject({ nameFound: true, address: 'found' });
  });

  it('compares initials only where the business sent initials', () => {
    const block = ['A M Eriksson', ...BLOCK.slice(1)];
    expect(judge([[...HEADER, ...block, ...FOOTER]], { name: 'A M Eriksson' })).toMatchObject({
      nameFound: true,
    });
  });

  it('finds a flat sent on the second line', () => {
    const address = { ...ADDRESS, line2: 'Flat 3' };
    const block = ['Anna Eriksson', 'Flat 3, 12 Harbour Lane', 'Port Utopia UT1 2AB'];
    expect(judge([[...HEADER, ...block, ...FOOTER]], { address })).toMatchObject({ address: 'found' });
    // A building name on the second line is often left off a bill, so it is not needed.
    const building = { ...ADDRESS, line2: 'Harbour View' };
    expect(judge([[...HEADER, ...BLOCK, ...FOOTER]], { address: building })).toMatchObject({
      address: 'found',
    });
  });

  it('finds a flat and a house number on lines of their own', () => {
    const address = { ...ADDRESS, line1: 'Flat 3, 12 Harbour Lane' };
    const block = ['Anna Eriksson', 'Flat 3', '12 Harbour Lane', 'Port Utopia UT1 2AB'];
    expect(judge([[...HEADER, ...block, ...FOOTER]], { address })).toMatchObject({ address: 'found' });
  });

  it('needs the city instead when the business sent no postcode', () => {
    const address = { line1: '12 Harbour Lane', city: 'Port Utopia', country: 'UTO' };
    expect(judge([[...HEADER, ...BLOCK, ...FOOTER]], { address })).toMatchObject({ address: 'found' });
    const elsewhere = ['Anna Maria Eriksson', '12 Harbour Lane', 'New Utopia'];
    expect(judge([[...HEADER, ...elsewhere, ...FOOTER]], { address })).toMatchObject({
      address: 'not_found',
    });
  });

  it('matches a postcode with a dash, however the business sent it', () => {
    const printed = ['Anna Maria Eriksson', '12 Harbour Lane', 'Port Utopia UT 12345-6789'];
    for (const postalCode of ['12345-6789', '123456789', '12345 6789']) {
      const address = { ...ADDRESS, postalCode };
      expect(judge([[...HEADER, ...printed, ...FOOTER]], { address })).toMatchObject({ address: 'found' });
    }
    const other = ['Anna Maria Eriksson', '12 Harbour Lane', 'Port Utopia UT 12345-6780'];
    expect(
      judge([[...HEADER, ...other, ...FOOTER]], { address: { ...ADDRESS, postalCode: '12345-6789' } }),
    ).toMatchObject({
      address: 'not_found',
    });
  });

  it('says so when the business sent no address, and still reads the name and date', () => {
    expect(judge([[...HEADER, ...BLOCK, ...FOOTER]], { address: undefined })).toMatchObject({
      nameFound: true,
      address: 'not_given',
      date: { status: 'recent' },
    });
  });

  it('is not legible with only a word or two of text', () => {
    expect(judge([['Scan', '2 December 2026']])).toMatchObject({ legible: false, nameFound: false });
  });
});

describe('what must not pass', () => {
  it('a document that does not name the applicant', () => {
    const block = ['Utopia Harbour Trust', ...BLOCK.slice(1)];
    expect(judge([[...HEADER, ...block, ...FOOTER]])).toMatchObject({
      nameFound: false,
      address: 'not_found',
    });
  });

  it('initials alone, which can stand for anyone in the household', () => {
    for (const name of ['A. Eriksson', 'ERIKSSON, A M', 'Mrs A Eriksson']) {
      expect(judge([[...HEADER, name, ...BLOCK.slice(1), ...FOOTER]])).toMatchObject({
        nameFound: false,
        address: 'not_found',
      });
    }
  });

  it('someone else with the same surname', () => {
    const block = ['Lars Eriksson', ...BLOCK.slice(1)];
    expect(judge([[...HEADER, ...block, ...FOOTER]])).toMatchObject({
      nameFound: false,
      address: 'not_found',
    });
    const prose = ['Lars Eriksson, a valued customer', ...BLOCK.slice(1)];
    expect(judge([[...HEADER, ...prose, ...FOOTER]])).toMatchObject({ nameFound: false });
  });

  it('another flat in the same building', () => {
    const address = { ...ADDRESS, line1: 'Flat 3, 12 Harbour Lane' };
    const block = ['Anna Eriksson', 'Flat 4', '12 Harbour Lane', 'Port Utopia UT1 2AB'];
    expect(judge([[...HEADER, ...block, ...FOOTER]], { address })).toMatchObject({ address: 'not_found' });
  });

  it('the same house number on another street with the same postcode', () => {
    const block = ['Anna Maria Eriksson', '12 Market Lane', 'Port Utopia', 'UT1 2AB'];
    expect(judge([[...HEADER, ...block, ...FOOTER]])).toMatchObject({ address: 'not_found' });
  });

  it('a street that shares only some of its words with the one sent', () => {
    const address = { ...ADDRESS, line1: '12 Old Mill Road' };
    const other = ['Anna Maria Eriksson', '12 Old Church Road', 'Port Utopia', 'UT1 2AB'];
    expect(judge([[...HEADER, ...other, ...FOOTER]], { address })).toMatchObject({ address: 'not_found' });
    const same = ['Anna Maria Eriksson', '12 Old Mill Road', 'Port Utopia', 'UT1 2AB'];
    expect(judge([[...HEADER, ...same, ...FOOTER]], { address })).toMatchObject({ address: 'found' });
  });

  it('another flat, when the flat was sent on the second line', () => {
    const address = { ...ADDRESS, line2: 'Flat 3' };
    const block = ['Anna Eriksson', 'Flat 4, 12 Harbour Lane', 'Port Utopia UT1 2AB'];
    expect(judge([[...HEADER, ...block, ...FOOTER]], { address })).toMatchObject({ address: 'not_found' });
  });

  it('a stray number that only matches a date above the name', () => {
    const address = { ...ADDRESS, line1: 'Flat 3, 12 Harbour Lane' };
    const header = ['Utopia Water Company', 'Statement date: 3 December 2026'];
    const block = ['Anna Eriksson', 'Flat 4', '12 Harbour Lane', 'Port Utopia UT1 2AB'];
    expect(judge([[...header, ...block, ...FOOTER]], { address })).toMatchObject({ address: 'not_found' });
  });

  it('an old statement whose sort code reads like a recent date', () => {
    const header = ['Utopia Bank', 'Statement date: 2 June 2026', 'Sort code 11-12-26'];
    expect(judge([[...header, ...BLOCK, ...FOOTER]]).date).toMatchObject({
      status: 'too_old',
      newest: '2026-06-02',
    });
  });

  it('an old statement whose reference holds a recent date', () => {
    const header = ['Utopia Water Company', 'Statement date: 2 June 2026', 'Reference 4521-2026-12-02-77'];
    expect(judge([[...header, ...BLOCK, ...FOOTER]]).date).toMatchObject({
      status: 'too_old',
      newest: '2026-06-02',
    });
  });

  it('the right postcode far from the name', () => {
    const page = [...HEADER, 'Anna Maria Eriksson', '12 Harbour Lane', ...filler(12), 'Depot: UT1 2AB'];
    expect(judge([page])).toMatchObject({ nameFound: true, address: 'not_found' });
  });

  it('a four-digit postcode that only appears as part of an amount', () => {
    const address = { line1: '12 Harbour Lane', city: 'Port Utopia', postalCode: '4018', country: 'UTO' };
    const block = [
      'Anna Maria Eriksson',
      '12 Harbour Lane',
      'Port Utopia',
      'Balance 4,018.00',
      'Paid 4018.00',
    ];
    expect(judge([[...HEADER, ...block, ...FOOTER]], { address })).toMatchObject({ address: 'not_found' });
    const real = ['Anna Maria Eriksson', '12 Harbour Lane', 'Port Utopia 4018'];
    expect(judge([[...HEADER, ...real, ...FOOTER]], { address })).toMatchObject({ address: 'found' });
  });

  it('another house on the same street', () => {
    const block = ['Anna Maria Eriksson', '21 Harbour Lane', 'Port Utopia', 'UT1 2AB'];
    expect(judge([[...HEADER, ...block, ...FOOTER]])).toMatchObject({ address: 'not_found' });
  });

  it('the name on one page and the address on another', () => {
    const pages = [
      [...HEADER, 'Anna Maria Eriksson', ...filler(3)],
      ['12 Harbour Lane', 'Port Utopia', 'UT1 2AB', ...FOOTER],
    ];
    expect(judge(pages)).toMatchObject({ nameFound: true, address: 'not_found' });
  });

  it('a document whose only dates fall after it was sent', () => {
    const header = ['Utopia Water Company', 'Payment due by 15 January 2027'];
    expect(judge([[...header, ...BLOCK, ...FOOTER]]).date).toEqual({
      status: 'not_found',
      newest: null,
      ageDays: null,
    });
  });

  it('a date that reads two ways, by its older reading', () => {
    const header = ['Utopia Water Company', 'Issued 03/04/2026'];
    const judged = judge([[...header, ...BLOCK, ...FOOTER]], {
      submittedAt: new Date('2026-04-10T09:00:00Z'),
      maxAgeDays: 30,
    });
    expect(judged.date).toEqual({ status: 'too_old', newest: '2026-03-04', ageDays: 37 });
  });

  it('an old statement, measured to when it was sent rather than to today', () => {
    const header = ['Utopia Water Company', 'Statement date: 2 June 2026'];
    expect(judge([[...header, ...BLOCK, ...FOOTER]]).date).toEqual({
      status: 'too_old',
      newest: '2026-06-02',
      ageDays: 197,
    });
  });
});

describe('dates on a line', () => {
  const at = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
  it.each([
    ['Statement date 2026-12-02', ['2026-12-02']],
    ['2 Dec 2026', ['2026-12-02']],
    ['2nd December, 2026', ['2026-12-02']],
    ['02-Dec-2026', ['2026-12-02']],
    ['December 2, 2026', ['2026-12-02']],
    ['Issued 25/11/2026', ['2026-11-25']],
    ['Issued 02/12/26', ['2026-02-12']],
    ['Issued 02.12.2026', ['2026-02-12']],
    ['Sort code 11-12-26', []],
    ['Reference 02.12.26', []],
    ['Telephone 01.23.45.67.89', []],
    ['Meter 4-11-2026-77', []],
    ['Reference 4521-2026-12-02-77', []],
    ['Reference 2026-12-02-77', []],
    ['Ref 99-02-Dec-2026-01', []],
    ['Issued 2026-12-02, paid 2026-12-09.', ['2026-12-02', '2026-12-09']],
    ['Printed 2026-12-02T10:00', ['2026-12-02']],
    ['31/02/2026 is no day', []],
    ['Account 1234 5678', []],
  ])('reads %s', (line, dates) => {
    expect(datesIn(line)).toEqual(dates.map(at));
  });
});

describe('trusting a reading of a proof of address', () => {
  it('is off in the starter policies, without a published policy, and in a policy saved without it', () => {
    expect(DEFAULT_KYC_POLICY.autoApprove.trustAddressProof).toBe(false);
    expect(DEFAULT_KYB_POLICY.autoApprove.trustAddressProof).toBe(false);
    expect(unpublishedPolicy('person').autoApprove.trustAddressProof).toBe(false);
    expect(unpublishedPolicy('business').autoApprove.trustAddressProof).toBe(false);
    const { trustAddressProof: _dropped, ...older } = DEFAULT_KYC_POLICY.autoApprove;
    const parsed = PolicyConfigSchema.parse({ ...DEFAULT_KYC_POLICY, autoApprove: older });
    expect(parsed.autoApprove.trustAddressProof).toBe(false);
  });
});
