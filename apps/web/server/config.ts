import { isProductionAppUrl, parseAllowedNetworks, type DeploymentMode } from '@openkyc/core';
import {
  createModelCatalog,
  LogMailAdapter,
  ollamaBaseUrl,
  SmtpMailAdapter,
  storageFromEnv,
  type MailAdapter,
  type ModelCatalog,
  type StorageAdapter,
} from '@openkyc/adapters';
import { pipelineOptionsFromEnv, type PipelineOptions } from '@openkyc/pipeline';

const DEV_AUTH_SECRET = 'openkyc-dev-insecure-auth-secret-do-not-use-in-production-0001';

export type RegistrationMode = 'invite_only' | 'false' | 'true';

/** Self-service sign-up, which cloud mode offers: each person creates and owns their workspaces. */
export interface SignUpSettings {
  /** Anyone may create an account and a workspace: cloud mode with registration open. */
  open: boolean;
  /** The operator's terms, which a new workspace's owner agrees to when set. */
  termsUrl?: string;
  /** The operator's privacy notice, linked beside the terms. */
  privacyUrl?: string;
  /** How many workspaces one person may own. */
  maxWorkspacesPerUser: number;
}

const DEFAULT_MAX_WORKSPACES_PER_USER = 3;

export interface ServerConfig {
  appEnv: 'development' | 'test' | 'production';
  deploymentMode: DeploymentMode;
  registrationMode: RegistrationMode;
  disablePasswordLogin: boolean;
  appUrl: string;
  port: number;
  databaseUrl: string;
  authSecret: string;
  googleClientId?: string;
  googleClientSecret?: string;
  storage: StorageAdapter;
  mail: MailAdapter;
  inlineWorkerEnabled: boolean;
  trustedOrigins: string[];
  /** How many reverse proxies (Caddy, a load balancer) sit in front of the app. */
  trustProxyHops: number;
  /** Origins allowed to embed the hosted applicant flow in an iframe. */
  embedAllowedOrigins: string[];
  /** Fixed first-owner setup token for unattended installs; otherwise one is generated. */
  setupToken?: string;
  signUp: SignUpSettings;
  pipeline: PipelineOptions;
  /** The models each text-model provider offers, for the Providers page to choose from. */
  modelCatalog: ModelCatalog;
}

function list(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * An http(s) address written the way a browser sends it in `Origin`, and the way links are built
 * from `APP_URL`: lower-case host, no default port, no path. A Better Auth pattern (with `*` or `?`)
 * and anything else is kept as written.
 */
function asOrigin(value: string): string {
  if (/[*?]/.test(value)) return value;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : value;
  } catch {
    return value;
  }
}

export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const rawEnv = (env['APP_ENV'] ?? env['NODE_ENV'] ?? 'development').toLowerCase();
  const appEnv: ServerConfig['appEnv'] =
    rawEnv === 'production' || rawEnv === 'prod' ? 'production' : rawEnv === 'test' ? 'test' : 'development';

  const deploymentMode: DeploymentMode = env['DEPLOYMENT_MODE'] === 'cloud' ? 'cloud' : 'self_hosted';

  const defaultReg: RegistrationMode = deploymentMode === 'cloud' ? 'false' : 'invite_only';
  const rawReg = env['DISABLE_REGISTRATION'];
  const registrationMode: RegistrationMode =
    rawReg === 'false' || rawReg === 'true' || rawReg === 'invite_only' ? rawReg : defaultReg;

  const appUrl = (env['APP_URL'] ?? (appEnv === 'production' ? '' : 'http://localhost:3000')).replace(
    /\/$/,
    '',
  );
  const authSecret = env['BETTER_AUTH_SECRET'] ?? (appEnv === 'production' ? '' : DEV_AUTH_SECRET);
  const databaseUrl = env['DATABASE_URL'] ?? 'postgres://openkyc:openkyc_dev_password@127.0.0.1:5439/openkyc';

  const masterKey = env['OPENKYC_MASTER_KEY'] ?? '';

  if (appEnv === 'production') {
    if (!appUrl || !isProductionAppUrl(appUrl)) {
      throw new Error(
        'APP_URL must be set to the https:// address of this server in production (http://localhost is accepted for a local trial).',
      );
    }
    if (!authSecret || authSecret === DEV_AUTH_SECRET || authSecret.length < 32) {
      throw new Error(
        'BETTER_AUTH_SECRET (at least 32 characters) must be set to a unique secret in production.',
      );
    }
    if (!masterKey || masterKey.length < 32) {
      throw new Error('OPENKYC_MASTER_KEY (at least 32 characters) must be set in production.');
    }
  }

  const storage = storageFromEnv(env);

  const mail: MailAdapter = env['SMTP_HOST']
    ? new SmtpMailAdapter({
        host: env['SMTP_HOST'],
        port: Number.parseInt(env['SMTP_PORT'] ?? '587', 10),
        user: env['SMTP_USER'],
        pass: env['SMTP_PASS'],
        from: env['SMTP_FROM'] ?? 'OpenKYC <no-reply@example.com>',
      })
    : // A developer reads sign-in codes from the log; a production server never writes them there.
      new LogMailAdapter({ showMessages: appEnv !== 'production' });

  const extraOrigins = list(env['TRUSTED_ORIGINS']);
  const trustProxyHops = Math.max(0, Number.parseInt(env['TRUST_PROXY_HOPS'] ?? '0', 10) || 0);
  const setupToken = env['OPENKYC_SETUP_TOKEN']?.trim() || undefined;
  if (setupToken && setupToken.length < 24) {
    throw new Error('OPENKYC_SETUP_TOKEN must be at least 24 random characters.');
  }
  // Read at each outbound call; parsed here too, so a typo stops the boot rather than the first webhook.
  parseAllowedNetworks(env['OUTBOUND_ALLOWED_NETWORKS'] ?? '');

  const signUp = signUpFromEnv(env, deploymentMode, registrationMode, appEnv);

  // The console's own address is a URL, never a pattern: only its origin is trusted, whatever path or
  // query it carries.
  const appOrigin = URL.canParse(appUrl) ? new URL(appUrl).origin : appUrl;
  const trustedOrigins = [
    ...new Set(
      [
        appOrigin,
        ...(appEnv !== 'production'
          ? [
              'http://localhost:5173',
              'http://localhost:3000',
              'http://127.0.0.1:5173',
              'http://127.0.0.1:3000',
            ]
          : []),
        ...extraOrigins.map(asOrigin),
      ]
        // `null` is the origin of sandboxed frames and local files: any page can send it.
        .filter((origin) => origin !== 'null'),
    ),
  ];

  return {
    appEnv,
    deploymentMode,
    registrationMode,
    disablePasswordLogin: env['DISABLE_PASSWORD_LOGIN'] === 'true',
    appUrl,
    port: Number.parseInt(env['PORT'] ?? '3000', 10),
    databaseUrl,
    authSecret,
    googleClientId: env['GOOGLE_CLIENT_ID'] || undefined,
    googleClientSecret: env['GOOGLE_CLIENT_SECRET'] || undefined,
    storage,
    mail,
    inlineWorkerEnabled: env['INLINE_WORKER'] !== 'false',
    trustedOrigins,
    trustProxyHops,
    embedAllowedOrigins: list(env['EMBED_ALLOWED_ORIGINS']),
    setupToken,
    signUp,
    pipeline: pipelineOptionsFromEnv(env),
    modelCatalog: createModelCatalog({
      ollamaBaseUrl: ollamaBaseUrl(env),
      hosted: (env['MODEL_LISTS'] ?? '').trim().toLowerCase() !== 'off',
    }),
  };
}

