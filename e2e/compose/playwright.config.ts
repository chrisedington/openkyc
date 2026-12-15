import { defineConfig } from '@playwright/test';
import { CHROMIUM_WITH_FAKE_CAMERA } from '../browser.ts';

// The production journey through docker-compose.yml. e2e/run-against-compose.ts brings the stack up,
// sets E2E_BASE_URL and E2E_SETUP_TOKEN, and takes it down again.
export default defineConfig({
  testDir: '.',
  globalSetup: './global-setup.ts',
  workers: 1,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: {
    baseURL: process.env['E2E_BASE_URL'],
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [CHROMIUM_WITH_FAKE_CAMERA],
});
