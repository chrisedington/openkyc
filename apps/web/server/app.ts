import { existsSync, readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { ACCOUNT_HEADER, WORKSPACE_HEADER } from '@openkyc/core';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { createDb, runMigrations, type DbRuntime } from '@openkyc/db';
import { CLIENT_IP_HEADER, createAuth, type OpenKycAuth } from './auth.ts';
import { loadServerConfig, type ServerConfig } from './config.ts';
import { clientIp, sameOriginWrites, securityHeadersMiddleware, type AppVariables } from './middleware.ts';
import { registerApplicantConsentRoutes } from './routes-applicant-consent.ts';
import { registerApplicantDocumentRoutes } from './routes-applicant-documents.ts';
import { registerApplicantLivenessRoutes } from './routes-applicant-liveness.ts';
import { registerApplicantRoutes } from './routes-applicant.ts';
import { registerTeamRoutes } from './routes-team.ts';
import { registerSignUpRoutes } from './routes-signup.ts';
import { registerWebhookRoutes } from './routes-webhooks.ts';
import { registerWorkspaceRoutes } from './routes-workspace.ts';
import { registerCaseRoutes } from './routes-cases.ts';
import { registerConfigRoutes } from './routes-config.ts';
import { ensureInitialSetupLink, registerSetupAndSecurityRoutes } from './routes-setup.ts';

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
};

export interface OpenKycServer {
  app: Hono<{ Variables: AppVariables }>;
  runtime: DbRuntime;
  auth: OpenKycAuth;
  config: ServerConfig;
  setupLink: string | null;
}

export async function createServer(options?: {
  config?: ServerConfig;
  runtime?: DbRuntime;
  skipMigrations?: boolean;
}): Promise<OpenKycServer> {
  const config = options?.config ?? loadServerConfig();
  const runtime = options?.runtime ?? createDb(config.databaseUrl);

  if (!options?.skipMigrations) {
    await runMigrations(runtime.pool);
  }

  const auth = createAuth(runtime.db, config);
  const setupLink = await ensureInitialSetupLink(runtime, config);

  const app = new Hono<{ Variables: AppVariables }>();

  app.use('*', securityHeadersMiddleware(config));
  app.use(
    '/api/*',
    cors({
      origin: config.trustedOrigins,
      credentials: true,
      allowHeaders: ['Content-Type', 'Authorization', WORKSPACE_HEADER, ACCOUNT_HEADER],
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );
  app.use('/api/*', sameOriginWrites(config));

  // The organization plugin keeps the workspace, member and invitation tables in Better Auth's
  // shape, but its own endpoints are closed: they would rename, re-role or delete a workspace with
  // no step-up and no audit entry, and they do not know OpenKYC's roles. Workspaces and their
  // members change only through OpenKYC's routes. The whole prefix is closed, so an endpoint a
  // later plugin version adds is closed too.
  app.all('/api/auth/organization/*', (c) => c.json({ error: 'not_found' }, 404));

  // The passkey plugin deletes an owned credential without checking whether it is the person's
  // last sign-in method. Keep deletion behind OpenKYC's own method guard.
  app.all('/api/auth/passkey/delete-passkey', (c) => c.json({ error: 'not_found' }, 404));

  // The library counts stored accounts, including disabled ones, when unlinking. Use the local
  // route for every sign-in method so its usable-method check cannot be bypassed.
  app.all('/api/auth/unlink-account', (c) => c.json({ error: 'not_found' }, 404));

  // A session must not retrieve stored Google tokens: its ID token can start a new session even
  // after this one is revoked. The console does not use either token-returning endpoint.
  for (const path of ['/api/auth/get-access-token', '/api/auth/refresh-token']) {
    app.all(path, (c) => c.json({ error: 'not_found' }, 404));
  }

  // The email-code plugin also resets passwords and changes addresses by emailed code. The console
  // uses neither: someone who forgot a password signs in with a code and sets a new one. Closed,
  // the only route that emails a code is the one whose limits auth.ts enforces.
  for (const path of [
    '/api/auth/email-otp/request-password-reset',
    '/api/auth/forget-password/email-otp',
    '/api/auth/email-otp/reset-password',
    '/api/auth/email-otp/request-email-change',
    '/api/auth/email-otp/change-email',
  ]) {
    app.all(path, (c) => c.json({ error: 'not_found' }, 404));
  }

  // Better Auth reads the client address from this header for its own rate limits; set it from
  // the connection (or trusted proxy) so a client cannot choose it.
  app.on(['GET', 'POST'], '/api/auth/*', (c) => {
    const headers = new Headers(c.req.raw.headers);
    headers.set(CLIENT_IP_HEADER, clientIp(c, config));
    return auth.handler(new Request(c.req.raw, { headers }));
  });

  registerSetupAndSecurityRoutes(app, runtime, auth, config);
  registerCaseRoutes(app, runtime, auth, config);
  registerConfigRoutes(app, runtime, auth, config);
  registerTeamRoutes(app, runtime, auth, config);
  registerSignUpRoutes(app, runtime, auth, config);
  registerWorkspaceRoutes(app, runtime, auth, config);
  registerWebhookRoutes(app, runtime, auth, config);
  registerApplicantRoutes(app, runtime, config);
  registerApplicantConsentRoutes(app, runtime, config);
  registerApplicantDocumentRoutes(app, runtime, config);
  registerApplicantLivenessRoutes(app, runtime, config);

  // Serve built Vite SPA assets in production or whenever apps/web/dist exists
  const distDir = resolve(import.meta.dirname, '../dist');
  if (existsSync(join(distDir, 'index.html'))) {
    app.get('*', (c) => {
      const reqPath = c.req.path;
      if (reqPath.startsWith('/api/')) {
        return c.json({ error: 'not_found' }, 404);
      }
      const normalized = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
      if (!normalized.includes('..')) {
        const candidate = resolve(join(distDir, normalized));
        if (candidate.startsWith(distDir) && existsSync(candidate) && extname(candidate)) {
          const bytes = readFileSync(candidate);
          const mime = MIME_BY_EXT[extname(candidate)] ?? 'application/octet-stream';
          return new Response(bytes, { headers: { 'Content-Type': mime } });
        }
      }
      const html = readFileSync(join(distDir, 'index.html'));
      return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    });
  }

  return { app, runtime, auth, config, setupLink };
}
