import { describe, expect, it } from 'vitest';
import {
  CASE_STATES,
  CaseMetadataSchema,
  newReferenceCode,
  PUBLIC_CASE_STATUSES,
  publicCaseStatus,
  ReturnUrlSchema,
} from '../src/index.ts';

describe('case API helpers', () => {
  it('maps every case state to a public status', () => {
    for (const state of CASE_STATES) expect(PUBLIC_CASE_STATUSES).toContain(publicCaseStatus(state));
    expect(publicCaseStatus('awaiting_second_approval')).toBe('in_review');
    expect(publicCaseStatus('investigating')).toBe('processing');
  });

  it('makes readable reference codes from a large space', () => {
    expect(newReferenceCode('person')).toMatch(/^KYC-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(newReferenceCode('business', () => 0)).toBe('KYB-0000-0000');
    const codes = new Set(Array.from({ length: 2000 }, () => newReferenceCode('person')));
    expect(codes.size).toBe(2000);
  });

  it('accepts only https return addresses, or localhost for testing', () => {
    expect(ReturnUrlSchema.safeParse('https://shop.example.com/kyc/done?x=1').success).toBe(true);
    expect(ReturnUrlSchema.safeParse('http://localhost:3000/done').success).toBe(true);
    expect(ReturnUrlSchema.safeParse('http://shop.example.com/done').success).toBe(false);
    expect(ReturnUrlSchema.safeParse('javascript:alert(1)').success).toBe(false);
  });

  it('keeps metadata small and flat', () => {
    expect(CaseMetadataSchema.safeParse({ merchantId: 'm_123', tier: 2, test: false }).success).toBe(true);
    expect(CaseMetadataSchema.safeParse({ nested: { a: 1 } }).success).toBe(false);
    expect(CaseMetadataSchema.safeParse({ 'bad key!': 'x' }).success).toBe(false);
    const keys = (count: number, value: string | number) =>
      Object.fromEntries(Array.from({ length: count }, (_, i) => [`k${i}`, value]));
    expect(CaseMetadataSchema.safeParse(keys(50, 1)).success).toBe(true);
    expect(CaseMetadataSchema.safeParse(keys(51, 1)).success).toBe(false);
    expect(CaseMetadataSchema.safeParse(keys(16, 'x'.repeat(500))).success).toBe(true);
    expect(CaseMetadataSchema.safeParse(keys(17, 'x'.repeat(500))).success).toBe(false);
    // 8 KB means bytes: 16 values of 500 three-byte characters are about 24 KB.
    expect(CaseMetadataSchema.safeParse(keys(16, '漢'.repeat(500))).success).toBe(false);
  });
});
