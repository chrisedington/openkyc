import { defineConfig, devices } from '@playwright/test';
import { FAKE_CAMERA_PATH } from './e2e/fake-camera.ts';
import { E2E_DB_URL, E2E_MODEL_STUB_PORT, E2E_SERVER_ENV } from './e2e/settings.ts';

const E2E_PORT = 3105;
// Set by `pnpm test:e2e:image` to run the suite against the Docker image instead of a local server.
const EXTERNAL_BASE_URL = process.env['E2E_BASE_URL'];

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL: EXTERNAL_BASE_URL ?? `http://127.0.0.1:${E2E_PORT}`,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        // The applicant's selfie step uses the camera: feed it a generated video of an invented person.
        launchOptions: {
          args: [
            '--use-fake-device-for-media-stream',
            '--use-fake-ui-for-media-stream',
            `--use-file-for-fake-video-capture=${FAKE_CAMERA_PATH}`,
          ],
        },
      },
    },
  ],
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
      ],
});
