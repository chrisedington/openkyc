import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Reader } from 'mmdb-lib';
import { z } from 'zod';

/** The files `pnpm ip-data:fetch` writes: DB-IP's free City and ASN databases. */
export const IP_DATABASES = { city: 'dbip-city-lite.mmdb', asn: 'dbip-asn-lite.mmdb' } as const;

/** Where the IP databases live: OPENKYC_IP_DATA_DIR, or packages/adapters/ip-data. */
export function ipDataDir(env: NodeJS.ProcessEnv = process.env): string {
  return env['OPENKYC_IP_DATA_DIR'] || fileURLToPath(new URL('../ip-data', import.meta.url));
}

export interface IpLocation {
  countryCode?: string;
  region?: string;
  city?: string;
  latitude?: number;
  longitude?: number;
  /** The network's autonomous system, as `AS13335`. */
  asn?: string;
  /** Who runs the network: an internet provider, a mobile operator or a hosting company. */
  network?: string;
}

/** What a lookup found, and which database said so, since a page that shows it must credit it. */
export type IpLookup =
  | { status: 'found'; location: IpLocation; source: string }
  | { status: 'not_found'; source: string }
  | { status: 'unavailable' };

export interface IpLocator {
  locate(ip: string): IpLookup;
}

export interface LocalIpLocator extends IpLocator {
  /** Opens the databases now, and names the edition, or null when none is installed. */
  open(): string | null;
}

const names = z.object({ names: z.object({ en: z.string().optional() }).optional() });
const CityRecord = z.object({
  city: names.optional(),
  subdivisions: z.array(names).optional(),
  country: z.object({ iso_code: z.string().optional() }).optional(),
  location: z.object({ latitude: z.number().optional(), longitude: z.number().optional() }).optional(),
});
const AsnRecord = z.object({
  autonomous_system_number: z.number().optional(),
  autonomous_system_organization: z.string().optional(),
});

/** Reads the records the two databases hold for an address. Null when neither knows it. */
export function locationFromRecords(city: unknown, asn: unknown): IpLocation | null {
  const place = CityRecord.safeParse(city ?? {});
  const owner = AsnRecord.safeParse(asn ?? {});
  const p = place.success ? place.data : {};
  const o = owner.success ? owner.data : {};
  const location: IpLocation = {
    countryCode: p.country?.iso_code?.toUpperCase(),
    region: p.subdivisions?.[0]?.names?.en,
    city: p.city?.names?.en,
    latitude: p.location?.latitude,
    longitude: p.location?.longitude,
    asn: o.autonomous_system_number === undefined ? undefined : `AS${o.autonomous_system_number}`,
    network: o.autonomous_system_organization,
  };
  return Object.values(location).some((v) => v !== undefined) ? location : null;
}

/**
 * Places an IP address with the databases on this server, so the address is never sent anywhere.
 * They are read once, on the first lookup; with no databases installed every lookup says so.
 */
export function localIpLocator(dir: string = ipDataDir()): LocalIpLocator {
  let opened: { city: Reader<object>; asn: Reader<object>; source: string } | null | undefined;
  const open = () => {
    if (opened !== undefined) return opened;
    const city = join(dir, IP_DATABASES.city);
    const asn = join(dir, IP_DATABASES.asn);
    try {
      const edition = existsSync(`${city}.edition`) ? readFileSync(`${city}.edition`, 'utf8').trim() : '';
      opened = {
        city: new Reader(readFileSync(city)),
        asn: new Reader(readFileSync(asn)),
        source: `DB-IP Lite${edition ? ` ${edition}` : ''}`,
      };
    } catch {
      opened = null;
    }
    return opened;
  };
  return {
    open: () => open()?.source ?? null,
    locate(ip) {
      const db = open();
      if (!db) return { status: 'unavailable' };
      let location: IpLocation | null = null;
      try {
        location = locationFromRecords(db.city.get(ip), db.asn.get(ip));
      } catch {
        location = null;
      }
      return location
        ? { status: 'found', location, source: db.source }
        : { status: 'not_found', source: db.source };
    },
  };
}

let shared: LocalIpLocator | undefined;

/** The one locator a server process uses, so the databases are held in memory once. */
export function sharedIpLocator(): LocalIpLocator {
  shared ??= localIpLocator();
  return shared;
}
