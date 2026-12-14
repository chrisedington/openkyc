import {
  countryCentroid,
  evaluateDeviceIpRisk,
  haversineDistanceKm,
  isPrivateOrLoopbackIp,
  parseUserAgent,
  type DeviceIpSnapshot,
} from '@openkyc/core';
import type { AdapterDescriptor, DeviceIpAdapter } from './contracts.ts';
import { safeFetch } from './http.ts';

export class BuiltinDeviceIpAdapter implements DeviceIpAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 'builtin-device-ip',
    family: 'device_ip',
    name: 'Built-in Device & IP Intelligence',
    description:
      'Parses browser/OS/headless signals, checks private/VPN/datacenter IPs, computes IP-to-ID distance, and flags duplicate fingerprints.',
    costTier: 'free',
    requiresCredentials: false,
  };

  private readonly geoLookupUrl?: string;
  private readonly fetchImpl?: typeof fetch;

  constructor(options: { geoLookupUrl?: string; fetchImpl?: typeof fetch } = {}) {
    this.geoLookupUrl = options.geoLookupUrl;
    this.fetchImpl = options.fetchImpl;
  }

  async analyze(input: {
    ipAddress: string;
    userAgent: string;
    fingerprintHash?: string;
    timezone?: string;
    language?: string;
    documentCountry?: string;
    addressCountry?: string;
    duplicateFingerprintCaseIds?: string[];
    duplicateIpCaseIds?: string[];
  }): Promise<DeviceIpSnapshot> {
    const ua = parseUserAgent(input.userAgent);
    const isPrivateIp = isPrivateOrLoopbackIp(input.ipAddress);

    let countryCode: string | undefined;
    let region: string | undefined;
    let city: string | undefined;
    let latitude: number | undefined;
    let longitude: number | undefined;
    let asn: string | undefined;
    let isp: string | undefined;
    let isVpnOrTor = false;
    let isDataCenter = false;

    let lookupFailed = false;
    if (!isPrivateIp && this.geoLookupUrl) {
      try {
        const url = this.geoLookupUrl.replace('{ip}', encodeURIComponent(input.ipAddress));
        const res = await safeFetch(url, { timeoutMs: 4_000, fetchImpl: this.fetchImpl });
        if (res.ok) {
          const data = JSON.parse(res.text) as Record<string, unknown>;
          countryCode =
            typeof data['country_code'] === 'string' ? data['country_code'].toUpperCase() : undefined;
          region = typeof data['region'] === 'string' ? data['region'] : undefined;
          city = typeof data['city'] === 'string' ? data['city'] : undefined;
          latitude = typeof data['latitude'] === 'number' ? data['latitude'] : undefined;
          longitude = typeof data['longitude'] === 'number' ? data['longitude'] : undefined;
          asn = typeof data['asn'] === 'string' ? data['asn'] : undefined;
          isp = typeof data['org'] === 'string' ? data['org'] : undefined;
          isVpnOrTor = Boolean(data['is_vpn'] || data['is_tor'] || data['is_proxy']);
          isDataCenter = Boolean(
            data['is_datacenter'] ||
            (isp && /(amazon|google cloud|digitalocean|hetzner|ovh|linode)/i.test(isp)),
          );
        } else {
          lookupFailed = true;
        }
      } catch {
        lookupFailed = true;
      }
    }

    const ipCoords =
      latitude !== undefined && longitude !== undefined
        ? { lat: latitude, lon: longitude }
        : countryCentroid(countryCode);
    const docCoords = countryCentroid(input.documentCountry);
    const addrCoords = countryCentroid(input.addressCountry);

    const distanceToDocumentKm = ipCoords && docCoords ? haversineDistanceKm(ipCoords, docCoords) : null;
    const distanceToAddressKm = ipCoords && addrCoords ? haversineDistanceKm(ipCoords, addrCoords) : null;

    const report = evaluateDeviceIpRisk({
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      browser: ua.browser,
      os: ua.os,
      deviceType: ua.deviceType,
      fingerprintHash: input.fingerprintHash,
      timezone: input.timezone,
      language: input.language,
      countryCode,
      region,
      city,
      latitude,
      longitude,
      asn,
      isp,
      isPrivateIp,
      isVpnOrTor,
      isDataCenter,
      isEmulatorOrHeadless: ua.isEmulatorOrHeadless,
      distanceToDocumentKm,
      distanceToAddressKm,
      duplicateFingerprintCaseIds: input.duplicateFingerprintCaseIds ?? [],
      duplicateIpCaseIds: input.duplicateIpCaseIds ?? [],
      capturedAt: new Date().toISOString(),
    });
    // A configured lookup that did not answer means VPN and location checks did not run.
    return lookupFailed
      ? {
          ...report,
          warnings: [
            ...report.warnings,
            'The IP lookup service did not answer, so VPN and location checks did not run.',
          ],
        }
      : report;
  }
}
