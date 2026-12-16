import { describe, expect, it } from 'vitest';
import {
  caseProperties,
  labelFromKey,
  propertyView,
  type MetadataValue,
  type PropertyView,
} from '../src/index.ts';

describe('showing a value an integration sent', () => {
  const cases: Array<[MetadataValue, PropertyView]> = [
    [
      'https://shop.example.com/admin/stores/42',
      { kind: 'link', href: 'https://shop.example.com/admin/stores/42', host: 'shop.example.com' },
    ],
    [
      'http://localhost:3000/accounts/7',
      { kind: 'link', href: 'http://localhost:3000/accounts/7', host: 'localhost:3000' },
    ],
    ['3f2504e0-4f89-11d3-9a0c-0305e82c3301', { kind: 'id', text: '3f2504e0-4f89-11d3-9a0c-0305e82c3301' }],
    ['acct_1001', { kind: 'id', text: 'acct_1001' }],
    ['INV-2026-0042', { kind: 'id', text: 'INV-2026-0042' }],
    ['2026-12-16', { kind: 'date', iso: '2026-12-16', withTime: false }],
    ['2026-12-16T09:30:00Z', { kind: 'date', iso: '2026-12-16T09:30:00Z', withTime: true }],
    [42.5, { kind: 'number', value: 42.5 }],
    [true, { kind: 'yes_no', value: true }],
    [null, { kind: 'empty' }],
    ['  ', { kind: 'empty' }],
    ['growth', { kind: 'text', text: 'growth' }],
    ['Signed up from the spring campaign', { kind: 'text', text: 'Signed up from the spring campaign' }],
  ];
  it.each(cases)('shows %j as %j', (value, view) => {
    expect(propertyView(value)).toEqual(view);
  });

  it('never makes a link of an address the API would not send an applicant to', () => {
    for (const value of [
      'http://shop.example.com/admin',
      'javascript:alert(1)',
      'https://name@example.com/',
      'ftp://files.example.com/a',
      'https://',
    ]) {
      expect(propertyView(value).kind, value).not.toBe('link');
    }
  });

  it('does not take an impossible day for a date, with or without a time', () => {
    expect(propertyView('2026-02-30').kind).not.toBe('date');
    expect(propertyView('2026-02-30T09:30:00Z').kind).not.toBe('date');
    expect(propertyView('2026-02-28T09:30:00Z').kind).toBe('date');
  });

  it('copies a value without the spaces around it', () => {
    expect(caseProperties({ accountId: ' acct_1001 ' }, ' acct_1001 ').map((p) => p.copy)).toEqual([
      'acct_1001',
      'acct_1001',
    ]);
  });
});

describe('naming a property', () => {
  it.each([
    ['merchantId', 'Merchant ID'],
    ['store_url', 'Store URL'],
    ['plan.tier', 'Plan tier'],
    ['crm-contact-ids', 'CRM contact IDs'],
    ['accountUUID', 'Account UUID'],
    ['plan', 'Plan'],
    ['___', '___'],
  ])('labels %s as %s', (key, label) => {
    expect(labelFromKey(key)).toBe(label);
  });
});

describe('a case’s properties', () => {
  it('puts the business’s reference first, then the rest by label, each with what to copy', () => {
    const shown = caseProperties(
      { storeUrl: 'https://shop.example.com/s/42', active: true, accountId: 'acct_1001' },
      'acct_1001',
    );
    expect(shown.map((p) => [p.label, p.view.kind, p.copy])).toEqual([
      ['Your reference', 'id', 'acct_1001'],
      ['Account ID', 'id', 'acct_1001'],
      ['Active', 'yes_no', null],
      ['Store URL', 'link', 'https://shop.example.com/s/42'],
    ]);
  });

  it('keeps the reference apart from a metadata key of the same name', () => {
    const ids = caseProperties({ externalRef: 'crm_77' }, 'acct_1001').map((p) => p.id);
    expect(ids).toEqual(['@reference', 'externalRef']);
  });

  it('is empty for a case opened in the console', () => {
    expect(caseProperties({}, null)).toEqual([]);
  });
});
