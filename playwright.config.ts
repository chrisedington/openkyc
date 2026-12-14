import { defineConfig, devices } from '@playwright/test';

const E2E_PORT = 3105;
export const E2E_SETUP_TOKEN = 'e2e-setup-token-0123456789abcdef';
const E2E_DB_URL =
  process.env['E2E_DATABASE_URL'] ?? 'postgres://openkyc:openkyc_dev_password@127.0.0.1:5439/openkyc_e2e';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${E2E_PORT}`,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: {
    command: 'bun run e2e/start-server.ts',
    url: `http://127.0.0.1:${E2E_PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 30_000,
    env: {
      ...process.env,
      APP_ENV: 'development',
      NODE_ENV: 'development',
      DEPLOYMENT_MODE: 'self_hosted',
      APP_URL: `http://127.0.0.1:${E2E_PORT}`,
      PORT: String(E2E_PORT),
      DATABASE_URL: E2E_DB_URL,
      BETTER_AUTH_SECRET: 'e2e_test_auth_secret_0123456789abcdef0123456789abcdef',
      OPENKYC_MASTER_KEY: 'e2e_test_master_key_abcdef0123456789abcdef0123456789',
      INLINE_WORKER: 'true',
      OPENKYC_SETUP_TOKEN: E2E_SETUP_TOKEN,
    },
  },
});
