import { describe, expect, it } from 'vitest';
import type { DeviceIpSnapshot } from '@openkyc/core/browser';
import { countryName, distanceText, networkText, placeText } from './device-place.ts';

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

describe('wording where an applicant connected from', () => {
  it('names the city, region and country, and credits DB-IP', () => {
    expect(
      placeText(
        report({
          locationStatus: 'found',
          city: 'Cape Town',
          region: 'Western Cape',
          countryCode: 'ZA',
          locationSource: 'DB-IP Lite 2026-12',
        }),
      ),
    ).toEqual({ headline: 'Cape Town, Western Cape, South Africa', creditDbIp: true, known: true });
  });

  it('says why there is no place, for each reason, and credits DB-IP only for its own answers', () => {
    const cases = [
      [{ locationStatus: 'private', isPrivateIp: true }, 'Private network', false],
      [{ locationStatus: 'not_found', locationSource: 'DB-IP Lite 2026-12' }, 'Not in the IP database', true],
      [{ locationStatus: 'unavailable' }, 'Not looked up', false],
      [{}, 'Not looked up', false],
    ] as const;
    for (const [over, headline, creditDbIp] of cases) {
      const text = placeText(report(over));
      expect([text.headline, text.creditDbIp, text.known]).toEqual([headline, creditDbIp, false]);
      expect(text.note).toBeTruthy();
    }
    expect(placeText(report({ locationStatus: 'unavailable' })).command).toBe('pnpm ip-data:fetch');
  });

  it('keeps a code no country has, and names who runs the network', () => {
    expect(countryName('ZZZ')).toBe('ZZZ');
    expect(networkText(report({ isp: 'Utopia Mobile' }))).toBe('Utopia Mobile');
    expect(networkText(report({ isPrivateIp: true }))).toBe('Private or local network');
    expect(networkText(report({ locationStatus: 'found' }))).toBe('Network owner unknown');
    expect(networkText(report({}))).toBe('Network not looked up');
  });

  it('says an address in the same country is in it, rather than 0 km away', () => {
    expect([distanceText(0), distanceText(8348), distanceText(null)]).toEqual([
      'Same country',
      `${(8348).toLocaleString()} km`,
      '—',
    ]);
  });
});
