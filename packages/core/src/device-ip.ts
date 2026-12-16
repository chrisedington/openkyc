import { z } from 'zod';
import type { CheckReasonCode } from './reason-codes.ts';

export const DeviceIpSnapshotSchema = z.object({
  ipAddress: z.string(),
  userAgent: z.string(),
  browser: z.string(),
  os: z.string(),
  deviceType: z.enum(['desktop', 'mobile', 'tablet', 'bot', 'unknown']),
  fingerprintHash: z.string().optional(),
  timezone: z.string().optional(),
  language: z.string().optional(),
  countryCode: z.string().optional(),
  region: z.string().optional(),
  city: z.string().optional(),
  latitude: z.number().optional(),
  longitude: z.number().optional(),
  asn: z.string().optional(),
  isp: z.string().optional(),
  isPrivateIp: z.boolean().default(false),
  isVpnOrTor: z.boolean().default(false),
  /** Whether any source of VPN, proxy and Tor addresses was asked. When false, isVpnOrTor says nothing. */
  vpnChecked: z.boolean().optional(),
  isDataCenter: z.boolean().default(false),
  isEmulatorOrHeadless: z.boolean().default(false),
  distanceToDocumentKm: z.number().nullable().default(null),
  distanceToAddressKm: z.number().nullable().default(null),
  duplicateFingerprintCaseIds: z.array(z.string()).default([]),
  duplicateIpCaseIds: z.array(z.string()).default([]),
  /** Whether the address was placed: absent on reports taken before addresses were looked up. */
  locationStatus: z.enum(['found', 'not_found', 'private', 'unavailable']).optional(),
  /** The database that placed it, which a page showing the place must credit. */
  locationSource: z.string().optional(),
  riskPoints: z.number().min(0).max(100).default(0),
  warnings: z.array(z.string()).default([]),
  capturedAt: z.string(),
});
export type DeviceIpSnapshot = z.infer<typeof DeviceIpSnapshotSchema>;

/** Where an address was placed, kept from the first lookup so a later run agrees with it. */
export type DeviceIpPlace = Pick<
  DeviceIpSnapshot,
  | 'countryCode'
  | 'region'
  | 'city'
  | 'latitude'
  | 'longitude'
  | 'asn'
  | 'isp'
  | 'locationStatus'
  | 'locationSource'
>;

export function placeOf(report: DeviceIpSnapshot): DeviceIpPlace {
  const { countryCode, region, city, latitude, longitude, asn, isp, locationStatus, locationSource } = report;
  return { countryCode, region, city, latitude, longitude, asn, isp, locationStatus, locationSource };
}

/** Networks run by hosting companies, where a person applying from home or a phone rarely is. */
const DATA_CENTRE_NETWORK =
  /\b(amazon|google cloud|google llc|digitalocean|hetzner|ovh|linode|akamai connected cloud|vultr|choopa|contabo|scaleway|oracle cloud)\b/i;

export const isDataCentreNetwork = (network: string | undefined): boolean =>
  network !== undefined && DATA_CENTRE_NETWORK.test(network);

