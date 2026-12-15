import { randomUUID } from 'node:crypto';
import { and, count, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { parseOfficialSanctionsCsv } from '@openkyc/adapters';
import {
  ADMIN_ROLES,
  PolicyConfigSchema,
  QuestionnaireTemplateSchema,
  WorkflowDefinitionSchema,
} from '@openkyc/core';
import {
  appendAuditEvent,
  getOrCreateTenantDek,
  policies,
  providerConfigs,
  questionnaires,
  sanctionsEntries,
  withTenant,
  workflows,
  type DbRuntime,
} from '@openkyc/db';
import type { OpenKycAuth } from './auth.ts';
import type { ServerConfig } from './config.ts';
import { createGuard, sessionAuth, userIdOf, type AppVariables } from './middleware.ts';
import { registerOpsRoutes } from './routes-ops.ts';

/** Rows per insert when importing a list: official lists run to tens of thousands of entries. */
const SANCTIONS_IMPORT_BATCH = 1000;

const PROVIDER_CATALOG = [
  {
    family: 'registry',
    provider: 'uk-companies-house',
    name: 'UK Companies House',
    costTier: 'free',
    requiresKey: true,
    description: 'Official free UK registry: company profiles, officers, and PSC beneficial owners.',
  },
  {
    family: 'registry',
    provider: 'gleif',
    name: 'GLEIF Global LEI Registry',
    costTier: 'free',
    requiresKey: false,
    description:
      'Free global Legal Entity Identifier lookup and corporate parent links. No API key required.',
  },
  {
    family: 'registry',
    provider: 'france-annuaire',
    name: 'France Annuaire des Entreprises',
    costTier: 'free',
    requiresKey: false,
    description: 'Official free French SIREN/SIRET registry. No API key required.',
  },
  {
    family: 'registry',
    provider: 'eu-vies-vat',
    name: 'EU VIES VAT Validation',
    costTier: 'free',
    requiresKey: false,
    description: 'Official free EU VAT number check. No API key required.',
  },
  {
    family: 'screening',
    provider: 'local-sanctions',
    name: 'Local Official Sanctions Index',
    costTier: 'free',
    requiresKey: false,
    description: 'Zero-cost fuzzy screening against OFAC, UN, EU, and UK OFSI lists stored in Postgres.',
  },
  {
    family: 'screening',
    provider: 'opensanctions',
    name: 'OpenSanctions / Yente',
    costTier: 'low_cost',
    requiresKey: false,
    description: 'Global sanctions, PEP, and watchlist screening (hosted API or self-hosted yente).',
  },
  {
    family: 'media',
    provider: 'gdelt-media',
    name: 'GDELT Global Adverse Media',
    costTier: 'free',
    requiresKey: false,
    description: 'Free global news index for adverse media monitoring. No API key required.',
  },
  {
    family: 'decision_model',
    provider: 'typesafe-jev',
    name: 'TypeSafe Jev (System One)',
    costTier: 'low_cost',
    requiresKey: true,
    description: 'Calibrated System One decision model returning noul, choice, and score probabilities.',
  },
  {
    family: 'model',
    provider: 'openrouter',
    name: 'OpenRouter LLM Gateway',
    costTier: 'low_cost',
    requiresKey: true,
    description: 'Multi-provider LLM gateway for document extraction and reviewer summaries.',
  },
  {
    family: 'model',
    provider: 'vercel_ai_gateway',
    name: 'Vercel AI Gateway',
    costTier: 'low_cost',
    requiresKey: true,
    description: 'Unified AI SDK gateway across OpenAI, Anthropic, and Google models.',
  },
  {
    family: 'model',
    provider: 'ollama',
    name: 'Ollama (Local Self-Hosted)',
    costTier: 'free',
    requiresKey: false,
    description: 'Run open-weights models locally with zero external data transfer.',
  },
] as const;

export function registerConfigRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  auth: OpenKycAuth,
  config: ServerConfig,
): void {
  const guard = createGuard(runtime, auth);

  app.get('/api/v1/workflows', guard({ scope: 'workflows:manage' }), async (c) => {
    const authCtx = c.get('auth');
    const rows = await withTenant(runtime.db, authCtx.tenantId, (tx) =>
      tx
        .select()
        .from(workflows)
        .where(eq(workflows.tenantId, authCtx.tenantId))
        .orderBy(desc(workflows.updatedAt)),
    );
    return c.json({ workflows: rows });
  });

  app.post('/api/v1/workflows', guard({ scope: 'workflows:manage', roles: ADMIN_ROLES }), async (c) => {
    const authCtx = c.get('auth');
    const parsed = WorkflowDefinitionSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'validation_error', issues: parsed.error.issues }, 400);

    const def = parsed.data;
    const id = `wf_${randomUUID().slice(0, 12)}`;
    const row = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const existing = await tx
        .select()
        .from(workflows)
        .where(and(eq(workflows.tenantId, authCtx.tenantId), eq(workflows.slug, def.slug)))
        .orderBy(desc(workflows.version))
        .limit(1);
      const nextVer = (existing[0]?.version ?? 0) + 1;

      const [inserted] = await tx
        .insert(workflows)
        .values({
          id,
          tenantId: authCtx.tenantId,
          slug: def.slug,
          version: nextVer,
          name: def.name,
          subjectType: def.subjectType,
          mode: def.mode,
          policyId: def.policyId || null,
          definition: { ...def, id, version: nextVer },
          active: true,
        })
        .returning();

      await appendAuditEvent(tx, {
        tenantId: authCtx.tenantId,
        action: 'workflow.published',
        actorKind: 'operator',
        actorUserId: userIdOf(authCtx),
        metadata: { workflowId: id, slug: def.slug, version: nextVer, mode: def.mode },
      });
      return inserted;
    });
    return c.json({ workflow: row }, 201);
  });

  app.get('/api/v1/questionnaires', guard({ scope: 'workflows:manage' }), async (c) => {
    const authCtx = c.get('auth');
    const rows = await withTenant(runtime.db, authCtx.tenantId, (tx) =>
      tx
        .select()
        .from(questionnaires)
        .where(eq(questionnaires.tenantId, authCtx.tenantId))
        .orderBy(desc(questionnaires.updatedAt)),
    );
    return c.json({ questionnaires: rows });
  });

  app.post('/api/v1/questionnaires', guard({ scope: 'workflows:manage', roles: ADMIN_ROLES }), async (c) => {
    const authCtx = c.get('auth');
    const parsed = QuestionnaireTemplateSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'validation_error', issues: parsed.error.issues }, 400);

    const def = parsed.data;
    const id = `q_${randomUUID().slice(0, 12)}`;
    const row = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const existing = await tx
        .select()
        .from(questionnaires)
        .where(and(eq(questionnaires.tenantId, authCtx.tenantId), eq(questionnaires.slug, def.slug)))
        .orderBy(desc(questionnaires.version))
        .limit(1);
      const nextVer = (existing[0]?.version ?? 0) + 1;

      const [inserted] = await tx
        .insert(questionnaires)
        .values({
          id,
          tenantId: authCtx.tenantId,
          slug: def.slug,
          version: nextVer,
          name: def.name,
          subjectType: def.subjectType,
          definition: { ...def, id, version: nextVer },
        })
        .returning();

      await appendAuditEvent(tx, {
        tenantId: authCtx.tenantId,
        action: 'questionnaire.published',
        actorKind: 'operator',
        actorUserId: userIdOf(authCtx),
        metadata: { questionnaireId: id, slug: def.slug, version: nextVer },
      });
      return inserted;
    });
    return c.json({ questionnaire: row }, 201);
  });

  app.get('/api/v1/policies', guard({ scope: 'workflows:manage' }), async (c) => {
    const authCtx = c.get('auth');
    const rows = await withTenant(runtime.db, authCtx.tenantId, (tx) =>
      tx
        .select()
        .from(policies)
        .where(eq(policies.tenantId, authCtx.tenantId))
        .orderBy(desc(policies.createdAt)),
    );
    return c.json({ policies: rows });
  });

  app.post('/api/v1/policies', guard({ sessionOnly: true, roles: ADMIN_ROLES }), async (c) => {
    const authCtx = sessionAuth(c);
    const parsed = PolicyConfigSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'validation_error', issues: parsed.error.issues }, 400);

    const pol = parsed.data;
    const id = `pol_${randomUUID().slice(0, 12)}`;
    const row = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const existing = await tx
        .select()
        .from(policies)
        .where(and(eq(policies.tenantId, authCtx.tenantId), eq(policies.slug, pol.slug)))
        .orderBy(desc(policies.version))
        .limit(1);
      const nextVer = (existing[0]?.version ?? 0) + 1;

      const [inserted] = await tx
        .insert(policies)
        .values({
          id,
          tenantId: authCtx.tenantId,
          slug: pol.slug,
          version: nextVer,
          name: pol.name,
          subjectType: pol.subjectType,
          status: 'active',
          config: { ...pol, id, version: nextVer },
          createdByUserId: userIdOf(authCtx),
          publishedAt: new Date(),
        })
        .returning();

      await appendAuditEvent(tx, {
        tenantId: authCtx.tenantId,
        action: 'policy.published',
        actorKind: 'operator',
        actorUserId: userIdOf(authCtx),
        metadata: { policyId: id, slug: pol.slug, version: nextVer },
      });
      return inserted;
    });
    return c.json({ policy: row }, 201);
  });

  app.get('/api/v1/providers', guard({ sessionOnly: true, roles: ADMIN_ROLES }), async (c) => {
    const authCtx = sessionAuth(c);
    const configured = await withTenant(runtime.db, authCtx.tenantId, (tx) =>
      tx
        .select({
          id: providerConfigs.id,
          family: providerConfigs.family,
          provider: providerConfigs.provider,
          enabled: providerConfigs.enabled,
          settings: providerConfigs.settings,
          hasCredentials: providerConfigs.encryptedCredentials,
          lastTestedAt: providerConfigs.lastTestedAt,
          lastTestStatus: providerConfigs.lastTestStatus,
          updatedAt: providerConfigs.updatedAt,
        })
        .from(providerConfigs)
        .where(eq(providerConfigs.tenantId, authCtx.tenantId)),
    );
    const [sanctions] = await runtime.db
      .select({ count: count() })
      .from(sanctionsEntries)
      .where(eq(sanctionsEntries.tenantId, authCtx.tenantId));
    return c.json({
      catalog: PROVIDER_CATALOG,
      configured: configured.map((r) => ({ ...r, hasCredentials: Boolean(r.hasCredentials) })),
      sanctionsIndexCount: sanctions?.count ?? 0,
    });
  });

  app.put('/api/v1/providers', guard({ sessionOnly: true, roles: ADMIN_ROLES }), async (c) => {
    const authCtx = sessionAuth(c);

    const parsed = z
      .object({
        family: z.string().min(1),
        provider: z.string().min(1),
        enabled: z.boolean(),
        settings: z.record(z.string(), z.unknown()).default({}),
        credentials: z.record(z.string(), z.string()).optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'validation_error' }, 400);

    const saved = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const dek = await getOrCreateTenantDek(tx, runtime.crypto, authCtx.tenantId);
      const [existing] = await tx
        .select()
        .from(providerConfigs)
        .where(
          and(
            eq(providerConfigs.tenantId, authCtx.tenantId),
            eq(providerConfigs.family, parsed.data.family),
            eq(providerConfigs.provider, parsed.data.provider),
          ),
        )
        .limit(1);

      const encryptedCredentials = parsed.data.credentials
        ? runtime.crypto.encryptJson(dek, authCtx.tenantId, parsed.data.credentials)
        : (existing?.encryptedCredentials ?? null);

      if (existing) {
        const [updated] = await tx
          .update(providerConfigs)
          .set({
            enabled: parsed.data.enabled,
            settings: parsed.data.settings,
            encryptedCredentials,
            updatedAt: new Date(),
          })
          .where(eq(providerConfigs.id, existing.id))
          .returning();
        return updated;
      }

      const [inserted] = await tx
        .insert(providerConfigs)
        .values({
          id: `prv_${randomUUID().slice(0, 12)}`,
          tenantId: authCtx.tenantId,
          family: parsed.data.family,
          provider: parsed.data.provider,
          enabled: parsed.data.enabled,
          settings: parsed.data.settings,
          encryptedCredentials,
        })
        .returning();

      await appendAuditEvent(tx, {
        tenantId: authCtx.tenantId,
        action: 'provider.configured',
        actorKind: 'operator',
        actorUserId: userIdOf(authCtx),
        metadata: {
          family: parsed.data.family,
          provider: parsed.data.provider,
          enabled: parsed.data.enabled,
        },
      });
      return inserted;
    });

    return c.json({
      provider: {
        ...saved,
        encryptedCredentials: undefined,
        hasCredentials: Boolean(saved?.encryptedCredentials),
      },
    });
  });

  app.post('/api/v1/sanctions/import', guard({ sessionOnly: true, roles: ADMIN_ROLES }), async (c) => {
    const authCtx = sessionAuth(c);

    const parsed = z
      .object({
        sourceList: z.string().min(1).max(120),
        csv: z.string().min(1).max(5_000_000),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'validation_error' }, 400);

    const { sourceList } = parsed.data;
    // A file that lists an ID twice keeps its last row.
    const entries = [
      ...new Map(parseOfficialSanctionsCsv(parsed.data.csv, sourceList).map((e) => [e.id, e])).values(),
    ];
    const tenantId = authCtx.tenantId;

    // A file is the whole list as it stands today: entries no longer in it were delisted.
    const replaced = await withTenant(runtime.db, tenantId, async (tx) => {
      const removed = await tx
        .delete(sanctionsEntries)
        .where(and(eq(sanctionsEntries.tenantId, tenantId), eq(sanctionsEntries.sourceList, sourceList)))
        .returning({ id: sanctionsEntries.id });
      for (let start = 0; start < entries.length; start += SANCTIONS_IMPORT_BATCH) {
        await tx
          .insert(sanctionsEntries)
          .values(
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
          )
          .onConflictDoNothing();
      }
      await appendAuditEvent(tx, {
        tenantId,
        action: 'sanctions.index_imported',
        actorKind: 'operator',
        actorUserId: userIdOf(authCtx),
        metadata: { sourceList, count: entries.length, replaced: removed.length },
      });
      return removed.length;
    });

    return c.json({ imported: entries.length, replaced });
  });

  registerOpsRoutes(app, runtime, auth, config);
}
