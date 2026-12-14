// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';
import { siteUrl } from './src/config/site-url.mjs';

// The canonical origin comes from PUBLIC_SITE_URL, never from a request.
// See src/config/site-url.mjs and .env.example.
export default defineConfig({
  site: siteUrl(),
  trailingSlash: 'never',
  devToolbar: { enabled: false },
  build: { format: 'file' },
  integrations: [sitemap({ filter: (page) => !page.includes('/404') })],
  vite: { plugins: [tailwindcss()] },
});