function signUpFromEnv(
  env: NodeJS.ProcessEnv,
  deploymentMode: DeploymentMode,
  registrationMode: RegistrationMode,
  appEnv: ServerConfig['appEnv'],
): SignUpSettings {
  if (deploymentMode === 'cloud' && (env['OUTBOUND_ALLOWED_NETWORKS'] ?? '').trim()) {
    throw new Error(
      "Leave OUTBOUND_ALLOWED_NETWORKS empty in cloud mode: every workspace's webhooks could reach those networks.",
    );
  }
  const open = deploymentMode === 'cloud' && registrationMode === 'false';
  if (open && appEnv === 'production' && !env['SMTP_HOST']) {
    throw new Error(
      'Cloud mode signs people up with an emailed code: set SMTP_HOST, SMTP_USER, SMTP_PASS and SMTP_FROM.',
    );
  }
  const url = (name: 'CLOUD_TERMS_URL' | 'CLOUD_PRIVACY_URL'): string | undefined => {
    const value = env[name]?.trim();
    if (!value) return undefined;
    if (!isProductionAppUrl(value)) throw new Error(`${name} must be an https:// address.`);
    return value;
  };
  const rawMax = env['CLOUD_MAX_WORKSPACES_PER_USER']?.trim();
  const maxWorkspacesPerUser = rawMax ? Number(rawMax) : DEFAULT_MAX_WORKSPACES_PER_USER;
  if (!Number.isInteger(maxWorkspacesPerUser) || maxWorkspacesPerUser < 1 || maxWorkspacesPerUser > 100) {
    throw new Error('CLOUD_MAX_WORKSPACES_PER_USER must be a whole number from 1 to 100.');
  }
  return {
    open,
    termsUrl: url('CLOUD_TERMS_URL'),
    privacyUrl: url('CLOUD_PRIVACY_URL'),
    maxWorkspacesPerUser,
  };
}

/**
 * How a sign-in code reaches the person: by email; in the server log, where development and tests
 * show it; or not at all, on a production server with no mail server, whose log never shows one.
 */
export type CodeDelivery = 'email' | 'log' | 'none';

export function codeDelivery(config: ServerConfig): CodeDelivery {
  if (!(config.mail instanceof LogMailAdapter)) return 'email';
  return config.mail.showsMessages ? 'log' : 'none';
}

/**
 * The ways someone invited to a workspace can prove they own the invited address. With neither, an
 * invitation could never be accepted, so none is sent.
 */
export function inviteeSignIn(config: ServerConfig): {
  emailCode: boolean;
  google: boolean;
  emailed: boolean;
} {
  const delivery = codeDelivery(config);
  return {
    emailed: delivery === 'email',
    emailCode: delivery !== 'none',
    google: Boolean(config.googleClientId && config.googleClientSecret),
  };
}
