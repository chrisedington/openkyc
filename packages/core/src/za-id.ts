/**
 * South African identity numbers: 13 digits, YYMMDD SSSS C A Z. Birth date, then a sequence
 * number (0000–4999 female, 5000–9999 male), citizenship (0 citizen, 1 permanent resident), a
 * digit no longer used, and a Luhn check digit. Structure as published for the Smart ID card and
 * the green ID book; see https://en.wikipedia.org/wiki/South_African_identity_card.
 */
export interface ZaIdNumber {
  valid: boolean;
  /** ISO date, or null when the digits do not form a real date. */
  dateOfBirth: string | null;
  sex: 'F' | 'M' | null;
  citizenship: 'citizen' | 'permanent_resident' | null;
  problems: string[];
}

function luhnValid(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

export function parseZaIdNumber(value: string, now: Date = new Date()): ZaIdNumber {
  const digits = value.replace(/\s/g, '');
  if (!/^\d{13}$/.test(digits)) {
    return { valid: false, dateOfBirth: null, sex: null, citizenship: null, problems: ['Not 13 digits.'] };
  }
  const problems: string[] = [];
  const yy = Number(digits.slice(0, 2));
  const century = yy <= now.getUTCFullYear() % 100 ? 2000 : 1900;
  const iso = `${century + yy}-${digits.slice(2, 4)}-${digits.slice(4, 6)}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  const realDate = !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso;
  if (!realDate) problems.push('The first six digits are not a real date of birth.');
  const c = digits[10];
  if (c !== '0' && c !== '1') problems.push('The citizenship digit must be 0 or 1.');
  if (!luhnValid(digits)) problems.push('The check digit does not match.');
  return {
    valid: problems.length === 0,
    dateOfBirth: realDate ? iso : null,
    sex: Number(digits.slice(6, 10)) < 5000 ? 'F' : 'M',
    citizenship: c === '0' ? 'citizen' : c === '1' ? 'permanent_resident' : null,
    problems,
  };
}
