// The one place the site's canonical origin is decided. Every absolute URL
// (canonical links, Open Graph images, the sitemap, llms.txt) derives from it.
//
// CI and deploy builds must set PUBLIC_SITE_URL: a CI build without it fails, so a
// deploy can never ship canonical URLs that point at localhost. Local builds fall
// back to the dev server origin.
import { existsSync } from 'node:fs';

const DEV_ORIGIN = 'http://localhost:4321';

// Config files do not get Vite's .env loading, so read apps/www/.env here. Values
// already in the environment win over the file.
const envFile = new URL('../../.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** @returns {string} */
export function siteUrl() {
  const fromEnv = process.env.PUBLIC_SITE_URL?.trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  if (process.env.CI) {
    throw new Error('PUBLIC_SITE_URL is not set. Set it to the site origin, e.g. https://example.org');
  }
  return DEV_ORIGIN;
}
