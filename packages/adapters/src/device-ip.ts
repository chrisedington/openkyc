import {
  distanceToCountryKm,
  evaluateDeviceIpRisk,
  isDataCentreNetwork,
  isPrivateOrLoopbackIp,
  parseUserAgent,
  type DeviceIpPlace,
  type DeviceIpSnapshot,
} from '@openkyc/core';
import type { AdapterDescriptor, DeviceIpAdapter, DeviceIpInput } from './contracts.ts';
import type { IpLocator } from './ip-location.ts';

/** Where an address is, from the locator; with none, the place is reported as not looked up. */
function placeAddress(ip: string, locator: IpLocator | undefined): DeviceIpPlace {
  if (isPrivateOrLoopbackIp(ip)) return { locationStatus: 'private' };
  // A process given no locator, like the worker, cannot say whether the server has a database.
  if (!locator) return {};
  const found = locator.locate(ip);
  if (found.status === 'unavailable') return { locationStatus: 'unavailable' };
  if (found.status === 'not_found') return { locationStatus: 'not_found', locationSource: found.source };
  const { network, ...place } = found.location;
  return { ...place, isp: network, locationStatus: 'found', locationSource: found.source };
}

export class BuiltinDeviceIpAdapter implements DeviceIpAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 'builtin-device-ip',
    family: 'device_ip',
    name: 'Built-in Device & IP Intelligence',
    description:
      'Parses browser, OS and headless signals, places the IP address with a database on this server, flags hosting networks, computes IP-to-ID distance, and flags duplicate fingerprints.',
    costTier: 'free',
    requiresCredentials: false,
  };

  private readonly locator?: IpLocator;

  constructor(options: { locator?: IpLocator } = {}) {
    this.locator = options.locator;
  }

  async analyze(input: DeviceIpInput): Promise<DeviceIpSnapshot> {
    const ua = parseUserAgent(input.userAgent);
    const isPrivateIp = isPrivateOrLoopbackIp(input.ipAddress);
    const place = input.placed ?? placeAddress(input.ipAddress, this.locator);
    const distanceToDocumentKm = distanceToCountryKm(place, input.documentCountry);
    const distanceToAddressKm = distanceToCountryKm(place, input.addressCountry);

    return evaluateDeviceIpRisk({
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      browser: ua.browser,
      os: ua.os,
      deviceType: ua.deviceType,
      fingerprintHash: input.fingerprintHash,
      timezone: input.timezone,
      language: input.language,
      ...place,
      isPrivateIp,
      // DB-IP's free databases say nothing about VPNs, proxies or Tor, and no other source is used.
      isVpnOrTor: false,
      vpnChecked: false,
      isDataCenter: isDataCentreNetwork(place.isp),
      isEmulatorOrHeadless: ua.isEmulatorOrHeadless,
      distanceToDocumentKm,
      distanceToAddressKm,
      duplicateFingerprintCaseIds: input.duplicateFingerprintCaseIds ?? [],
      duplicateIpCaseIds: input.duplicateIpCaseIds ?? [],
      capturedAt: new Date().toISOString(),
    });
  }
}
