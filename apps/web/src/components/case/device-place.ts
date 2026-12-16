import type { DeviceIpSnapshot } from '@openkyc/core/browser';

export interface PlaceText {
  /** Where the address is, or why that is not known. */
  headline: string;
  /** What a reviewer can make of it, when the headline is not a place. */
  note?: string;
  /** The command that fixes it, for whoever runs the server. */
  command?: string;
  /** Whether the place came from DB-IP, whose licence asks that the page link to it. */
  creditDbIp: boolean;
  known: boolean;
}

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });

/** A country's name from its two-letter code, or the code itself when it names none. */
export function countryName(code: string): string {
  try {
    return regionNames.of(code) ?? code;
  } catch {
    return code;
  }
}

/** How the case page words where an applicant's address is, for each outcome of the lookup. */
export function placeText(report: DeviceIpSnapshot): PlaceText {
  const creditDbIp = report.locationSource?.startsWith('DB-IP') ?? false;
  switch (report.locationStatus) {
    case 'found':
      return {
        headline:
          [report.city, report.region, report.countryCode && countryName(report.countryCode)]
            .filter(Boolean)
            .join(', ') || 'Place unknown',
        creditDbIp,
        known: true,
      };
    case 'private':
      return {
        headline: 'Private network',
        note: 'The applicant connected from a private or local address, which has no public place.',
        creditDbIp: false,
        known: false,
      };
    case 'not_found':
      return {
        headline: 'Not in the IP database',
        note: 'The IP database has no place for this address.',
        creditDbIp,
        known: false,
      };
    case 'unavailable':
      return {
        headline: 'Not looked up',
        note: 'The server had no IP location database when the applicant submitted. Submissions after one is installed, and the server restarted, are placed. Whoever runs the server installs it with',
        command: 'pnpm ip-data:fetch',
        creditDbIp: false,
        known: false,
      };
    default:
      return {
        headline: 'Not looked up',
        note: 'This report was taken before the server looked up where addresses are.',
        creditDbIp: false,
        known: false,
      };
  }
}

/** Who runs the network, or why that is not known. */
/** A distance cell: none means the address is in that country, null that it could not be measured. */
export function distanceText(km: number | null): string {
  if (km === null) return '—';
  return km === 0 ? 'Same country' : `${km.toLocaleString()} km`;
}

export function networkText(report: DeviceIpSnapshot): string {
  if (report.isp) return report.isp;
  if (report.isPrivateIp) return 'Private or local network';
  return report.locationStatus === 'found' ? 'Network owner unknown' : 'Network not looked up';
}
