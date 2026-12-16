import { describe, expect, it } from 'vitest';
import type { DeviceIpSnapshot } from '@openkyc/core';
import { shownDeviceReport } from './case-records.ts';

const report = (over: Partial<DeviceIpSnapshot>): DeviceIpSnapshot => ({
  ipAddress: '203.0.113.9',
  userAgent: 'Safari',
  browser: 'Safari',
  os: 'iOS',
  deviceType: 'mobile',
  isPrivateIp: false,
  isVpnOrTor: false,
  isDataCenter: false,
  isEmulatorOrHeadless: false,
  distanceToDocumentKm: null,
  distanceToAddressKm: null,
  duplicateFingerprintCaseIds: [],
  duplicateIpCaseIds: [],
  riskPoints: 0,
  warnings: [],
  capturedAt: '2026-12-16T09:00:00Z',
  ...over,
});
const check = (kind: string, data: Record<string, unknown>) => ({ kind, data });

describe('the device report a reviewer reads', () => {
  const submitted = report({ locationStatus: 'found', countryCode: 'ZA' });

  it('is the investigation’s, which measured the distances, once a run has happened', () => {
    const investigated = report({ locationStatus: 'found', countryCode: 'ZA', distanceToDocumentKm: 12 });
    const shown = shownDeviceReport([check('device_ip', { report: investigated })], submitted);
    expect(shown?.distanceToDocumentKm).toBe(12);
  });

  it('is the one taken at submission before any run, or when a run left none', () => {
    expect(shownDeviceReport([], submitted)).toEqual(submitted);
    expect(shownDeviceReport([check('device_ip', {})], submitted)).toEqual(submitted);
    expect(shownDeviceReport([check('screening', { report: 'x' })], undefined)).toBeNull();
  });
});
