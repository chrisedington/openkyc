import { describe, expect, it } from 'vitest';
import {
  CHECK_REASON_CODES,
  CHECK_REASON_LABELS,
  CheckResultSchema,
  deviceIpReasonCodes,
  evaluateDeviceIpRisk,
  isCheckReasonCode,
  PersonProfileSchema,
  sortReasonCodes,
} from '../src/index.ts';
import * as browser from '../src/browser.ts';

describe('check reason codes', () => {
  it('names every code in SCREAMING_SNAKE_CASE with a one-sentence message', () => {
    for (const [code, message] of Object.entries(CHECK_REASON_CODES)) {
      expect(code).toMatch(/^[A-Z]+(_[A-Z]+)*$/);
      expect(message.trim().length, code).toBeGreaterThan(0);
      expect(message, code).toMatch(/^[A-Z].*\.$/);
    }
  });

  it('gives every code a label short enough for a queue row', () => {
    for (const code of Object.keys(CHECK_REASON_CODES)) {
      const label = CHECK_REASON_LABELS[code as keyof typeof CHECK_REASON_LABELS];
      expect(label, code).toMatch(/^[A-Z]/);
      expect(label.length, code).toBeLessThanOrEqual(24);
    }
  });

  it('sorts codes serious first, each once', () => {
    expect(
      sortReasonCodes(['PROOF_OF_ADDRESS_NOT_READ', 'FACE_MISMATCH', 'FACE_MISMATCH', 'DOCUMENT_SPECIMEN']),
    ).toEqual(['DOCUMENT_SPECIMEN', 'FACE_MISMATCH', 'PROOF_OF_ADDRESS_NOT_READ']);
  });

  it('is available to browser code', () => {
    expect(browser.CHECK_REASON_LABELS).toBe(CHECK_REASON_LABELS);
    expect(browser.CHECK_REASON_CODES).toBe(CHECK_REASON_CODES);
    expect(browser.isCheckReasonCode('DOCUMENT_EXPIRED')).toBe(true);
  });

  it('recognises codes and nothing else', () => {
    expect(isCheckReasonCode('DOCUMENT_EXPIRED')).toBe(true);
    expect(isCheckReasonCode(CHECK_REASON_CODES.DOCUMENT_EXPIRED)).toBe(false);
    expect(isCheckReasonCode('document_expired')).toBe(false);
    expect(isCheckReasonCode('toString')).toBe(false);
    expect(isCheckReasonCode(undefined)).toBe(false);
    expect(isCheckReasonCode(42)).toBe(false);
  });

  it('defaults a check result to no codes and rejects unknown ones', () => {
    const check = {
      id: 'chk_1',
      kind: 'id_document',
      label: 'Identity document',
      status: 'review',
      detail: 'Expired.',
    };
    expect(CheckResultSchema.parse(check).reasonCodes).toEqual([]);
    expect(CheckResultSchema.parse({ ...check, reasonCodes: ['DOCUMENT_EXPIRED'] }).reasonCodes).toEqual([
      'DOCUMENT_EXPIRED',
    ]);
    expect(CheckResultSchema.safeParse({ ...check, reasonCodes: ['NOT_A_CODE'] }).success).toBe(false);
    expect(
      CheckResultSchema.safeParse({ ...check, reasonCodes: [CHECK_REASON_CODES.DOCUMENT_EXPIRED] }).success,
    ).toBe(false);
  });
});

describe('the expected document country', () => {
  it('is an ICAO alpha-3 code', () => {
    const person = { fullName: 'Anna Maria Eriksson' };
    expect(PersonProfileSchema.safeParse({ ...person, idCountry: 'UTO' }).success).toBe(true);
    for (const idCountry of ['uto', 'GB', 'UTOP']) {
      expect(PersonProfileSchema.safeParse({ ...person, idCountry }).success, idCountry).toBe(false);
    }
  });
});

describe('device and IP reason codes', () => {
  const clean = {
    ipAddress: '198.51.100.42',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130.0.0.0 Safari/537.36',
    browser: 'Chrome',
    os: 'macOS',
    deviceType: 'desktop' as const,
    isPrivateIp: false,
    isVpnOrTor: false,
    isDataCenter: false,
    isEmulatorOrHeadless: false,
    distanceToDocumentKm: null,
    distanceToAddressKm: null,
    duplicateFingerprintCaseIds: [],
    duplicateIpCaseIds: [],
    capturedAt: '2026-12-14T12:00:00Z',
  };

  it('gives one code per finding, and none for a clean session', () => {
    expect(deviceIpReasonCodes(evaluateDeviceIpRisk(clean))).toEqual([]);
    const report = evaluateDeviceIpRisk({
      ...clean,
      isVpnOrTor: true,
      isDataCenter: true,
      isEmulatorOrHeadless: true,
      distanceToDocumentKm: 5600,
      distanceToAddressKm: 2000,
      duplicateFingerprintCaseIds: ['case_other'],
      duplicateIpCaseIds: ['case_a', 'case_b', 'case_c'],
      ipLookupFailed: true,
    });
    expect(deviceIpReasonCodes(report)).toEqual([
      'IP_VPN_OR_PROXY',
      'IP_DATA_CENTER',
      'AUTOMATED_BROWSER',
      'IP_FAR_FROM_DOCUMENT_COUNTRY',
      'IP_FAR_FROM_ADDRESS',
      'DEVICE_SEEN_ON_OTHER_CASES',
      'IP_SEEN_ON_OTHER_CASES',
      'PROVIDER_UNREACHABLE',
    ]);
    expect(report.warnings).toHaveLength(8);
  });

  it('still gives a code for a warning only another adapter understands', () => {
    const report = { ...evaluateDeviceIpRisk(clean), warnings: ['Unusual keyboard layout.'] };
    expect(deviceIpReasonCodes(report)).toEqual(['DEVICE_IP_SIGNAL_FLAGGED']);
  });
});
