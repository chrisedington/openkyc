import { z } from 'zod';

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
  isDataCenter: z.boolean().default(false),
  isEmulatorOrHeadless: z.boolean().default(false),
  distanceToDocumentKm: z.number().nullable().default(null),
  distanceToAddressKm: z.number().nullable().default(null),
  duplicateFingerprintCaseIds: z.array(z.string()).default([]),
  duplicateIpCaseIds: z.array(z.string()).default([]),
  riskPoints: z.number().min(0).max(100).default(0),
  warnings: z.array(z.string()).default([]),
  capturedAt: z.string(),
});
export type DeviceIpSnapshot = z.infer<typeof DeviceIpSnapshotSchema>;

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

const COUNTRY_CENTROIDS: Record<string, { lat: number; lon: number }> = {
  GB: { lat: 54.0, lon: -2.0 },
  UK: { lat: 54.0, lon: -2.0 },
  US: { lat: 39.8, lon: -98.5 },
  NL: { lat: 52.1, lon: 5.3 },
  DE: { lat: 51.2, lon: 10.4 },
  FR: { lat: 46.2, lon: 2.2 },
  ES: { lat: 40.4, lon: -3.7 },
  IE: { lat: 53.4, lon: -8.2 },
  CA: { lat: 56.1, lon: -106.3 },
  AU: { lat: -25.3, lon: 133.8 },
  SG: { lat: 1.35, lon: 103.8 },
  ZA: { lat: -30.6, lon: 22.9 },
  NG: { lat: 9.1, lon: 8.7 },
  CH: { lat: 46.8, lon: 8.2 },
};

export function countryCentroid(code: string | undefined): { lat: number; lon: number } | null {
  if (!code) return null;
  return COUNTRY_CENTROIDS[code.toUpperCase()] ?? null;
}

export function evaluateDeviceIpRisk(
  snapshot: Omit<DeviceIpSnapshot, 'riskPoints' | 'warnings'>,
): DeviceIpSnapshot {
  const warnings: string[] = [];
  let riskPoints = 0;

  if (snapshot.isVpnOrTor) {
    riskPoints += 20;
    warnings.push('Connection originates from a VPN, proxy, or Tor exit node.');
  }
  if (snapshot.isDataCenter) {
    riskPoints += 15;
    warnings.push('IP address belongs to a cloud hosting or data centre ASN.');
  }
  if (snapshot.isEmulatorOrHeadless) {
    riskPoints += 25;
    warnings.push('Automated or headless browser runtime detected.');
  }
  if (snapshot.distanceToDocumentKm !== null && snapshot.distanceToDocumentKm > 3000) {
    riskPoints += 10;
    warnings.push(`IP location is ~${snapshot.distanceToDocumentKm} km from document issuing country.`);
  }
  if (snapshot.distanceToAddressKm !== null && snapshot.distanceToAddressKm > 1500) {
    riskPoints += 12;
    warnings.push(`IP location is ~${snapshot.distanceToAddressKm} km from declared residential address.`);
  }
  if (snapshot.duplicateFingerprintCaseIds.length > 0) {
    riskPoints += 18;
    warnings.push(
      `Device fingerprint seen on ${snapshot.duplicateFingerprintCaseIds.length} other case(s) in this tenant.`,
    );
  }
  if (!snapshot.isPrivateIp && snapshot.duplicateIpCaseIds.length >= 3) {
    riskPoints += 10;
    warnings.push(`Public IP seen across ${snapshot.duplicateIpCaseIds.length} other cases.`);
  }

  return {
    ...snapshot,
    riskPoints: Math.min(100, riskPoints),
    warnings,
  };
}
