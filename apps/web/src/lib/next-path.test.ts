import { describe, expect, it } from 'vitest';
import { safeNextPath } from './next-path.ts';

const ORIGIN = 'https://kyc.example.com';
const next = (raw: string | null) => safeNextPath(raw, ORIGIN);

describe('safeNextPath', () => {
  it('keeps a page on this site, with its query and fragment', () => {
    expect(next('/invite/inv_123')).toBe('/invite/inv_123');
    expect(next('/cases?queue=mine#top')).toBe('/cases?queue=mine#top');
  });

  it('falls back to the cases page when there is nothing to return to', () => {
    expect(next(null)).toBe('/cases');
    expect(next('')).toBe('/cases');
    expect(next('cases')).toBe('/cases');
  });

  it('never leaves the site, however the address is spelled', () => {
    for (const raw of [
      'https://evil.example/',
      '//evil.example/',
      '/\\evil.example/',
      '/.//evil.example/',
      '/\t/evil.example/',
      '/\n/evil.example/',
      'javascript:alert(1)',
    ]) {
      expect(next(raw), raw).toBe('/cases');
    }
  });
});
