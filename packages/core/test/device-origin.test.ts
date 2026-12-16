import { describe, expect, it } from 'vitest';
import { isDataCentreNetwork, placeOf, sessionOrigin, type DeviceIpSnapshot } from '../src/index.ts';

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

describe('where a session came from', () => {
  it('says where the address is, and never calls an unlooked network clean', () => {
    expect(sessionOrigin(report({ locationStatus: 'found', city: 'Cape Town', countryCode: 'ZA' }))).toBe(
      'IP in Cape Town, ZA',
    );
    expect(sessionOrigin(report({ locationStatus: 'private' }))).toBe('private network');
    expect(sessionOrigin(report({ locationStatus: 'not_found' }))).toBe('IP not in the location database');
    expect(sessionOrigin(report({ locationStatus: 'unavailable' }))).toBe('IP not located');
    expect(sessionOrigin(report({}))).toBe('IP not located');
  });

  it('keeps only the place when carrying it to a later run', () => {
    const place = placeOf(
      report({ locationStatus: 'found', countryCode: 'ZA', isp: 'Utopia Mobile', riskPoints: 15 }),
    );
    expect(place).toMatchObject({ locationStatus: 'found', countryCode: 'ZA', isp: 'Utopia Mobile' });
    expect(Object.keys(place)).not.toContain('riskPoints');
  });

  it('knows hosting networks by name, and not a home or mobile one', () => {
    for (const network of [
      'Amazon.com, Inc.',
      'Hetzner Online GmbH',
      'Akamai Connected Cloud',
      'Google LLC',
    ]) {
      expect([network, isDataCentreNetwork(network)]).toEqual([network, true]);
    }
    for (const network of ['Utopia Mobile', 'Vodacom', undefined]) {
      expect([network, isDataCentreNetwork(network)]).toEqual([network, false]);
    }
  });
});
