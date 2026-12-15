import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BRAND_COLOR,
  MIN_BRAND_CONTRAST,
  brandColorContrast,
  contrastRatio,
  normalizeHexColor,
  textColorOn,
} from '../src/branding.ts';

describe('brand colours', () => {
  it('reads hex codes in the usual spellings, and nothing else', () => {
    expect(normalizeHexColor('#0e7a6d')).toBe('#0E7A6D');
    expect(normalizeHexColor('1d4ed8')).toBe('#1D4ED8');
    expect(normalizeHexColor(' #abc ')).toBe('#AABBCC');
    for (const bad of ['teal', '#12345', '#1234567', 'rgb(0,0,0)', ''])
      expect(normalizeHexColor(bad), bad).toBeNull();
  });

  it('measures contrast as WCAG does', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBe(1);
    expect(contrastRatio('#767676', '#FFFFFF')).toBeCloseTo(4.54, 2);
  });

  it('accepts the default colour and refuses a pale one on the white page', () => {
    expect(brandColorContrast(DEFAULT_BRAND_COLOR)).toBeGreaterThanOrEqual(MIN_BRAND_CONTRAST);
    expect(brandColorContrast('#FDE68A')).toBeLessThan(MIN_BRAND_CONTRAST);
  });

  it('writes white on dark colours and ink on light ones', () => {
    expect(textColorOn('#1D4ED8')).toBe('#FFFFFF');
    expect(textColorOn('#FDE68A')).toBe('#0B1215');
  });
});