export function parseUserAgent(ua: string): {
  browser: string;
  os: string;
  deviceType: 'desktop' | 'mobile' | 'tablet' | 'bot' | 'unknown';
  isEmulatorOrHeadless: boolean;
} {
  const lower = ua.toLowerCase();
  const isEmulatorOrHeadless = /headlesschrome|phantomjs|puppeteer|selenium|webdriver|playwright/.test(lower);

  let browser = 'Unknown';
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/firefox\//i.test(ua)) browser = 'Firefox';
  else if (/chrome\//i.test(ua) && !/chromium/i.test(ua)) browser = 'Chrome';
  else if (/safari\//i.test(ua) && !/chrome/i.test(ua)) browser = 'Safari';
  else if (/curl|wget|python-requests/i.test(ua)) browser = 'HTTP Client';

  let os = 'Unknown';
  if (/iphone|ipad|ipod/i.test(ua)) os = 'iOS';
  else if (/android/i.test(ua)) os = 'Android';
  else if (/mac os x|macintosh/i.test(ua)) os = 'macOS';
  else if (/windows nt/i.test(ua)) os = 'Windows';
  else if (/linux/i.test(ua)) os = 'Linux';

  let deviceType: 'desktop' | 'mobile' | 'tablet' | 'bot' | 'unknown' = 'unknown';
  if (isEmulatorOrHeadless || /bot|crawler|spider/i.test(lower)) deviceType = 'bot';
  else if (/ipad|tablet/i.test(lower)) deviceType = 'tablet';
  else if (/iphone|mobile|android/i.test(lower)) deviceType = 'mobile';
  else if (os !== 'Unknown') deviceType = 'desktop';

  return { browser, os, deviceType, isEmulatorOrHeadless };
}

export function isPrivateOrLoopbackIp(ip: string): boolean {
  const trimmed = ip.trim().replace(/^::ffff:/i, '');
  if (
    trimmed === '::1' ||
    trimmed === 'localhost' ||
    trimmed.startsWith('127.') ||
    trimmed.startsWith('10.') ||
    trimmed.startsWith('192.168.') ||
    trimmed.startsWith('169.254.') ||
    trimmed.startsWith('0.') ||
    trimmed.toLowerCase().startsWith('fc') ||
    trimmed.toLowerCase().startsWith('fd') ||
    trimmed.toLowerCase().startsWith('fe80:')
  ) {
    return true;
  }
  const match172 = /^172\.(\d{1,3})\./.exec(trimmed);
  if (match172) {
    const second = Number.parseInt(match172[1] ?? '0', 10);
    if (second >= 16 && second <= 31) return true;
  }
  const match100 = /^100\.(\d{1,3})\./.exec(trimmed);
  if (match100) {
    const second = Number.parseInt(match100[1] ?? '0', 10);
    if (second >= 64 && second <= 127) return true;
  }
  return false;
}

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceKm(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLon * sinLon;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

type Point = { lat: number; lon: number };

/** Keyed by alpha-2. A document's zone names its country in alpha-3, so each also has that code. */
const COUNTRIES: Record<string, Point & { alpha3: string }> = {
  GB: { alpha3: 'GBR', lat: 54.0, lon: -2.0 },
  US: { alpha3: 'USA', lat: 39.8, lon: -98.5 },
  NL: { alpha3: 'NLD', lat: 52.1, lon: 5.3 },
  DE: { alpha3: 'DEU', lat: 51.2, lon: 10.4 },
  FR: { alpha3: 'FRA', lat: 46.2, lon: 2.2 },
  ES: { alpha3: 'ESP', lat: 40.4, lon: -3.7 },
  IE: { alpha3: 'IRL', lat: 53.4, lon: -8.2 },
  CA: { alpha3: 'CAN', lat: 56.1, lon: -106.3 },
  AU: { alpha3: 'AUS', lat: -25.3, lon: 133.8 },
  SG: { alpha3: 'SGP', lat: 1.35, lon: 103.8 },
  ZA: { alpha3: 'ZAF', lat: -30.6, lon: 22.9 },
  NG: { alpha3: 'NGA', lat: 9.1, lon: 8.7 },
  CH: { alpha3: 'CHE', lat: 46.8, lon: 8.2 },
};

/** The alpha-2 code for a country written as alpha-2, alpha-3 or the common UK, if it is listed. */
function listedCountry(code: string | undefined): string | null {
  if (!code) return null;
  const upper = code.toUpperCase();
  if (upper === 'UK') return 'GB';
  if (upper in COUNTRIES) return upper;
  return Object.keys(COUNTRIES).find((key) => COUNTRIES[key]?.alpha3 === upper) ?? null;
}

/**
 * How far the IP address is from a country: none when it is in that country, else from the
 * address's point (or its country's middle) to the middle of the other. Null when either is unknown.
 * The other side is only ever known as a country, so a person in Perth with an Australian address
 * is 0 km away, not the 1,900 km from Perth to the middle of Australia.
 */
export function distanceToCountryKm(
  ip: { countryCode?: string; latitude?: number; longitude?: number },
  country: string | undefined,
): number | null {
  const other = listedCountry(country);
  const target = other ? COUNTRIES[other] : undefined;
  if (!other || !target) return null;
  const ipCountry = listedCountry(ip.countryCode) ?? ip.countryCode?.toUpperCase();
  if (ipCountry === other) return 0;
  const from: Point | undefined =
    ip.latitude !== undefined && ip.longitude !== undefined
      ? { lat: ip.latitude, lon: ip.longitude }
      : ipCountry
        ? COUNTRIES[ipCountry]
        : undefined;
  return from ? haversineDistanceKm(from, target) : null;
}

type DeviceIpSignals = Omit<DeviceIpSnapshot, 'riskPoints' | 'warnings'>;

/** Every device and IP finding: what it costs, what a person reads, and what an API client reads. */
const DEVICE_IP_RULES: ReadonlyArray<{
  code: CheckReasonCode;
  riskPoints: number;
  applies: (s: DeviceIpSignals) => boolean;
  warning: (s: DeviceIpSignals) => string;
}> = [
  {
    code: 'IP_VPN_OR_PROXY',
    riskPoints: 20,
    applies: (s) => s.isVpnOrTor,
    warning: () => 'Connection originates from a VPN, proxy, or Tor exit node.',
  },
  {
    code: 'IP_DATA_CENTER',
    riskPoints: 15,
    applies: (s) => s.isDataCenter,
    warning: () => 'IP address belongs to a cloud hosting or data centre ASN.',
  },
  {
    code: 'AUTOMATED_BROWSER',
    riskPoints: 25,
    applies: (s) => s.isEmulatorOrHeadless,
    warning: () => 'Automated or headless browser runtime detected.',
  },
  {
    code: 'IP_FAR_FROM_DOCUMENT_COUNTRY',
    riskPoints: 10,
    applies: (s) => s.distanceToDocumentKm !== null && s.distanceToDocumentKm > 3000,
    warning: (s) => `IP location is ~${s.distanceToDocumentKm} km from document issuing country.`,
  },
  {
    code: 'IP_FAR_FROM_ADDRESS',
    riskPoints: 12,
    applies: (s) => s.distanceToAddressKm !== null && s.distanceToAddressKm > 1500,
    warning: (s) => `IP location is ~${s.distanceToAddressKm} km from declared residential address.`,
  },
  {
    code: 'DEVICE_SEEN_ON_OTHER_CASES',
    riskPoints: 18,
    applies: (s) => s.duplicateFingerprintCaseIds.length > 0,
    warning: (s) =>
      `Device fingerprint seen on ${s.duplicateFingerprintCaseIds.length} other case(s) in this tenant.`,
  },
  {
    code: 'IP_SEEN_ON_OTHER_CASES',
    riskPoints: 10,
    applies: (s) => !s.isPrivateIp && s.duplicateIpCaseIds.length >= 3,
    warning: (s) => `Public IP seen across ${s.duplicateIpCaseIds.length} other cases.`,
  },
];

/** Where a session came from, in the few words a check's one-line summary has room for. */
export function sessionOrigin(report: DeviceIpSnapshot): string {
  switch (report.locationStatus) {
    case 'found': {
      const where = [report.city, report.countryCode].filter(Boolean).join(', ');
      return where ? `IP in ${where}` : 'IP located';
    }
    case 'private':
      return 'private network';
    case 'not_found':
      return 'IP not in the location database';
    default:
      return 'IP not located';
  }
}

export function evaluateDeviceIpRisk(snapshot: DeviceIpSignals): DeviceIpSnapshot {
  const found = DEVICE_IP_RULES.filter((rule) => rule.applies(snapshot));
  return {
    ...snapshot,
    riskPoints: Math.min(
      100,
      found.reduce((sum, rule) => sum + rule.riskPoints, 0),
    ),
    warnings: found.map((rule) => rule.warning(snapshot)),
  };
}

/**
 * The reason codes for a device and IP report. A report from another adapter may carry warnings
 * no rule here explains; those still get a code, so a flagged report never has none.
 */
export function deviceIpReasonCodes(report: DeviceIpSnapshot): CheckReasonCode[] {
  const codes = DEVICE_IP_RULES.filter((rule) => rule.applies(report)).map((rule) => rule.code);
  return codes.length === 0 && report.warnings.length > 0 ? ['DEVICE_IP_SIGNAL_FLAGGED'] : codes;
}
