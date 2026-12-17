import { eq } from 'drizzle-orm';
import {
  AiSdkDecisionAdapter,
  AiSdkModelAdapter,
  ConsensusDecisionAdapter,
  UnavailableDecisionAdapter,
  BuiltinDeviceIpAdapter,
  DeterministicDecisionAdapter,
  DeterministicModelAdapter,
  DiditRecordsAdapter,
  TwilioIdentityMatchAdapter,
  VerifyNowRecordsAdapter,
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
  type AiSdkModelConfig,
  type MediaSearchAdapter,
  type RecordCheckAdapter,
  type RegistryAdapter,
  type ScreeningAdapter,
} from '@openkyc/adapters';
import type { AgentAdapters } from '@openkyc/agents';
import { planModels, planSources, type TextModelProvider } from '@openkyc/core';
import { apiKeyOf, readCredentials } from './provider-credentials.ts';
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
  // Each row's key is read once, so one that cannot be read is logged once.
  const apiKeys = new Map(
    rows.map((r) => [r.id, apiKeyOf(readCredentials(runtime.crypto, dek, tenantId, r))]),
  );
  const apiKeyFor = (row: { id: string }): string | undefined => apiKeys.get(row.id);

  // Which sources run comes from planSources, the same function the setup checklist reads. A
  // workspace holds one row per provider, so each provider's key is its row's.
  const setups = rows.map((r) => ({
    id: r.id,
    family: r.family,
    provider: r.provider,
    enabled: r.enabled,
    hasKey: Boolean(apiKeyFor(r)),
    settings: r.settings,
  }));
  const keys = new Map(setups.map((s) => [`${s.family}:${s.provider}`, apiKeyFor(s)]));
  const keyOf = (family: string, provider: string) => keys.get(`${family}:${provider}`);
  const sources = planSources(setups, { fixtures: options.allowFixtures });

  const registries = sources.registries.map((source): RegistryAdapter => {
    switch (source) {
      // The plan names Companies House only when it has a key.
      case 'uk-companies-house':
        return new UkCompaniesHouseAdapter({ apiKey: keyOf('registry', source) ?? '' });
      case 'gleif':
        return new GleifAdapter();
      case 'france-annuaire':
        return new FranceEntreprisesAdapter();
      case 'eu-vies-vat':
        return new EuViesVatAdapter();
      case 'fixture':
        return new FixtureRegistryAdapter();
    }
  });

  const screening: ScreeningAdapter =
    sources.screening.kind === 'opensanctions'
      ? new OpenSanctionsAdapter({
          baseUrl: sources.screening.baseUrl,
          apiKey: keyOf('screening', 'opensanctions'),
        })
      : localSanctions(runtime.db, tenantId);

  const media: MediaSearchAdapter | null =
    sources.media === 'gdelt-media'
      ? new GdeltMediaAdapter()
      : sources.media === 'fixture'
        ? new FixtureMediaAdapter()
        : null;

  // Who judges and who summarises comes from planModels, the same function the Providers page shows.
  // The plan only names a hosted provider that has a key, so the empty fallback is never sent.
  const textModel = (provider: TextModelProvider, modelId: string): AiSdkModelConfig =>
    provider === 'ollama'
      ? { provider, modelId }
      : { provider, modelId, apiKey: keyOf('model', provider) ?? '' };
  const plan = planModels(setups);
  const judges = plan.judges.map((judge): DecisionModelAdapter => {
    if (judge.kind === 'unavailable') return new UnavailableDecisionAdapter(judge.id, judge.why);
    if (judge.kind === 'jev') {
      return new TypeSafeJevAdapter({
        apiKey: keyOf('decision_model', judge.provider) ?? '',
        model: judge.model,
      });
    }
    return new AiSdkDecisionAdapter(textModel(judge.provider, judge.modelId));
  });
  const summaryModel = plan.summary
    ? new AiSdkModelAdapter(textModel(plan.summary.provider, plan.summary.modelId))
    : null;
  const llm = summaryModel ?? new DeterministicModelAdapter();
  const [onlyJudge] = judges;
  const decisionModel: DecisionModelAdapter =
    judges.length > 1
      ? new ConsensusDecisionAdapter(judges)
      : (onlyJudge ?? new DeterministicDecisionAdapter());

  // The plan names a record provider only when it has a key and a check turned on.
  const records = sources.records.map((source) => {
    const apiKey = keyOf('identity_records', source.provider) ?? '';
    const adapter: RecordCheckAdapter =
      source.provider === 'verifynow'
        ? new VerifyNowRecordsAdapter({ apiKey })
        : source.provider === 'twilio'
          ? new TwilioIdentityMatchAdapter({ apiKey })
          : new DiditRecordsAdapter({ apiKey });
    return { adapter, services: source.services };
  });

  return {
    registries,
    screening,
    media,
    records,
    decisionModel,
    llm,
    // The address was placed when the applicant submitted; the investigation reuses that place.
    deviceIp: new BuiltinDeviceIpAdapter(),
  };
}
