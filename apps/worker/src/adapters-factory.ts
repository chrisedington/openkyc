import { eq } from 'drizzle-orm';
import {
  AiSdkModelAdapter,
  BuiltinDeviceIpAdapter,
  DeterministicDecisionAdapter,
  DeterministicModelAdapter,
  EuViesVatAdapter,
  FixtureMediaAdapter,
  FixtureRegistryAdapter,
  FranceEntreprisesAdapter,
  GdeltMediaAdapter,
  GleifAdapter,
  LocalSanctionsAdapter,
  OpenSanctionsAdapter,
  TypeSafeJevAdapter,
  UkCompaniesHouseAdapter,
  type DecisionModelAdapter,
  type LlmGatewayProvider,
  type MediaSearchAdapter,
  type ModelAdapter,
  type RegistryAdapter,
  type ScreeningAdapter,
} from '@openkyc/adapters';
import type { AgentAdapters } from '@openkyc/agents';
import {
  getOrCreateTenantDek,
  providerConfigs,
  sanctionsEntries,
  type DbRuntime,
  type TenantTx,
} from '@openkyc/db';

/**
 * Resolves a tenant's configured provider-neutral adapters from encrypted tenant settings.
 * No hosted vendor is required: unconfigured families degrade to free official APIs or deterministic fallbacks.
 */
export async function buildTenantAgentAdapters(
  runtime: DbRuntime,
  tx: TenantTx,
  tenantId: string,
): Promise<AgentAdapters> {
  const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
  const rows = await tx.select().from(providerConfigs).where(eq(providerConfigs.tenantId, tenantId));

  const enabledConfigs = rows.filter((r) => r.enabled);
  const decryptCreds = (enc: string | null): Record<string, string> => {
    if (!enc) return {};
    try {
      return runtime.crypto.decryptJson<Record<string, string>>(dek, tenantId, enc);
    } catch {
      return {};
    }
  };

  // Registries: include fixture fallback in dev/test plus free official registries when configured
  const registries: RegistryAdapter[] = [];
  const isDevOrTest = process.env['APP_ENV'] !== 'production' && process.env['NODE_ENV'] !== 'production';

  for (const cfg of enabledConfigs.filter((c) => c.family === 'registry')) {
    const creds = decryptCreds(cfg.encryptedCredentials);
    if (cfg.provider === 'uk-companies-house' && creds['apiKey']) {
      registries.push(new UkCompaniesHouseAdapter({ apiKey: creds['apiKey'] }));
    } else if (cfg.provider === 'gleif') {
      registries.push(new GleifAdapter());
    } else if (cfg.provider === 'france-annuaire') {
      registries.push(new FranceEntreprisesAdapter());
    } else if (cfg.provider === 'eu-vies-vat') {
      registries.push(new EuViesVatAdapter());
    }
  }
  if (isDevOrTest || registries.length === 0) {
    registries.push(new FixtureRegistryAdapter());
  }

  // Screening: OpenSanctions if configured, otherwise zero-cost Local Sanctions Index in Postgres
  let screening: ScreeningAdapter;
  const openSanctionsCfg = enabledConfigs.find(
    (c) => c.family === 'screening' && c.provider === 'opensanctions',
  );
  if (openSanctionsCfg) {
    const creds = decryptCreds(openSanctionsCfg.encryptedCredentials);
    const baseUrl =
      typeof openSanctionsCfg.settings['baseUrl'] === 'string'
        ? openSanctionsCfg.settings['baseUrl']
        : undefined;
    screening = new OpenSanctionsAdapter({ baseUrl, apiKey: creds['apiKey'] });
  } else {
    screening = new LocalSanctionsAdapter(async () => {
      const list = await runtime.db.select().from(sanctionsEntries).limit(5000);
      return list.map((e) => ({
        id: e.id,
        sourceList: e.sourceList,
        category: e.category as 'sanctions' | 'pep' | 'watchlist',
        entityType: e.entityType as 'person' | 'company',
        primaryName: e.primaryName,
        aliases: e.aliases,
        birthYear: e.birthYear ?? undefined,
        nationality: e.nationality ?? undefined,
        programs: e.programs,
        sourceUrl: e.sourceUrl ?? undefined,
      }));
    });
  }

  // Adverse media: GDELT if enabled, otherwise offline fixture media
  const gdeltCfg = enabledConfigs.find((c) => c.family === 'media' && c.provider === 'gdelt-media');
  const media: MediaSearchAdapter = gdeltCfg ? new GdeltMediaAdapter() : new FixtureMediaAdapter();

  // System One Decision Model: TypeSafe Jev if configured, otherwise deterministic rules
  let decisionModel: DecisionModelAdapter = new DeterministicDecisionAdapter();
  const jevCfg = enabledConfigs.find((c) => c.family === 'decision_model' && c.provider === 'typesafe-jev');
  if (jevCfg) {
    const creds = decryptCreds(jevCfg.encryptedCredentials);
    if (creds['apiKey']) {
      decisionModel = new TypeSafeJevAdapter({
        apiKey: creds['apiKey'],
        model: typeof jevCfg.settings['model'] === 'string' ? jevCfg.settings['model'] : 'jev',
      });
    }
  }

  // Generative LLM: OpenRouter / Vercel AI Gateway / Ollama if configured, otherwise deterministic extractor
  let llm: ModelAdapter = new DeterministicModelAdapter();
  const llmCfg = enabledConfigs.find((c) => c.family === 'model');
  if (llmCfg) {
    const creds = decryptCreds(llmCfg.encryptedCredentials);
    const provider = llmCfg.provider as LlmGatewayProvider;
    const modelId =
      typeof llmCfg.settings['modelId'] === 'string' ? llmCfg.settings['modelId'] : 'openai/gpt-4o-mini';
    if (provider === 'ollama' || creds['apiKey']) {
      llm = new AiSdkModelAdapter({
        provider,
        modelId,
        apiKey: creds['apiKey'],
        baseUrl: typeof llmCfg.settings['baseUrl'] === 'string' ? llmCfg.settings['baseUrl'] : undefined,
      });
    }
  }

  const devCfg = enabledConfigs.find((c) => c.family === 'device_ip');
  const geoLookupUrl =
    typeof devCfg?.settings['geoLookupUrl'] === 'string' ? devCfg.settings['geoLookupUrl'] : undefined;

  return {
    registries,
    screening,
    media,
    decisionModel,
    llm,
    deviceIp: new BuiltinDeviceIpAdapter({ geoLookupUrl }),
  };
}
