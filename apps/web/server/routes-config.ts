import { randomUUID } from 'node:crypto';
import { and, count, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  ADMIN_ROLES,
  isAdminRole,
  isTextModelProvider,
  needsApiKey,
  planModels,
  TextModelSettingsSchema,
} from '@openkyc/core';
import {
  appendAuditEvent,
  getOrCreateTenantDek,
  providerConfigs,
  sanctionsEntries,
  withTenant,
  type DbRuntime,
} from '@openkyc/db';
import { apiKeyOf, readCredentials } from '@openkyc/pipeline';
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
    description:
      "The UK's official register: company profiles, officers and people with significant control.",
  },
  {
    family: 'registry',
    provider: 'gleif',
    name: 'GLEIF LEI register',
    costTier: 'free',
    requiresKey: false,
    description:
      'Looks up Legal Entity Identifiers and the parent companies they name, worldwide. No key needed.',
  },
  {
    family: 'registry',
    provider: 'france-annuaire',
    name: 'Annuaire des Entreprises (France)',
    costTier: 'free',
    requiresKey: false,
    description: "France's official register of companies by SIREN and SIRET. No key needed.",
  },
  {
    family: 'registry',
    provider: 'eu-vies-vat',
    name: 'EU VIES VAT check',
    costTier: 'free',
    requiresKey: false,
    description: 'Checks an EU VAT number with the official VIES service. No key needed.',
  },
  {
    family: 'screening',
    provider: 'local-sanctions',
    name: 'Your screening lists',
    costTier: 'free',
    requiresKey: false,
    description: 'The sanctions, PEP and watch lists your admins import. Used whenever OpenSanctions is off.',
  },
  {
    family: 'screening',
    provider: 'opensanctions',
    name: 'OpenSanctions',
    costTier: 'low_cost',
    requiresKey: false,
    description:
      "Screens names against OpenSanctions' sanctions, PEP and watch lists, through its hosted service or your own yente server.",
  },
  {
    family: 'media',
    provider: 'gdelt-media',
    name: 'GDELT news search',
    costTier: 'free',
    requiresKey: false,
    description:
      'Searches the free GDELT news index for reports about each person and business. No key needed.',
  },
  {
    family: 'decision_model',
    provider: 'typesafe-jev',
    name: 'TypeSafe Jev',
    costTier: 'low_cost',
    requiresKey: true,
    description: 'A decision model that answers the judgment questions with calibrated probabilities.',
  },
  {
    family: 'model',
    provider: 'openrouter',
    name: 'OpenRouter',
    costTier: 'low_cost',
    requiresKey: true,
    description:
      "Many vendors' models through one key. A model here can write reviewer summaries, judge, or both.",
  },
  {
    family: 'model',
    provider: 'vercel_ai_gateway',
    name: 'Vercel AI Gateway',
    costTier: 'low_cost',
    requiresKey: true,
    description:
      'OpenAI, Anthropic, Google and other models through one key. Can write summaries, judge, or both.',
  },
  {
    family: 'model',
    provider: 'ollama',
    name: 'Ollama',
    costTier: 'free',
    requiresKey: false,
    description: 'Open-weights models on a server you run. Case data goes only to that server.',
  },
] as const;

/** What a member who is not an admin sees of a saved provider: whether it is on, and its models. */
function memberView(row: {
  family: string;
  provider: string;
  enabled: boolean;
  hasCredentials: boolean;
  settings: Record<string, unknown>;
}) {
  const { modelId, judgeModelIds } = row.settings;
  return {
    family: row.family,
    provider: row.provider,
    enabled: row.enabled,
    hasCredentials: row.hasCredentials,
    settings: {
      ...(modelId === undefined ? {} : { modelId }),
      ...(judgeModelIds === undefined ? {} : { judgeModelIds }),
    },
  };
}

const ProviderSaveSchema = z.object({
  family: z.string().min(1),
  provider: z.string().min(1),
  enabled: z.boolean(),
  settings: z.record(z.string(), z.unknown()).default({}),
  // Every provider that takes credentials takes one API key.
  credentials: z.strictObject({ apiKey: z.string().trim().min(1) }).optional(),
});

