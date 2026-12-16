import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { BuiltinDeviceIpAdapter } from '../src/device-ip.ts';
import { isAbsolute, resolve } from 'node:path';
import {
  ipDataDir,
  localIpLocator,
  locationFromRecords,
  sourceLabel,
  type IpLocator,
  type IpLookup,
} from '../src/ip-location.ts';

// The records DB-IP Lite (CC BY 4.0, December 2026) holds for 1.1.1.1, a public DNS resolver,
// cut to the fields that are read plus one that is not.
const CITY_RECORD = {
  city: { names: { en: 'Sydney' } },
  continent: { code: 'OC', names: { en: 'Oceania' } },
  country: { iso_code: 'AU', names: { en: 'Australia' } },
  location: { latitude: -33.8688, longitude: 151.209 },
  subdivisions: [{ names: { en: 'New South Wales' } }],
};
const ASN_RECORD = { autonomous_system_number: 13335, autonomous_system_organization: 'Cloudflare, Inc.' };

const SAFARI_ON_IOS =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/** A locator that answers from a table and remembers what it was asked. */
function fakeLocator(answers: Record<string, IpLookup>): IpLocator & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    locate(ip) {
      asked.push(ip);
      return answers[ip] ?? { status: 'not_found', source: 'DB-IP Lite 2026-12' };
    },
  };
}

/** What the locator answers for an address it places in Cape Town on the given network. */
const found = (network: string): IpLookup => ({
  status: 'found',
  location: {
    countryCode: 'ZA',
    city: 'Cape Town',
    latitude: -33.92,
    longitude: 18.42,
    asn: 'AS0',
    network,
  },
  source: 'DB-IP Lite 2026-12',
});

describe('reading where an address is', () => {
  it('reads the place and the network from the two databases', () => {
    expect(locationFromRecords(CITY_RECORD, ASN_RECORD)).toEqual({
      countryCode: 'AU',
      region: 'New South Wales',
      city: 'Sydney',
      latitude: -33.8688,
      longitude: 151.209,
      asn: 'AS13335',
      network: 'Cloudflare, Inc.',
    });
  });

  it('knows nothing of an address neither database holds', () => {
    expect(locationFromRecords(null, null)).toBeNull();
  });

  it('leaves out a record of a shape it does not know, and keeps the other', () => {
    expect(locationFromRecords({ location: { latitude: 'south' } }, ASN_RECORD)).toEqual({
      asn: 'AS13335',
      network: 'Cloudflare, Inc.',
    });
  });

  it('finds the databases in one place for the server and the fetch script', () => {
    const fallback = ipDataDir({});
    expect(fallback.endsWith('/packages/adapters/ip-data')).toBe(true);
    const root = resolve(fallback, '../../..');
    expect(ipDataDir({ OPENKYC_IP_DATA_DIR: 'ip-data' })).toBe(resolve(root, 'ip-data'));
    expect(ipDataDir({ OPENKYC_IP_DATA_DIR: '/srv/ip-data' })).toBe('/srv/ip-data');
    expect(isAbsolute(ipDataDir({ OPENKYC_IP_DATA_DIR: './data' }))).toBe(true);
  });

  it('names each edition when the two databases are from different months', () => {
    expect(sourceLabel('2026-12', '2026-12')).toBe('DB-IP Lite 2026-12');
    expect(sourceLabel('2026-12', '2026-11')).toBe('DB-IP Lite 2026-12 (City), 2026-11 (ASN)');
    expect(sourceLabel('', '')).toBe('DB-IP Lite');
  });

  it('says every lookup is unavailable when the databases are not installed', () => {
    const locator = localIpLocator(join(tmpdir(), 'openkyc-no-ip-data'));
    expect(locator.open()).toBeNull();
    expect(locator.locate('203.0.113.9')).toEqual({ status: 'unavailable' });
  });
});

