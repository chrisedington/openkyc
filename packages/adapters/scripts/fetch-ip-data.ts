// Downloads DB-IP's free IP to City Lite and IP to ASN Lite databases into the IP data directory,
// so an applicant's IP address is placed on this server and never sent to anyone. DB-IP publishes a
// new edition each month and removes old ones, so there is no hash to pin: the current month is
// fetched, or the previous one early in a month, over HTTPS, and each file must be a MaxMind DB.
// The databases are licensed under CC BY 4.0: pages that show a result link to DB-IP.com.
// Usage: pnpm ip-data:fetch   (OPENKYC_IP_DATA_DIR overrides the destination; a relative one is
// read from the repository root, as the server reads it)
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { ipDataDir } from '../src/ip-data-dir.ts';

const DATABASES = [
  { name: 'city', file: 'dbip-city-lite.mmdb', remote: 'dbip-city-lite' },
  { name: 'asn', file: 'dbip-asn-lite.mmdb', remote: 'dbip-asn-lite' },
] as const;
/** Every MaxMind DB ends with its metadata, which starts with this marker. */
const METADATA_MARKER = Buffer.from([0xab, 0xcd, 0xef, ...Buffer.from('MaxMind.com')]);
/** Kept beside each database: the month of the edition fetched. */
const EDITION_FILE = '.edition';

const dir = ipDataDir();
mkdirSync(dir, { recursive: true });

const month = (offset: number) => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - offset);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

async function download(remote: string): Promise<{ edition: string; bytes: Buffer }> {
  for (const edition of [month(0), month(1)]) {
    const res = await fetch(`https://download.db-ip.com/free/${remote}-${edition}.mmdb.gz`);
    if (res.status === 404) continue;
    if (!res.ok) throw new Error(`${remote}: download failed with HTTP ${res.status}`);
    return { edition, bytes: gunzipSync(Buffer.from(await res.arrayBuffer())) };
  }
  throw new Error(`${remote}: neither ${month(0)} nor ${month(1)} is published`);
}

for (const db of DATABASES) {
  const target = join(dir, db.file);
  const editionFile = `${target}${EDITION_FILE}`;
  const have =
    existsSync(target) && existsSync(editionFile) ? readFileSync(editionFile, 'utf8').trim() : null;
  if (have === month(0)) {
    console.info(`${db.name}: ${have} present`);
    continue;
  }
  const { edition, bytes } = await download(db.remote);
  if (have === edition) {
    console.info(`${db.name}: ${have} present`);
    continue;
  }
  if (bytes.lastIndexOf(METADATA_MARKER) < 0) {
    throw new Error(`${db.name}: the file is not a MaxMind DB. Nothing was written.`);
  }
  writeFileSync(`${target}.partial`, bytes);
  renameSync(`${target}.partial`, target);
  writeFileSync(editionFile, `${edition}\n`);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  console.info(`${db.name}: ${edition}, ${(bytes.length / 1_048_576).toFixed(1)} MB, SHA-256 ${sha256}`);
}
console.info(`IP data ready in ${dir}. Restart the server to use a new edition.`);