export function registerConfigRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  auth: OpenKycAuth,
  config: ServerConfig,
): void {
  const guard = createGuard(runtime, auth);

  // Every member may see which providers are on and which models judge; only an admin changes them.
  // Keys never leave the server, and only an admin sees the rest of a provider's settings, such as
  // the address of a self-hosted server.
  app.get('/api/v1/providers', guard({ sessionOnly: true }), async (c) => {
    const authCtx = sessionAuth(c);
    const rows = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const stored = await tx
        .select({
          id: providerConfigs.id,
          family: providerConfigs.family,
          provider: providerConfigs.provider,
          enabled: providerConfigs.enabled,
          settings: providerConfigs.settings,
          encryptedCredentials: providerConfigs.encryptedCredentials,
          lastTestedAt: providerConfigs.lastTestedAt,
          lastTestStatus: providerConfigs.lastTestStatus,
          updatedAt: providerConfigs.updatedAt,
        })
        .from(providerConfigs)
        .where(eq(providerConfigs.tenantId, authCtx.tenantId));
      const dek = stored.some((r) => r.encryptedCredentials)
        ? await getOrCreateTenantDek(tx, runtime.crypto, authCtx.tenantId)
        : null;
      // A key counts only if it can be read, as in the investigation, so the page and the plan
      // say a key is missing exactly when the checks will find none.
      return stored.map(({ encryptedCredentials, ...row }) => {
        const credentials = dek
          ? readCredentials(runtime.crypto, dek, authCtx.tenantId, { ...row, encryptedCredentials })
          : {};
        return {
          ...row,
          hasCredentials: Boolean(apiKeyOf(credentials)),
          keyUnreadable: credentials === null,
        };
      });
    });
    const [sanctions] = await runtime.db
      .select({ count: count() })
      .from(sanctionsEntries)
      .where(eq(sanctionsEntries.tenantId, authCtx.tenantId));
    const admin = isAdminRole(authCtx.role);
    return c.json({
      catalog: PROVIDER_CATALOG,
      configured: admin ? rows : rows.map(memberView),
      models: planModels(rows.map((r) => ({ ...r, hasKey: r.hasCredentials }))),
      sanctionsIndexCount: sanctions?.count ?? 0,
    });
  });

  app.put('/api/v1/providers', guard({ sessionOnly: true, roles: ADMIN_ROLES }), async (c) => {
    const authCtx = sessionAuth(c);
    const parsed = ProviderSaveSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'validation_error' }, 400);
    const { family, provider, enabled, credentials } = parsed.data;

    let settings: Record<string, unknown> = parsed.data.settings;
    let judgeModelIds: string[] = [];
    if (family === 'model') {
      if (!isTextModelProvider(provider)) {
        return c.json({ error: 'validation_error', message: 'This is not a text-model provider.' }, 400);
      }
      const model = TextModelSettingsSchema.safeParse(settings);
      if (!model.success) {
        const issue = model.error.issues[0];
        const message =
          issue?.path[0] === 'judgeModelIds' ? `Judging models: ${issue.message}` : issue?.message;
        return c.json({ error: 'validation_error', message }, 400);
      }
      settings = model.data;
      judgeModelIds = model.data.judgeModelIds ?? [];
    } else if (settings['judgeModelIds'] !== undefined) {
      return c.json(
        { error: 'validation_error', message: 'Judging models: Only a text-model provider can judge.' },
        400,
      );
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
      // A model that judges but cannot be asked sends every judged check to a person, so it is refused here.
      if (!encryptedCredentials && needsApiKey(provider)) {
        if (judgeModelIds.length > 0) return "Judging models: add this provider's API key first.";
        if (enabled && family === 'decision_model')
          return "Add this provider's API key before turning it on.";
      }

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

    if (typeof saved === 'string') return c.json({ error: 'validation_error', message: saved }, 400);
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
