import { describe, expect, it } from 'vitest';
import {
  ICAO_SPECIMEN_MRZ_TD3,
  correctMrzOcr,
  mrzCheckDigit,
  parseZaIdNumber,
  validateMrz,
} from '../src/index.ts';

const [LINE1, LINE2] = ICAO_SPECIMEN_MRZ_TD3;
const NOW = new Date('2026-12-14T00:00:00Z');

describe('MRZ check digits', () => {
  it('match the ICAO 9303 worked example', () => {
    expect(mrzCheckDigit('L898902C3')).toBe(6);
    expect(mrzCheckDigit('740812')).toBe(2);
    expect(mrzCheckDigit('300415')).toBe(7);
  });
});

describe('correcting OCR of an MRZ', () => {
  it('leaves a correct read alone', () => {
    const fixed = correctMrzOcr([LINE1, LINE2]);
    expect(fixed).toEqual({ format: 'TD3', lines: [LINE1, LINE2], changes: 0 });
  });

  it('turns digits back into letters in letter-only fields and letters into digits in dates', () => {
    const read = [
      'P<UT0ERIKSS0N<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<',
      'L898902C36UT074O8122F3OO4157ZE184226B<<<<<16',
    ];
    const fixed = correctMrzOcr(read);
    expect(fixed?.lines).toEqual([LINE1, LINE2]);
    expect(validateMrz(fixed!.lines, NOW).checkDigitsValid).toBe(true);
  });

  it('fixes a look-alike in the document number only when exactly one swap satisfies its check digit', () => {
    const fixed = correctMrzOcr([LINE1, 'L8989O2C36UTO7408122F3004157ZE184226B<<<<<16']);
    expect(fixed?.lines[1]).toBe(LINE2);
  });

  it('restores filler OCR dropped from the end of the name line', () => {
    const fixed = correctMrzOcr([LINE1.slice(0, 40), LINE2]);
    expect(fixed?.lines[0]).toBe(LINE1);
  });

  it('gives up on a data line of the wrong length instead of guessing', () => {
    expect(correctMrzOcr([LINE1, LINE2.slice(0, 42)])).toBeNull();
    expect(correctMrzOcr([LINE1])).toBeNull();
  });

  it('leaves a document number no single swap can fix, so validation still fails', () => {
    const fixed = correctMrzOcr([LINE1, 'X898902C36UTO7408122F3004157ZE184226B<<<<<16']);
    expect(validateMrz(fixed!.lines, NOW).checkDigitsValid).toBe(false);
  });
});

describe('South African ID numbers', () => {
  const now = new Date('2026-12-14T00:00:00Z');

  it('reads the birth date, sex and citizenship from a valid number', () => {
    expect(parseZaIdNumber('8001015009087', now)).toEqual({
      valid: true,
      dateOfBirth: '1980-01-01',
      sex: 'M',
      citizenship: 'citizen',
      problems: [],
    });
  });

  it('refuses a wrong check digit, an impossible date and the wrong length', () => {
    expect(parseZaIdNumber('8001015009088', now).valid).toBe(false);
    expect(parseZaIdNumber('8002305009080', now).problems).toContain(
      'The first six digits are not a real date of birth.',
    );
    expect(parseZaIdNumber('80010150090', now).valid).toBe(false);
  });
});
