// Settings shared by the Playwright config, the suite and the Docker image runner. All test values.
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Where the local test server copies the log mailer's lines, so the suite can read sign-in codes. */
export const E2E_MAIL_LOG = join(tmpdir(), 'openkyc-e2e-mail.log');
export const E2E_SETUP_TOKEN = 'e2e-setup-token-0123456789abcdef';
/** Where the stub model server listens. The server's Ollama models are asked there. */
export const E2E_MODEL_STUB_PORT = 3107;
export const E2E_DB_URL =
  process.env['E2E_DATABASE_URL'] ?? 'postgres://openkyc:openkyc_dev_password@127.0.0.1:5439/openkyc_e2e';

/** A second server, in cloud mode, where people sign up and create their own workspaces. */
export const E2E_CLOUD_PORT = 3108;
const cloudDbUrl = new URL(E2E_DB_URL);
cloudDbUrl.pathname = `${cloudDbUrl.pathname}_cloud`;
export const E2E_CLOUD_DB_URL = cloudDbUrl.toString();
export const E2E_CLOUD_TERMS_URL = 'https://example.com/openkyc-terms';

/** The server's environment, apart from its address and database. */
export const E2E_SERVER_ENV = {
  DEPLOYMENT_MODE: 'self_hosted',
  BETTER_AUTH_SECRET: 'e2e_test_auth_secret_0123456789abcdef0123456789abcdef',
  OPENKYC_MASTER_KEY: 'e2e_test_master_key_abcdef0123456789abcdef0123456789',
  INLINE_WORKER: 'true',
  OPENKYC_SETUP_TOKEN: E2E_SETUP_TOKEN,
  ORT_DISABLE_TELEMETRY: '1',
  OLLAMA_BASE_URL: `http://127.0.0.1:${E2E_MODEL_STUB_PORT}/v1`,
  // The suite stays offline: journeys that choose models serve the lists from fixtures.
  MODEL_LISTS: 'off',
} as const;
