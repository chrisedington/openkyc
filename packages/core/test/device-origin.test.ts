import { describe, expect, it } from 'vitest';
import {
  distanceToCountryKm,
  isDataCentreNetwork,
  placeOf,
  sessionOrigin,
  type DeviceIpSnapshot,
} from '../src/index.ts';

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

describe('measuring how far an address is from a country', () => {
  const perth = { countryCode: 'AU', latitude: -31.95, longitude: 115.86 };

  it('is none when the address is in that country, whichever way the country is written', () => {
    expect(distanceToCountryKm(perth, 'AU')).toBe(0);
    expect(distanceToCountryKm(perth, 'au')).toBe(0);
    expect(distanceToCountryKm(perth, 'AUS')).toBe(0);
    expect(distanceToCountryKm({ countryCode: 'DE' }, 'D')).toBe(0);
    expect(distanceToCountryKm({ countryCode: 'GB' }, 'UK')).toBe(0);
  });

  it('measures from the address to the middle of another country', () => {
    expect(distanceToCountryKm(perth, 'GB')).toBeGreaterThan(14_000);
    // An older report has only the address's country, so its middle stands in for the point.
    expect(distanceToCountryKm({ countryCode: 'US' }, 'GB')).toBeGreaterThan(6_000);
  });

  it('measures to the country that issued a document, as its zone writes it', () => {
    expect(distanceToCountryKm(perth, 'GBR')).toBe(distanceToCountryKm(perth, 'GB'));
    expect(
      distanceToCountryKm({ countryCode: 'GB', latitude: 51.5, longitude: -0.12 }, 'ZAF'),
    ).toBeGreaterThan(3_000);
  });

  it('is none for any country the address is in, listed or not', () => {
    expect(distanceToCountryKm({ countryCode: 'BR' }, 'BRA')).toBe(0);
  });

  it('is unknown when either country is not one it has a middle for', () => {
    expect(distanceToCountryKm(perth, 'UTO')).toBeNull();
    expect(distanceToCountryKm(perth, undefined)).toBeNull();
    expect(distanceToCountryKm({ countryCode: 'BR' }, 'GB')).toBeNull();
  });
});
