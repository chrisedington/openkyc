import { and, eq, max, ne, sql } from 'drizzle-orm';
import type { Hono } from 'hono';
import { parseOfficialSanctionsCsv, SanctionsCsvError } from '@openkyc/adapters';
import {
  ADMIN_ROLES,
  ImportSanctionsListSchema,
  type SanctionsImportResponse,
  type SanctionsListsResponse,
} from '@openkyc/core';
import { appendAuditEvent, providerConfigs, sanctionsEntries, withTenant, type DbRuntime } from '@openkyc/db';
import type { OpenKycAuth } from './auth.ts';
import { createGuard, sessionAuth, userIdOf, type AppVariables } from './middleware.ts';

/** Rows per insert when importing a list: official lists run to tens of thousands of entries. */
const SANCTIONS_IMPORT_BATCH = 1000;

/** The workspace's own sanctions, PEP and watch lists: what is loaded, importing one, removing one. */
export function registerSanctionsRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  auth: OpenKycAuth,
) {
  const guard = createGuard(runtime, auth);

  app.get('/api/v1/sanctions/lists', guard({ sessionOnly: true }), async (c) => {
    const { tenantId } = sessionAuth(c);
    const answer = await withTenant(runtime.db, tenantId, async (tx): Promise<SanctionsListsResponse> => {
      const rows = await tx
        .select({
          name: sanctionsEntries.sourceList,
          people: sql<number>`(count(*) filter (where ${sanctionsEntries.entityType} = 'person'))::int`,
          businesses: sql<number>`(count(*) filter (where ${sanctionsEntries.entityType} <> 'person'))::int`,
          updatedAt: max(sanctionsEntries.updatedAt),
        })
        .from(sanctionsEntries)
        .where(eq(sanctionsEntries.tenantId, tenantId))
        .groupBy(sanctionsEntries.sourceList)
        .orderBy(sanctionsEntries.sourceList);
      const [openSanctions] = await tx
        .select({ id: providerConfigs.id })
        .from(providerConfigs)
        .where(
          and(
            eq(providerConfigs.tenantId, tenantId),
            eq(providerConfigs.family, 'screening'),
            eq(providerConfigs.provider, 'opensanctions'),
            eq(providerConfigs.enabled, true),
          ),
        )
        .limit(1);
      return {
        lists: rows.map((r) => ({ ...r, updatedAt: (r.updatedAt ?? new Date(0)).toISOString() })),
        screenedWith: openSanctions ? 'opensanctions' : 'lists',
      };
    });
    return c.json(answer);
  });

  app.post('/api/v1/sanctions/import', guard({ sessionOnly: true, roles: ADMIN_ROLES }), async (c) => {
    const authCtx = sessionAuth(c);
    const parsed = ImportSanctionsListSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      const message =
        'Name the list in up to 120 characters, and send a CSV file of up to 5 MB that is not empty.';
      return c.json({ error: 'validation_error', message, issues: parsed.error.issues }, 400);
    }
    const { sourceList } = parsed.data;

    let read: ReturnType<typeof parseOfficialSanctionsCsv>;
    try {
      read = parseOfficialSanctionsCsv(parsed.data.csv, sourceList);
    } catch (err) {
      if (err instanceof SanctionsCsvError)
        return c.json({ error: 'invalid_csv', message: err.message }, 400);
      throw err;
    }
    // A file that lists an ID twice keeps its last row.
    const entries = [...new Map(read.entries.map((e) => [e.id, e])).values()];
    if (entries.length === 0) {
      return c.json(
        { error: 'invalid_csv', message: 'The file has no rows with both an id and a name.' },
        400,
      );
    }
    const tenantId = authCtx.tenantId;

    // A file is the whole list as it stands today: entries no longer in it were delisted.
    const outcome = await withTenant(runtime.db, tenantId, async (tx) => {
      // Two imports of one list at once would both empty it, then collide inserting the same entries.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`sanctions:${tenantId}:${sourceList.toLowerCase()}`}, 0))`,
      );
      // "UN list" and "UN List" would read as one list on the page and screen every name twice.
      const [clash] = await tx
        .selectDistinct({ name: sanctionsEntries.sourceList })
        .from(sanctionsEntries)
        .where(
          and(
            eq(sanctionsEntries.tenantId, tenantId),
            sql`lower(${sanctionsEntries.sourceList}) = lower(${sourceList})`,
            ne(sanctionsEntries.sourceList, sourceList),
          ),
        )
        .limit(1);
      if (clash) return { clash: clash.name };

      const removed = await tx
        .delete(sanctionsEntries)
        .where(and(eq(sanctionsEntries.tenantId, tenantId), eq(sanctionsEntries.sourceList, sourceList)))
        .returning({ id: sanctionsEntries.id });
      for (let start = 0; start < entries.length; start += SANCTIONS_IMPORT_BATCH) {
        await tx.insert(sanctionsEntries).values(
          entries.slice(start, start + SANCTIONS_IMPORT_BATCH).map((entry) => ({
            tenantId,
            id: entry.id,
            sourceList: entry.sourceList,
            category: entry.category,
            entityType: entry.entityType,
            primaryName: entry.primaryName,
            normalizedName: entry.normalizedName,
            aliases: entry.aliases,
            birthYear: entry.birthYear ?? null,
            nationality: entry.nationality ?? null,
            programs: entry.programs,
            sourceUrl: entry.sourceUrl ?? null,
            rawRecord: { imported: true },
          })),
        );
      }
      await appendAuditEvent(tx, {
        tenantId,
        action: 'sanctions.index_imported',
        actorKind: 'operator',
        actorUserId: userIdOf(authCtx),
        metadata: {
          sourceList,
          count: entries.length,
          replaced: removed.length,
          skipped: read.skippedRows.length,
        },
      });
      return { replaced: removed.length };
    });
    if ('clash' in outcome) {
      const message = `There is already a list named ${outcome.clash}. Import under that exact name to replace it, or choose another name.`;
      return c.json({ error: 'list_name_taken', message }, 409);
    }
    const { replaced } = outcome;

    const body: SanctionsImportResponse = {
      imported: entries.length,
      replaced,
      skippedRows: read.skippedRows,
    };
    return c.json(body);
  });

  app.delete('/api/v1/sanctions/lists/:name', guard({ sessionOnly: true, roles: ADMIN_ROLES }), async (c) => {
    const authCtx = sessionAuth(c);
    const sourceList = c.req.param('name');
    const removed = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const rows = await tx
        .delete(sanctionsEntries)
        .where(
          and(eq(sanctionsEntries.tenantId, authCtx.tenantId), eq(sanctionsEntries.sourceList, sourceList)),
        )
        .returning({ id: sanctionsEntries.id });
      if (rows.length > 0) {
        await appendAuditEvent(tx, {
          tenantId: authCtx.tenantId,
          action: 'sanctions.list_removed',
          actorKind: 'operator',
          actorUserId: userIdOf(authCtx),
          metadata: { sourceList, count: rows.length },
        });
      }
      return rows.length;
    });
    if (removed === 0) return c.json({ error: 'not_found', message: 'There is no list by that name.' }, 404);
    return c.json({ removed });
  });
}
