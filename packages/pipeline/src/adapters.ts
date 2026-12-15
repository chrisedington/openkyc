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
  type ModelAdapter,
  type RegistryAdapter,
  type ScreeningAdapter,
} from '@openkyc/adapters';
import type { AgentAdapters } from '@openkyc/agents';
import { JudgeModelIdsSchema } from '@openkyc/core';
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

/** Checked when saved; a stored list that no longer parses fails the investigation rather than shrinking. */
function judgeModelIdsOf(settings: Record<string, unknown>): string[] | 'invalid' {
  const value = settings['judgeModelIds'];
  if (value === undefined) return [];
  const parsed = JudgeModelIdsSchema.safeParse(value);
  return parsed.success ? parsed.data : 'invalid';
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

  // Every configured decision model judges: Jev, and the judging models any text-model provider
  // lists. Two or more answer together and the most cautious answer counts; with none, the built-in
  // rules judge.
  const judges: DecisionModelAdapter[] = [];
  const jev = enabled.find((c) => c.family === 'decision_model' && c.provider === 'typesafe-jev');
  const jevKey = jev ? credentialsOf(jev.encryptedCredentials)['apiKey'] : undefined;
  // A model set to judge that cannot be asked stays in the panel and fails every question, so the
  // checks that need it go to a person rather than it being left out unnoticed.
  if (jev) {
    judges.push(
      jevKey
        ? new TypeSafeJevAdapter({ apiKey: jevKey, model: stringSetting(jev.settings, 'model') ?? 'jev' })
        : new UnavailableDecisionAdapter('typesafe-jev', 'it has no usable API key'),
    );
  }

  // The first usable provider, in a fixed order, writes the reviewer summary.
  let summaryModel: ModelAdapter | null = null;
  const textProviders = enabled
    .filter((c) => c.family === 'model')
    .toSorted((a, b) => a.provider.localeCompare(b.provider));
  for (const cfg of textProviders) {
    const provider = cfg.provider as LlmGatewayProvider;
    const apiKey = credentialsOf(cfg.encryptedCredentials)['apiKey'];
    const baseUrl = stringSetting(cfg.settings, 'baseUrl');
    const usable = provider === 'ollama' || Boolean(apiKey);
    const modelId = stringSetting(cfg.settings, 'modelId');
    if (!summaryModel && modelId && usable) {
      summaryModel = new AiSdkModelAdapter({ provider, modelId, apiKey, baseUrl });
    }
    const judgeIds = judgeModelIdsOf(cfg.settings);
    if (judgeIds === 'invalid') {
      judges.push(
        new UnavailableDecisionAdapter(`judge:${provider}`, 'its saved judging models are not valid'),
      );
      continue;
    }
    for (const id of judgeIds) {
      judges.push(
        usable
          ? new AiSdkDecisionAdapter({ provider, modelId: id, apiKey, baseUrl })
          : new UnavailableDecisionAdapter(`judge:${provider}:${id}`, 'its provider has no usable API key'),
      );
    }
  }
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
