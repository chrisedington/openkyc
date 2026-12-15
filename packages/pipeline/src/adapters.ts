import { eq } from 'drizzle-orm';
import {
  AiSdkDecisionAdapter,
  AiSdkModelAdapter,
  ConsensusDecisionAdapter,
  UnavailableDecisionAdapter,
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
  type RegistryAdapter,
  type ScreeningAdapter,
} from '@openkyc/adapters';
import type { AgentAdapters } from '@openkyc/agents';
import { planModels } from '@openkyc/core';
import {
  getOrCreateTenantDek,
  providerConfigs,
  sanctionsEntries,
  type DbRuntime,
  type OpenKycDb,
  type TenantTx,
} from '@openkyc/db';

export interface PipelineOptions {
  /**
   * Fixture registries and media stand in for unconfigured providers so a development install
   * shows realistic cases. Never in production: there an unconfigured provider means the check
   * does not run, and the case goes to a person.
   */
  allowFixtures: boolean;
}

/** Fixtures are allowed only when the environment says development or test outright. */
export function pipelineOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): PipelineOptions {
  const appEnv = (env['APP_ENV'] ?? '').toLowerCase();
  return { allowFixtures: appEnv === 'development' || appEnv === 'test' };
}

/** Screens against every entry the workspace imported, and nothing another workspace did. */
function localSanctions(db: OpenKycDb, tenantId: string): ScreeningAdapter {
  return new LocalSanctionsAdapter(async () => {
    const list = await db.select().from(sanctionsEntries).where(eq(sanctionsEntries.tenantId, tenantId));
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

function stringSetting(settings: Record<string, unknown>, key: string): string | undefined {
  const value = settings[key];
  return typeof value === 'string' && value.trim() ? value : undefined;
}

/**
 * Resolves a tenant's configured providers from its encrypted settings. No hosted vendor is
 * required: screening falls back to the local sanctions index, and the decision and language
 * models fall back to deterministic rules.
 */
export async function buildTenantAdapters(
  runtime: DbRuntime,
  tx: TenantTx,
  tenantId: string,
  options: PipelineOptions,
): Promise<AgentAdapters> {
  const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
  const rows = await tx.select().from(providerConfigs).where(eq(providerConfigs.tenantId, tenantId));
  const enabled = rows.filter((r) => r.enabled);
  const credentialsOf = (encrypted: string | null): Record<string, string> => {
    if (!encrypted) return {};
    try {
      return runtime.crypto.decryptJson<Record<string, string>>(dek, tenantId, encrypted);
    } catch {
      return {};
    }
  };

  const registries: RegistryAdapter[] = [];
  for (const cfg of enabled.filter((c) => c.family === 'registry')) {
    const creds = credentialsOf(cfg.encryptedCredentials);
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
  if (options.allowFixtures) registries.push(new FixtureRegistryAdapter());

  const openSanctions = enabled.find((c) => c.family === 'screening' && c.provider === 'opensanctions');
  const screening: ScreeningAdapter = openSanctions
    ? new OpenSanctionsAdapter({
        baseUrl: stringSetting(openSanctions.settings, 'baseUrl'),
        apiKey: credentialsOf(openSanctions.encryptedCredentials)['apiKey'],
      })
    : localSanctions(runtime.db, tenantId);

  const gdelt = enabled.find((c) => c.family === 'media' && c.provider === 'gdelt-media');
  const media: MediaSearchAdapter | null = gdelt
    ? new GdeltMediaAdapter()
    : options.allowFixtures
      ? new FixtureMediaAdapter()
      : null;

  // Who judges and who summarises comes from planModels, the same function the Providers page shows.
  const keys = new Map(
    rows.map((r) => [`${r.family}:${r.provider}`, credentialsOf(r.encryptedCredentials)['apiKey']]),
  );
  const keyOf = (family: string, provider: string) => keys.get(`${family}:${provider}`);
  const settingsOf = (family: string, provider: string) =>
    rows.find((r) => r.family === family && r.provider === provider)?.settings ?? {};
  const plan = planModels(
    rows.map((r) => ({
      family: r.family,
      provider: r.provider,
      enabled: r.enabled,
      hasKey: Boolean(keyOf(r.family, r.provider)),
      settings: r.settings,
    })),
  );
  const judges = plan.judges.map((judge): DecisionModelAdapter => {
    if (judge.kind === 'unavailable') return new UnavailableDecisionAdapter(judge.id, judge.why);
    if (judge.kind === 'jev') {
      return new TypeSafeJevAdapter({
        apiKey: keyOf('decision_model', judge.provider) ?? '',
        model: judge.model,
      });
    }
    return new AiSdkDecisionAdapter({
      provider: judge.provider as LlmGatewayProvider,
      modelId: judge.modelId,
      apiKey: keyOf('model', judge.provider),
      baseUrl: stringSetting(settingsOf('model', judge.provider), 'baseUrl'),
    });
  });
  const summaryModel = plan.summary
    ? new AiSdkModelAdapter({
        provider: plan.summary.provider as LlmGatewayProvider,
        modelId: plan.summary.modelId,
        apiKey: keyOf('model', plan.summary.provider),
        baseUrl: stringSetting(settingsOf('model', plan.summary.provider), 'baseUrl'),
      })
    : null;
  const llm = summaryModel ?? new DeterministicModelAdapter();
  const [onlyJudge] = judges;
  const decisionModel: DecisionModelAdapter =
    judges.length > 1
      ? new ConsensusDecisionAdapter(judges)
      : (onlyJudge ?? new DeterministicDecisionAdapter());

  const deviceCfg = enabled.find((c) => c.family === 'device_ip');
  return {
    registries,
    screening,
    media,
    decisionModel,
    llm,
    deviceIp: new BuiltinDeviceIpAdapter({
      geoLookupUrl: deviceCfg ? stringSetting(deviceCfg.settings, 'geoLookupUrl') : undefined,
    }),
  };
}
