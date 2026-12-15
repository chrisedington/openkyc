import { randomUUID } from 'node:crypto';
import { and, count, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { ADMIN_ROLES, JudgeModelIdsSchema } from '@openkyc/core';
import {
  appendAuditEvent,
  getOrCreateTenantDek,
  providerConfigs,
  sanctionsEntries,
  withTenant,
  type DbRuntime,
} from '@openkyc/db';
import type { OpenKycAuth } from './auth.ts';
import type { ServerConfig } from './config.ts';
import { createGuard, sessionAuth, userIdOf, type AppVariables } from './middleware.ts';
import { registerOpsRoutes } from './routes-ops.ts';
import { registerSanctionsRoutes } from './routes-sanctions.ts';
import { registerVersionRoutes } from './routes-versions.ts';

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
    name: 'Your screening lists',
    costTier: 'free',
    requiresKey: false,
    description:
      'Fuzzy screening against the sanctions, PEP and watch lists your admins import, stored in Postgres. Used unless OpenSanctions is on.',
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
    description: 'Multi-provider gateway for the model that writes reviewer summaries.',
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

const ProviderSaveSchema = z.object({
  family: z.string().min(1),
  provider: z.string().min(1),
  enabled: z.boolean(),
  settings: z.record(z.string(), z.unknown()).default({}),
  credentials: z.record(z.string(), z.string()).optional(),
});

export function registerConfigRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  auth: OpenKycAuth,
  config: ServerConfig,
): void {
  const guard = createGuard(runtime, auth);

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
    const parsed = ProviderSaveSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'validation_error' }, 400);
    const { family, provider, enabled, credentials } = parsed.data;
    const entry = PROVIDER_CATALOG.find((p) => p.family === family && p.provider === provider);
    if (!entry) return c.json({ error: 'unknown_provider', message: 'There is no such provider.' }, 400);

    const settings = { ...parsed.data.settings };
    let judgeModelIds: string[] = [];
    if (settings['judgeModelIds'] !== undefined) {
      const judges = family === 'model' ? JudgeModelIdsSchema.safeParse(settings['judgeModelIds']) : null;
      if (!judges?.success) {
        const message = judges?.error.issues[0]?.message ?? 'Only a text-model provider can judge.';
        return c.json({ error: 'validation_error', message: `Judging models: ${message}` }, 400);
      }
      judgeModelIds = judges.data;
      settings['judgeModelIds'] = judgeModelIds;
    }

    const saved = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const dek = await getOrCreateTenantDek(tx, runtime.crypto, authCtx.tenantId);
      const [existing] = await tx
        .select()
        .from(providerConfigs)
        .where(
          and(
            eq(providerConfigs.tenantId, authCtx.tenantId),
            eq(providerConfigs.family, family),
            eq(providerConfigs.provider, provider),
          ),
        )
        .limit(1);

      const encryptedCredentials = credentials
        ? runtime.crypto.encryptJson(dek, authCtx.tenantId, credentials)
        : (existing?.encryptedCredentials ?? null);
      // A judging model that could not be asked would fail every investigation, so it is refused here.
      if (judgeModelIds.length > 0 && entry.requiresKey && !encryptedCredentials) return null;

      const [row] = existing
        ? await tx
            .update(providerConfigs)
            .set({ enabled, settings, encryptedCredentials, updatedAt: new Date() })
            .where(eq(providerConfigs.id, existing.id))
            .returning()
        : await tx
            .insert(providerConfigs)
            .values({
              id: `prv_${randomUUID().slice(0, 12)}`,
              tenantId: authCtx.tenantId,
              family,
              provider,
              enabled,
              settings,
              encryptedCredentials,
            })
            .returning();

      // Every save is recorded: which models judge cases, and whether a key changed, affect decisions.
      await appendAuditEvent(tx, {
        tenantId: authCtx.tenantId,
        action: 'provider.configured',
        actorKind: 'operator',
        actorUserId: userIdOf(authCtx),
        metadata: {
          family,
          provider,
          enabled,
          keyChanged: Boolean(credentials),
          ...(family === 'model' ? { judgeModelIds } : {}),
        },
      });
      return row;
    });

    if (saved === null) {
      return c.json(
        { error: 'validation_error', message: "Judging models: add this provider's API key first." },
        400,
      );
    }
    return c.json({
      provider: {
        ...saved,
        encryptedCredentials: undefined,
        hasCredentials: Boolean(saved?.encryptedCredentials),
      },
    });
  });

  registerVersionRoutes(app, runtime, auth);
  registerSanctionsRoutes(app, runtime, auth);
  registerOpsRoutes(app, runtime, auth, config);
}
