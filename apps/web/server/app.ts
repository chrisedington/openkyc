import { existsSync, readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { count } from 'drizzle-orm';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { createDb, runMigrations, users, type DbRuntime } from '@openkyc/db';
import { createAuth, type OpenKycAuth } from './auth.ts';
import { loadServerConfig, type ServerConfig } from './config.ts';
import { securityHeadersMiddleware, type AppVariables } from './middleware.ts';
import { registerApplicantRoutes } from './routes-applicant.ts';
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
      allowHeaders: ['Content-Type', 'Authorization'],
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );

  // Enforce self-hosted registration policy on public sign-up endpoints
  app.use('/api/auth/sign-up/*', async (c, next) => {
    const [userCount] = await runtime.db.select({ total: count() }).from(users);
    const hasUsers = (userCount?.total ?? 0) > 0;
    if (hasUsers && config.registrationMode !== 'false') {
      const code =
        config.registrationMode === 'invite_only' ? 'registration_invite_only' : 'registration_closed';
      const message =
        config.registrationMode === 'invite_only'
          ? 'This server is invite only. Ask an administrator to invite you.'
          : 'This server is not accepting new accounts.';
      return c.json({ error: code, message }, 403);
    }
    await next();
  });

  app.on(['GET', 'POST'], '/api/auth/*', (c) => auth.handler(c.req.raw));

  registerSetupAndSecurityRoutes(app, runtime, auth, config);
  registerCaseRoutes(app, runtime, auth, config);
  registerConfigRoutes(app, runtime, auth, config);
  registerApplicantRoutes(app, runtime, config);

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
