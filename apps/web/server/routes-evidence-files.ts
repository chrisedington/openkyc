import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Hono } from 'hono';
import { appendAuditEvent, evidence, getOrCreateTenantDek, withTenant, type DbRuntime } from '@openkyc/db';
import type { OpenKycAuth } from './auth.ts';
import type { ServerConfig } from './config.ts';
import { createGuard, userIdOf, type AppVariables } from './middleware.ts';

/** Types a browser may show in the page. Anything else is offered as a download, never rendered. */
const INLINE_TYPES: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** Types offered as a download under their own extension. Still never rendered in the page. */
const DOWNLOAD_EXTENSIONS: Readonly<Record<string, string>> = { 'application/pdf': 'pdf' };

/**
 * The applicant's own files (document photos, selfies) for a reviewer to look at. Each fetch is
 * recorded in the case's audit log. Files are checked against the hash taken when they arrived.
 */
export function registerEvidenceFileRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  auth: OpenKycAuth,
  config: ServerConfig,
): void {
  const guard = createGuard(runtime, auth);

  app.get('/api/v1/cases/:id/evidence/:evidenceId/file', guard({ scope: 'cases:read' }), async (c) => {
    const authCtx = c.get('auth');
    const caseId = c.req.param('id');
    const evidenceId = c.req.param('evidenceId');

    // Short transaction: find the file and record the view. Storage is read after it commits, so the
    // case's audit chain is not held while the file downloads.
    const found = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const [row] = await tx
        .select({
          kind: evidence.kind,
          mimeType: evidence.mimeType,
          storageKey: evidence.storageKey,
          sha256: evidence.sha256,
        })
        .from(evidence)
        .where(
          and(
            eq(evidence.id, evidenceId),
            eq(evidence.caseId, caseId),
            eq(evidence.tenantId, authCtx.tenantId),
          ),
        )
        .limit(1);
      if (!row?.storageKey) return null;
      const dek = await getOrCreateTenantDek(tx, runtime.crypto, authCtx.tenantId);
      await appendAuditEvent(tx, {
        tenantId: authCtx.tenantId,
        caseId,
        action: 'evidence.file_viewed',
        actorKind: authCtx.authType === 'api_key' ? 'api' : 'reviewer',
        actorUserId: userIdOf(authCtx),
        metadata: { evidenceId, kind: row.kind },
      });
      return { ...row, storageKey: row.storageKey, dek };
    });
    if (!found) return c.json({ error: 'not_found', message: 'This case has no such file.' }, 404);

    const bytes = runtime.crypto.decryptBytes(
      found.dek,
      authCtx.tenantId,
      await config.storage.getObject(found.storageKey),
    );
    if (found.sha256 && createHash('sha256').update(bytes).digest('hex') !== found.sha256) {
      return c.json(
        { error: 'file_changed', message: 'The stored file no longer matches the one the applicant sent.' },
        409,
      );
    }

    const inline = found.mimeType ? INLINE_TYPES[found.mimeType] : undefined;
    const extension = inline ?? (found.mimeType ? DOWNLOAD_EXTENSIONS[found.mimeType] : undefined) ?? 'bin';
    return c.body(new Uint8Array(bytes), 200, {
      'Content-Type': inline && found.mimeType ? found.mimeType : 'application/octet-stream',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${evidenceId}.${extension}"`,
      'Content-Length': String(bytes.length),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'same-origin',
    });
  });
}
