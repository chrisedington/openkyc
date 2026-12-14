import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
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
import { runCaseInvestigation, type AgentAdapters, type SubmittedDocumentInput } from '@openkyc/agents';
import type { BusinessProfile, PersonProfile } from '@openkyc/core';
import {
  agentRuns,
  agentTraces,
  applyCaseTransition,
  cases,
  checks,
  deviceIpReports,
  evidence,
  getOrCreateTenantDek,
  ownershipNodes,
  providerConfigs,
  questionnaireResponses,
  recommendations,
  sanctionsEntries,
  screeningMatches,
  subjects,
  withTenant,
  type DbRuntime,
  type TenantTx,
} from '@openkyc/db';

async function buildAdapters(runtime: DbRuntime, tx: TenantTx, tenantId: string): Promise<AgentAdapters> {
  const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
  const rows = await tx.select().from(providerConfigs).where(eq(providerConfigs.tenantId, tenantId));
  const enabled = rows.filter((r) => r.enabled);
  const decryptCreds = (enc: string | null): Record<string, string> => {
    if (!enc) return {};
    try {
      return runtime.crypto.decryptJson<Record<string, string>>(dek, tenantId, enc);
    } catch {
      return {};
    }
  };

  const registries: RegistryAdapter[] = [];
  for (const cfg of enabled.filter((c) => c.family === 'registry')) {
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
  if (process.env['APP_ENV'] !== 'production' || registries.length === 0) {
    registries.push(new FixtureRegistryAdapter());
  }

  let screening: ScreeningAdapter;
  const osCfg = enabled.find((c) => c.family === 'screening' && c.provider === 'opensanctions');
  if (osCfg) {
    const creds = decryptCreds(osCfg.encryptedCredentials);
    screening = new OpenSanctionsAdapter({
      baseUrl: typeof osCfg.settings['baseUrl'] === 'string' ? osCfg.settings['baseUrl'] : undefined,
      apiKey: creds['apiKey'],
    });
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

  const gdeltCfg = enabled.find((c) => c.family === 'media' && c.provider === 'gdelt-media');
  const media: MediaSearchAdapter = gdeltCfg ? new GdeltMediaAdapter() : new FixtureMediaAdapter();

  let decisionModel: DecisionModelAdapter = new DeterministicDecisionAdapter();
  const jevCfg = enabled.find((c) => c.family === 'decision_model' && c.provider === 'typesafe-jev');
  if (jevCfg) {
    const creds = decryptCreds(jevCfg.encryptedCredentials);
    if (creds['apiKey']) {
      decisionModel = new TypeSafeJevAdapter({
        apiKey: creds['apiKey'],
        model: typeof jevCfg.settings['model'] === 'string' ? jevCfg.settings['model'] : 'jev',
      });
    }
  }

  let llm: ModelAdapter = new DeterministicModelAdapter();
  const llmCfg = enabled.find((c) => c.family === 'model');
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

  return {
    registries,
    screening,
    media,
    decisionModel,
    llm,
    deviceIp: new BuiltinDeviceIpAdapter(),
  };
}

export async function runInlineCaseInvestigation(
  runtime: DbRuntime,
  tenantId: string,
  caseId: string,
): Promise<void> {
  await withTenant(runtime.db, tenantId, async (tx) => {
    const [caseRow] = await tx
      .select()
      .from(cases)
      .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId)))
      .limit(1);
    if (!caseRow || caseRow.state !== 'investigating') return;

    const [subjectRow] = await tx
      .select()
      .from(subjects)
      .where(and(eq(subjects.id, caseRow.subjectId), eq(subjects.tenantId, tenantId)))
      .limit(1);
    if (!subjectRow) return;

    const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
    const profile = runtime.crypto.decryptJson<Record<string, unknown>>(
      dek,
      tenantId,
      subjectRow.encryptedProfile,
    );

    const existingEvidence = await tx
      .select()
      .from(evidence)
      .where(and(eq(evidence.caseId, caseId), eq(evidence.tenantId, tenantId)));

    const uploadedDocs: SubmittedDocumentInput[] = existingEvidence
      .filter((e) => ['document', 'selfie', 'proof_of_address', 'corporate_document'].includes(e.kind))
      .map((e) => {
        const meta = e.metadata ?? {};
        return {
          id: e.id,
          kind: e.kind === 'document' ? 'id_document' : (e.kind as SubmittedDocumentInput['kind']),
          filename: e.title,
          mrzLines: Array.isArray(meta['mrzLines']) ? (meta['mrzLines'] as string[]) : undefined,
          extractedText: typeof meta['extractedText'] === 'string' ? meta['extractedText'] : undefined,
          issueDate: typeof meta['issueDate'] === 'string' ? meta['issueDate'] : undefined,
          livenessPassed: typeof meta['livenessPassed'] === 'boolean' ? meta['livenessPassed'] : undefined,
          faceMatchScore: typeof meta['faceMatchScore'] === 'number' ? meta['faceMatchScore'] : undefined,
        };
      });

    const [qRow] = await tx
      .select()
      .from(questionnaireResponses)
      .where(and(eq(questionnaireResponses.caseId, caseId), eq(questionnaireResponses.tenantId, tenantId)))
      .limit(1);

    const [devRow] = await tx
      .select()
      .from(deviceIpReports)
      .where(and(eq(deviceIpReports.caseId, caseId), eq(deviceIpReports.tenantId, tenantId)))
      .limit(1);

    const adapters = await buildAdapters(runtime, tx, tenantId);
    const runId = `run_${randomUUID().slice(0, 12)}`;
    const output = await runCaseInvestigation(
      {
        caseId,
        tenantId,
        subjectType: caseRow.subjectType as 'person' | 'business',
        person: caseRow.subjectType === 'person' ? (profile as unknown as PersonProfile) : undefined,
        business: caseRow.subjectType === 'business' ? (profile as unknown as BusinessProfile) : undefined,
        documents: uploadedDocs,
        questionnaire: qRow ? { template: qRow.templateSnapshot, answers: qRow.answers } : undefined,
        deviceIpInput: devRow
          ? {
              ipAddress: devRow.ipAddress,
              userAgent: devRow.report.userAgent,
              fingerprintHash: devRow.fingerprintHash ?? undefined,
              timezone: devRow.report.timezone,
              language: devRow.report.language,
            }
          : undefined,
        policy: caseRow.policySnapshot,
        workflow: caseRow.workflowSnapshot,
      },
      adapters,
    );

    const offset = existingEvidence.length;
    if (output.evidence.length > 0) {
      await tx.insert(evidence).values(
        output.evidence.map((ev, idx) => ({
          id: ev.id,
          tenantId,
          caseId,
          citationNumber: offset + idx + 1,
          kind: ev.kind,
          title: ev.title,
          source: ev.source,
          metadata: ev.metadata,
          fetchedAt: new Date(ev.fetchedAt),
        })),
      );
    }

    await tx.delete(checks).where(and(eq(checks.caseId, caseId), eq(checks.tenantId, tenantId)));
    if (output.checks.length > 0) {
      await tx.insert(checks).values(
        output.checks.map((c) => ({
          id: c.id,
          tenantId,
          caseId,
          kind: c.kind,
          label: c.label,
          status: c.status,
          detail: c.detail,
          evidenceIds: c.evidenceIds,
          riskPoints: c.riskPoints,
          warnings: c.warnings,
          data: c.data,
        })),
      );
    }

    if (output.ownershipNodes.length > 0) {
      await tx
        .delete(ownershipNodes)
        .where(and(eq(ownershipNodes.caseId, caseId), eq(ownershipNodes.tenantId, tenantId)));
      await tx.insert(ownershipNodes).values(
        output.ownershipNodes.map((n) => ({
          id: n.id,
          tenantId,
          caseId,
          parentId: n.parentId,
          name: n.name,
          kind: n.kind,
          jurisdiction: n.jurisdiction ?? null,
          registrationNumber: n.registrationNumber ?? null,
          ownershipPercent: n.ownershipPercent ?? null,
          controlRoles: n.controlRoles,
          isUbo: n.isUbo,
          screened: n.screened,
          sourceEvidenceId: n.sourceEvidenceId ?? null,
        })),
      );
    }

    if (output.screeningMatches.length > 0) {
      await tx.insert(screeningMatches).values(
        output.screeningMatches.map((m) => ({
          id: m.id,
          tenantId,
          caseId,
          subjectName: m.subjectName,
          subjectBirthYear: m.subjectBirthYear ?? null,
          subjectNationality: m.subjectNationality ?? null,
          subjectRole: m.subjectRole ?? null,
          listName: m.listName,
          listCategory: m.listCategory,
          matchedName: m.matchedName,
          matchedBirthYear: m.matchedBirthYear ?? null,
          matchedNationality: m.matchedNationality ?? null,
          matchScore: m.matchScore,
          riskScore: m.riskScore,
          jevFalsePositiveProb: m.jevFalsePositiveProb ?? null,
          status: 'pending',
          evidenceId: m.evidenceId,
          sourceUrl: m.sourceUrl ?? null,
          details: m.details,
        })),
      );
    }

    await tx.insert(agentRuns).values({
      id: runId,
      tenantId,
      caseId,
      status: 'completed',
      modelId: output.modelId,
      decisionModelId: output.decisionModelId,
      promptVersion: output.promptVersion,
      toolCallCount: output.trace.filter((t) => t.kind === 'tool' || t.kind === 'decision_model').length,
      durationMs: output.durationMs,
      completedAt: new Date(),
    });

    if (output.trace.length > 0) {
      await tx.insert(agentTraces).values(
        output.trace.map((step) => ({
          id: step.id,
          tenantId,
          caseId,
          runId,
          sequence: step.sequence,
          step,
        })),
      );
    }

    await tx.insert(recommendations).values({
      id: `rec_${randomUUID().slice(0, 12)}`,
      tenantId,
      caseId,
      runId,
      payload: output.recommendation,
      rejectedClaimCount: output.rejectedClaimCount,
    });

    await tx
      .update(cases)
      .set({
        riskLevel: output.riskLevel,
        riskScore: output.riskScore,
        tags: [...new Set([...caseRow.tags, ...output.tags])],
        lastScreenedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId)));

    await applyCaseTransition(
      tx,
      tenantId,
      caseId,
      {
        type: 'investigation_completed',
        allChecksPassed: output.allChecksPassed,
        riskLevel: output.riskLevel,
        possibleMatchCount: output.screeningMatches.length,
        confirmedSanctionsCount: 0,
      },
      { kind: 'worker' },
    );
  });
}