describe('placing the applicant’s address', () => {
  it('records the place, the network and the database that said so', async () => {
    const locator = fakeLocator({ '203.0.113.9': found('Utopia Mobile') });
    const report = await new BuiltinDeviceIpAdapter({ locator }).analyze({
      ipAddress: '203.0.113.9',
      userAgent: SAFARI_ON_IOS,
      documentCountry: 'ZA',
    });
    expect(report).toMatchObject({
      countryCode: 'ZA',
      city: 'Cape Town',
      isp: 'Utopia Mobile',
      locationStatus: 'found',
      locationSource: 'DB-IP Lite 2026-12',
      isDataCenter: false,
      isVpnOrTor: false,
      vpnChecked: false,
    });
    expect(report.distanceToDocumentKm).toBeLessThan(1500);
    expect(report.warnings).toEqual([]);
  });

  it('flags an address on a hosting company’s network', async () => {
    const locator = fakeLocator({ '198.51.100.7': found('Hetzner Online GmbH') });
    const report = await new BuiltinDeviceIpAdapter({ locator }).analyze({
      ipAddress: '198.51.100.7',
      userAgent: SAFARI_ON_IOS,
    });
    expect(report.isDataCenter).toBe(true);
    expect(report.warnings.join(' ')).toMatch(/data centre/);
  });

  it('does not look up a private address', async () => {
    const locator = fakeLocator({});
    const report = await new BuiltinDeviceIpAdapter({ locator }).analyze({
      ipAddress: '192.168.1.20',
      userAgent: SAFARI_ON_IOS,
    });
    expect(report.locationStatus).toBe('private');
    expect(locator.asked).toEqual([]);
  });

  it('reuses the place found when the applicant submitted', async () => {
    const locator = fakeLocator({ '203.0.113.9': found('Utopia Mobile') });
    const report = await new BuiltinDeviceIpAdapter({ locator }).analyze({
      ipAddress: '203.0.113.9',
      userAgent: SAFARI_ON_IOS,
      placed: { countryCode: 'UT', locationStatus: 'found', locationSource: 'DB-IP Lite 2026-11' },
    });
    expect(report).toMatchObject({ countryCode: 'UT', locationSource: 'DB-IP Lite 2026-11' });
    expect(locator.asked).toEqual([]);
  });

  it('says so when an address is not in the database, or there is no database', async () => {
    const notFound = await new BuiltinDeviceIpAdapter({ locator: fakeLocator({}) }).analyze({
      ipAddress: '203.0.113.50',
      userAgent: SAFARI_ON_IOS,
    });
    expect(notFound).toMatchObject({ locationStatus: 'not_found', locationSource: 'DB-IP Lite 2026-12' });
    const noDatabase = await new BuiltinDeviceIpAdapter({
      locator: localIpLocator(join(tmpdir(), 'openkyc-no-ip-data')),
    }).analyze({ ipAddress: '203.0.113.50', userAgent: SAFARI_ON_IOS });
    expect(noDatabase.locationStatus).toBe('unavailable');
    expect(noDatabase.countryCode).toBeUndefined();
  });

  it('says nothing of the database when it was given no locator, as in the worker', async () => {
    const report = await new BuiltinDeviceIpAdapter().analyze({
      ipAddress: '203.0.113.50',
      userAgent: SAFARI_ON_IOS,
    });
    expect(report.locationStatus).toBeUndefined();
  });

  it('measures no distance to the address in its own country, and flags a document from far away', async () => {
    const locator = fakeLocator({ '203.0.113.9': found('Utopia Mobile') });
    const report = await new BuiltinDeviceIpAdapter({ locator }).analyze({
      ipAddress: '203.0.113.9',
      userAgent: SAFARI_ON_IOS,
      addressCountry: 'ZA',
      documentCountry: 'GBR',
    });
    expect(report.distanceToAddressKm).toBe(0);
    expect(report.distanceToDocumentKm).toBeGreaterThan(9000);
    expect(report.warnings).toEqual([
      'IP location is ~' + report.distanceToDocumentKm + ' km from document issuing country.',
    ]);
  });
});
