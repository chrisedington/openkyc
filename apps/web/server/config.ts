import { resolve } from 'node:path';
import type { DeploymentMode } from '@openkyc/core';
import {
  LocalEncryptedStorageAdapter,
  LogMailAdapter,
  S3StorageAdapter,
  SmtpMailAdapter,
  type MailAdapter,
  type StorageAdapter,
} from '@openkyc/adapters';

const DEV_AUTH_SECRET = 'openkyc-dev-insecure-auth-secret-do-not-use-in-production-0001';

export type RegistrationMode = 'invite_only' | 'false' | 'true';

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
  const authSecret =
    env['AUTH_SECRET'] ?? env['BETTER_AUTH_SECRET'] ?? (appEnv === 'production' ? '' : DEV_AUTH_SECRET);
  const databaseUrl = env['DATABASE_URL'] ?? 'postgres://openkyc:openkyc_dev_password@127.0.0.1:5439/openkyc';

  const masterKey = env['OPENKYC_MASTER_KEY'] ?? env['KMS_LOCAL_MASTER_KEY'] ?? '';

  if (appEnv === 'production') {
    if (!appUrl || !appUrl.startsWith('https://')) {
      throw new Error('APP_URL must be set to an https:// URL in production.');
    }
    if (!authSecret || authSecret === DEV_AUTH_SECRET || authSecret.length < 32) {
      throw new Error(
        'BETTER_AUTH_SECRET (or AUTH_SECRET, min 32 chars) must be set to a unique secret in production.',
      );
    }
    if (!masterKey || masterKey.length < 32) {
      throw new Error(
        'OPENKYC_MASTER_KEY (or KMS_LOCAL_MASTER_KEY, min 32 chars) must be set in production.',
      );
    }
  }

  const storage: StorageAdapter =
    env['S3_BUCKET'] && env['S3_ACCESS_KEY_ID'] && env['S3_SECRET_ACCESS_KEY']
      ? new S3StorageAdapter({
          bucket: env['S3_BUCKET'],
          region: env['S3_REGION'] ?? 'us-east-1',
          endpoint: env['S3_ENDPOINT'],
          accessKeyId: env['S3_ACCESS_KEY_ID'],
          secretAccessKey: env['S3_SECRET_ACCESS_KEY'],
        })
      : new LocalEncryptedStorageAdapter(
          resolve(env['OPENKYC_STORAGE_DIR'] ?? env['STORAGE_DIR'] ?? './data/storage'),
        );

  const mail: MailAdapter =
    env['SMTP_HOST'] && env['MAIL_TRANSPORT'] !== 'log'
      ? new SmtpMailAdapter({
          host: env['SMTP_HOST'],
          port: Number.parseInt(env['SMTP_PORT'] ?? '587', 10),
          user: env['SMTP_USER'],
          pass: env['SMTP_PASS'],
          from: env['SMTP_FROM'] ?? env['MAIL_FROM'] ?? 'OpenKYC <no-reply@example.com>',
        })
      : new LogMailAdapter();

  const extraOrigins = (env['TRUSTED_ORIGINS'] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const trustedOrigins = [
    ...new Set([
      appUrl,
      ...(appEnv !== 'production'
        ? ['http://localhost:5173', 'http://localhost:3000', 'http://127.0.0.1:5173', 'http://127.0.0.1:3000']
        : []),
      ...extraOrigins,
    ]),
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
  };
}
