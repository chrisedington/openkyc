import { randomUUID } from 'node:crypto';
import { and, count, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  ADMIN_ROLES,
  assessReadiness,
  catalogEntry,
  isAdminRole,
  isRecordProvider,
  isTextModelProvider,
  keyNeededToTurnOn,
  needsApiKey,
  planModels,
  PROVIDER_CATALOG,
  providerName,
  type TextModelList,
  recordSettingsSchema,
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
import { ModelCatalogUnavailable, sharedIpLocator } from '@openkyc/adapters';
import { apiKeyOf, readCredentials } from '@openkyc/pipeline';
import type { OpenKycAuth } from './auth.ts';
import type { ServerConfig } from './config.ts';
import { createGuard, sessionAuth, userIdOf, type AppVariables } from './middleware.ts';
import { registerOpsRoutes } from './routes-ops.ts';
import { registerSanctionsRoutes } from './routes-sanctions.ts';
import { registerVersionRoutes } from './routes-versions.ts';

/** What a member who is not an admin sees of a saved provider: whether it is on, its models and its checks. */
function memberView(row: {
  family: string;
  provider: string;
  enabled: boolean;
  hasCredentials: boolean;
  keyNeeded: boolean;
  settings: Record<string, unknown>;
}) {
  const { modelId, judgeModelIds, services } = row.settings;
  return {
    family: row.family,
    provider: row.provider,
    enabled: row.enabled,
    hasCredentials: row.hasCredentials,
    keyNeeded: row.keyNeeded,
    settings: {
      ...(modelId === undefined ? {} : { modelId }),
      ...(judgeModelIds === undefined ? {} : { judgeModelIds }),
      ...(services === undefined ? {} : { services }),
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
        const entry = catalogEntry(row.provider);
        return {
          ...row,
          hasCredentials: Boolean(apiKeyOf(credentials)),
          keyUnreadable: credentials === null,
          // From the whole settings, so a member, who is not sent a yente address, sees the same.
          keyNeeded: entry ? keyNeededToTurnOn(entry, row.settings) : false,
        };
      });
    });
    const [sanctions] = await runtime.db
      .select({ count: count() })
      .from(sanctionsEntries)
      .where(eq(sanctionsEntries.tenantId, authCtx.tenantId));
    const admin = isAdminRole(authCtx.role);
    const setups = rows.map((r) => ({ ...r, hasKey: r.hasCredentials }));
    const models = planModels(setups);
    const sanctionsIndexCount = sanctions?.count ?? 0;
    return c.json({
      catalog: PROVIDER_CATALOG,
      configured: admin ? rows : rows.map(memberView),
      models,
      sanctionsIndexCount,
      // From every saved setting, before a member's view leaves some out; it names no address or key.
      readiness: assessReadiness({
        providers: setups,
        listEntries: sanctionsIndexCount,
        models,
        fixtures: config.pipeline.allowFixtures,
        deploymentMode: config.deploymentMode,
        ipLocation: sharedIpLocator().open(),
      }),
    });
  });

  // The models a provider offers, for an admin choosing them. The lists are public, so the request
  // carries no key and no case data, and every workspace gets the same answer.
  app.get(
    '/api/v1/providers/:provider/models',
    guard({ sessionOnly: true, roles: ADMIN_ROLES }),
    async (c) => {
      const provider = c.req.param('provider');
      if (!isTextModelProvider(provider)) {
        return c.json({ error: 'not_found', message: 'That provider has no models to choose.' }, 404);
      }
      // A cloud service's Ollama is its operator's, shared by every workspace: only a workspace
      // that uses it sees what it holds. Self-hosted, the admin is the operator.
      if (provider === 'ollama' && config.deploymentMode === 'cloud') {
        const { tenantId } = sessionAuth(c);
        const [ollama] = await withTenant(runtime.db, tenantId, (tx) =>
          tx
            .select({ enabled: providerConfigs.enabled })
            .from(providerConfigs)
            .where(
              and(
                eq(providerConfigs.tenantId, tenantId),
                eq(providerConfigs.family, 'model'),
                eq(providerConfigs.provider, 'ollama'),
              ),
            )
            .limit(1),
        );
        if (!ollama?.enabled) {
          return c.json(
            {
              error: 'models_not_offered',
              message:
                'Turn Ollama on for this workspace to choose from its models. Until then, type a model id.',
            },
            404,
          );
        }
      }
      try {
        const { models, fetchedAt } = await config.modelCatalog.list(provider);
        const body: TextModelList = { provider, models, fetchedAt: fetchedAt.toISOString() };
        return c.json(body);
      } catch (error) {
        if (!(error instanceof ModelCatalogUnavailable)) throw error;
        const name = providerName(provider);
        if (error.reason === 'off') {
          return c.json(
            {
              error: 'models_off',
              message: `This server does not read ${name}'s list of models. Type a model id instead.`,
            },
            503,
          );
        }
        return c.json(
          {
            error: 'models_unavailable',
            message: `${name} did not send its list of models. Type a model id instead.`,
          },
          502,
        );
      }
    },
  );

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
    } else if (family === 'identity_records') {
      if (!isRecordProvider(provider)) {
        return c.json({ error: 'validation_error', message: 'This is not a record provider.' }, 400);
      }
      const records = recordSettingsSchema(provider).safeParse(settings);
      if (!records.success) {
        return c.json({ error: 'validation_error', message: records.error.issues[0]?.message }, 400);
      }
      settings = records.data;
    } else if (settings['judgeModelIds'] !== undefined) {
      return c.json(
        { error: 'validation_error', message: 'Judging models: Only a text-model provider can judge.' },
        400,
      );
    }

    // A key made of more than one value must be written the way the provider's form says.
    const keyFormat = catalogEntry(provider)?.keyFormat;
    if (credentials && keyFormat && !new RegExp(keyFormat.pattern, 'i').test(credentials.apiKey)) {
      return c.json({ error: 'validation_error', message: keyFormat.help.split('. ')[0] + '.' }, 400);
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
        // Turned on without a key, it would send every case that asks it to a person.
        if (enabled && (family === 'decision_model' || family === 'identity_records'))
          return "Add this provider's API key before turning it on.";
      }

      // One row per provider. A save that races another's first save updates the row it made, and
      // keeps that row's key unless this save sends one.
      const [row] = await tx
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
        .onConflictDoUpdate({
          target: [providerConfigs.tenantId, providerConfigs.family, providerConfigs.provider],
          set: {
            enabled,
            settings,
            encryptedCredentials: sql`coalesce(excluded.encrypted_credentials, ${providerConfigs.encryptedCredentials})`,
            updatedAt: new Date(),
          },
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
