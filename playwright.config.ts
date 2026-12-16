import { defineConfig } from '@playwright/test';
import { e2eBrowserProject } from './e2e/browser.ts';
import {
  E2E_CLOUD_DB_URL,
  E2E_CLOUD_PORT,
  E2E_CLOUD_TERMS_URL,
  E2E_DB_URL,
  E2E_MODEL_STUB_PORT,
  E2E_SERVER_ENV,
} from './e2e/settings.ts';

const E2E_PORT = 3105;
// Set by `pnpm test:e2e:image` to run the suite against the Docker image instead of a local server.
const EXTERNAL_BASE_URL = process.env['E2E_BASE_URL'];

export default defineConfig({
  testDir: './e2e',
  // The compose journey runs on its own, against docker-compose.yml: pnpm test:e2e:compose.
  testIgnore: 'compose/**',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL: EXTERNAL_BASE_URL ?? `http://127.0.0.1:${E2E_PORT}`,
    // Retries are off, so a trace is kept for every failed test: its network log shows where a page stalled.
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [e2eBrowserProject()],
  // The image runner starts its own stub model server, where its containers can reach it.
  webServer: EXTERNAL_BASE_URL
    ? undefined
    : [
        {
          command: 'bun run e2e/start-model-stub.ts',
          url: `http://127.0.0.1:${E2E_MODEL_STUB_PORT}/health`,
          reuseExistingServer: false,
          timeout: 10_000,
        },
        {
          command: 'bun run e2e/start-server.ts',
          url: `http://127.0.0.1:${E2E_PORT}/api/health`,
          reuseExistingServer: false,
          timeout: 30_000,
          env: {
            ...process.env,
            ...E2E_SERVER_ENV,
            APP_ENV: 'development',
            NODE_ENV: 'development',
            APP_URL: `http://127.0.0.1:${E2E_PORT}`,
            PORT: String(E2E_PORT),
            DATABASE_URL: E2E_DB_URL,
          },
        },
        {
          command: 'bun run e2e/start-server.ts',
          url: `http://127.0.0.1:${E2E_CLOUD_PORT}/api/health`,
          reuseExistingServer: false,
          timeout: 30_000,
          env: {
            ...process.env,
            ...E2E_SERVER_ENV,
            DEPLOYMENT_MODE: 'cloud',
            CLOUD_TERMS_URL: E2E_CLOUD_TERMS_URL,
            APP_ENV: 'development',
            NODE_ENV: 'development',
            APP_URL: `http://127.0.0.1:${E2E_CLOUD_PORT}`,
            PORT: String(E2E_CLOUD_PORT),
            DATABASE_URL: E2E_CLOUD_DB_URL,
          },
        },
      ],
});
