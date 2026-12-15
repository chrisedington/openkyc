import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { ADMIN_ROLES, MIN_BRAND_CONTRAST, brandColorContrast, normalizeHexColor } from '@openkyc/core';
import { appendAuditEvent, organizations, withTenant, type DbRuntime } from '@openkyc/db';
import { LOGO_MAX_INPUT_BYTES, normalizeLogo } from '@openkyc/vision';
import type { OpenKycAuth } from './auth.ts';
import type { ServerConfig } from './config.ts';
import { createGuard, createRateLimiter, sessionAuth, userIdOf, type AppVariables } from './middleware.ts';

const WorkspaceBody = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  brandColor: z.string().max(16).optional(),
  privacyPolicyUrl: z
    .union([z.literal(''), z.null(), z.url({ protocol: /^https$/, hostname: z.regexes.domain }).max(500)])
    .optional(),
});

const view = {
  name: organizations.name,
  logo: organizations.logo,
  brandColor: organizations.brandColor,
  privacyPolicyUrl: organizations.privacyPolicyUrl,
};
type WorkspaceView = {
  name: string;
  logo: string | null;
  brandColor: string;
  privacyPolicyUrl: string | null;
};

const refuse = (c: Context, status: 400 | 413 | 422, error: string, message: string) =>
  c.json({ error, message }, status);

/**
 * How the workspace presents itself to the people it verifies: its name, logo, colour and privacy
 * policy. Anyone in the workspace can read it; only admins change it, after step-up, with each
 * change in the audit log, because applicants see it and agree to a notice that links it.
 */
export function registerWorkspaceRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  auth: OpenKycAuth,
  config: ServerConfig,
): void {
  const guard = createGuard(runtime, auth);
  const change = guard({ sessionOnly: true, roles: ADMIN_ROLES, stepUp: true });
  const logoLimiter = createRateLimiter(config)({ name: 'workspace-logo', max: 20, windowMs: 60_000 });

  const read = async (tenantId: string): Promise<WorkspaceView | undefined> =>
    (await runtime.db.select(view).from(organizations).where(eq(organizations.id, tenantId)).limit(1))[0];

  app.get('/api/v1/workspace', guard({ sessionOnly: true }), async (c) => {
    return c.json({ workspace: await read(sessionAuth(c).tenantId) });
  });

  app.patch('/api/v1/workspace', change, async (c) => {
    const authCtx = sessionAuth(c);
    const body = WorkspaceBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return refuse(
        c,
        400,
        'validation_error',
        'Check the name, and give the privacy policy as an https:// address.',
      );
    }
    const next: Partial<WorkspaceView> = {};
    if (body.data.name !== undefined) next.name = body.data.name;
    if (body.data.privacyPolicyUrl !== undefined) next.privacyPolicyUrl = body.data.privacyPolicyUrl || null;
    if (body.data.brandColor !== undefined) {
      const color = normalizeHexColor(body.data.brandColor);
      if (!color) return refuse(c, 400, 'invalid_color', 'Give the colour as a hex code, like #0E7A6D.');
      const ratio = brandColorContrast(color);
      if (ratio < MIN_BRAND_CONTRAST) {
        return refuse(
          c,
          400,
          'brand_color_low_contrast',
          `That colour is too light to see on white (${ratio.toFixed(1)}:1). Pick one with at least ${MIN_BRAND_CONTRAST}:1.`,
        );
      }
      next.brandColor = color;
    }

    const saved = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const [before] = await tx
        .select(view)
        .from(organizations)
        .where(eq(organizations.id, authCtx.tenantId))
        .for('update');
      if (!before) return undefined;
      const changed = Object.fromEntries(
        (Object.keys(next) as Array<keyof typeof next>)
          .filter((key) => next[key] !== before[key])
          .map((key) => [key, { from: before[key], to: next[key] }]),
      );
      if (Object.keys(changed).length === 0) return before;
      await tx.update(organizations).set(next).where(eq(organizations.id, authCtx.tenantId));
      await appendAuditEvent(tx, {
        tenantId: authCtx.tenantId,
        action: 'workspace.updated',
        actorKind: 'operator',
        actorUserId: userIdOf(authCtx),
        metadata: { changed },
      });
      return { ...before, ...next };
    });
    return c.json({ workspace: saved });
  });

  app.put(
    '/api/v1/workspace/logo',
    logoLimiter,
    bodyLimit({
      maxSize: LOGO_MAX_INPUT_BYTES + 64 * 1024,
      onError: (c) => c.json({ error: 'too_large', message: 'That image is over 2 MB.' }, 413),
    }),
    change,
    async (c) => {
      const authCtx = sessionAuth(c);
      const form = await c.req.parseBody().catch(() => null);
      const file = form?.['logo'];
      if (!(file instanceof File) || file.size === 0)
        return refuse(c, 400, 'validation_error', 'Choose an image.');
      if (file.size > LOGO_MAX_INPUT_BYTES) return refuse(c, 413, 'too_large', 'That image is over 2 MB.');
      const logo = await normalizeLogo(Buffer.from(await file.arrayBuffer()));
      if (!logo) return refuse(c, 422, 'logo_unreadable', 'Use a PNG, JPEG or WebP image.');

      const dataUrl = `data:image/png;base64,${logo.png.toString('base64')}`;
      await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
        await tx.update(organizations).set({ logo: dataUrl }).where(eq(organizations.id, authCtx.tenantId));
        await appendAuditEvent(tx, {
          tenantId: authCtx.tenantId,
          action: 'workspace.logo_changed',
          actorKind: 'operator',
          actorUserId: userIdOf(authCtx),
          metadata: {
            sha256: createHash('sha256').update(logo.png).digest('hex'),
            width: logo.width,
            height: logo.height,
          },
        });
      });
      return c.json({ workspace: await read(authCtx.tenantId) });
    },
  );

  app.delete('/api/v1/workspace/logo', change, async (c) => {
    const authCtx = sessionAuth(c);
    await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      await tx.update(organizations).set({ logo: null }).where(eq(organizations.id, authCtx.tenantId));
      await appendAuditEvent(tx, {
        tenantId: authCtx.tenantId,
        action: 'workspace.logo_removed',
        actorKind: 'operator',
        actorUserId: userIdOf(authCtx),
        metadata: {},
      });
    });
    return c.json({ workspace: await read(authCtx.tenantId) });
  });
}
