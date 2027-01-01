import { randomUUID } from 'node:crypto';
import {
  consensusReviewReason,
  deviceIpReasonCodes,
  evaluatePolicy,
  evaluateQuestionnaire,
  evaluateWorkflowBranches,
  isOpenScreeningStatus,
  sessionOrigin,
  validateRecommendationCitations,
  type AgentRecommendation,
  type CheckKind,
  type CheckResult,
  type DeviceIpSnapshot,
  type RecommendationClaim,
  plural,
} from '@openkyc/core';
import { askUntilFirstFailure } from './judge.ts';
import {
  EvidenceLedger,
  runDocumentSpecialist,
  runRecordsSpecialist,
  runRegistryAndOwnershipSpecialist,
  runScreeningAndMediaSpecialist,
} from './specialists.ts';
import type { AgentAdapters, CaseInvestigationInput, CaseInvestigationOutput } from './types.ts';

const PROMPT_VERSION = 'openkyc-agent-1.0';

/**
 * Orchestrates a complete KYC or KYB case investigation:
 * 1. Plans checks against the pinned policy & workflow
 * 2. Runs scoped specialists (document, registry/UBO, screening/media, questionnaire, device/IP)
 * 3. Evaluates policy & workflow branches in deterministic code
 * 4. Builds a recommendation and enforces "no citation, no claim" in code
 */
export async function runCaseInvestigation(
  input: CaseInvestigationInput,
  configured: AgentAdapters,
): Promise<CaseInvestigationOutput> {
  const adapters: AgentAdapters = {
    ...configured,
    decisionModel: askUntilFirstFailure(configured.decisionModel),
  };
  const startedAt = Date.now();
  const now = input.now ?? new Date();
  const ledger = new EvidenceLedger(now);
  const allChecks: CheckResult[] = [];
  const rawClaims: RecommendationClaim[] = [];
  let extraRiskPoints = 0;

  ledger.addTrace({
    kind: 'plan',
    specialist: 'case_agent',
    title: `Planned ${input.subjectType.toUpperCase()} investigation under ${input.policy.slug} v${input.policy.version}`,
    resultSummary: `Required checks: ${input.policy.requiredChecks.join(', ')}`,
    tone: 'neutral',
    durationMs: 2,
    evidenceIds: [],
  });

  // 1. Document & PoA specialist
  const docRes = await runDocumentSpecialist(input, adapters, ledger);
  allChecks.push(...docRes.checks);
  rawClaims.push(...docRes.claims);

  // 2. Registry & recursive UBO specialist (KYB)
  const regRes = await runRegistryAndOwnershipSpecialist(input, adapters, ledger);
  allChecks.push(...regRes.checks);
  rawClaims.push(...regRes.claims);

  // 3. Questionnaire specialist
  const qFlags = { review: false, edd: false, secondApproval: false };
  const secondApprovalReasons: string[] = [];
  if (input.questionnaire) {
    const qEval = evaluateQuestionnaire(input.questionnaire.template, input.questionnaire.answers);
    extraRiskPoints += qEval.riskPoints;
    qFlags.review = qEval.requiresReview;
    qFlags.edd = qEval.requiresEdd;
    qFlags.secondApproval = qEval.requiresSecondApproval;
    for (const rule of qEval.triggeredRules) {
      if (rule.effect === 'require_second_approval') secondApprovalReasons.push(rule.reason);
    }

    const qEv = ledger.addEvidence({
      kind: 'questionnaire_submission',
      title: input.questionnaire.template.name,
      source: 'Applicant questionnaire submission',
      metadata: {
        valid: qEval.valid,
        triggeredRules: qEval.triggeredRules,
        riskPoints: qEval.riskPoints,
      },
    });

    const qStatus: CheckResult['status'] = !qEval.valid
      ? 'failed'
      : qEval.requiresReview
        ? 'review'
        : 'passed';

    allChecks.push({
      id: `chk_q_${randomUUID().slice(0, 8)}`,
      kind: 'questionnaire',
      label: 'Questionnaire',
      status: qStatus,
      detail: !qEval.valid
        ? qEval.invalidFieldIds.length > 0
          ? `Invalid answers for ${plural(qEval.invalidFieldIds.length, 'field', 'fields')}`
          : `Missing ${plural(qEval.missingRequiredFieldIds.length, 'required field', 'required fields')}`
        : qEval.triggeredRules.length > 0
          ? `${plural(qEval.triggeredRules.length, 'compliance rule', 'compliance rules')} triggered`
          : 'Completed · no risk rules triggered',
      evidenceIds: [qEv.id],
      riskPoints: 0,
      warnings: qEval.triggeredRules.map((r) => r.reason),
      reasonCodes: [
        ...(qEval.valid ? [] : ['QUESTIONNAIRE_INCOMPLETE' as const]),
        ...(qEval.triggeredRules.length > 0 ? ['QUESTIONNAIRE_RULE_TRIGGERED' as const] : []),
      ],
      data: { triggeredRules: qEval.triggeredRules },
    });

    if (qEval.triggeredRules.length > 0) {
      rawClaims.push({
        text: `Questionnaire triggered ${plural(qEval.triggeredRules.length, 'compliance rule', 'compliance rules')}: ${qEval.triggeredRules[0]?.reason ?? 'review required'}`,
        evidenceIds: [qEv.id],
        tone: 'warning',
      });
    }
  }

  // 4. Device & IP intelligence specialist
  let deviceIpReport: DeviceIpSnapshot | null = null;
  if (input.deviceIpInput) {
    const t0 = Date.now();
    deviceIpReport = await adapters.deviceIp.analyze({
      ...input.deviceIpInput,
      documentCountry: docRes.documentCountry,
      addressCountry: input.person?.address?.country ?? input.business?.jurisdiction,
    });
    const devEv = ledger.addEvidence({
      kind: 'device_ip_snapshot',
      title: `Device & IP · ${deviceIpReport.browser} on ${deviceIpReport.os}`,
      source: adapters.deviceIp.descriptor.name,
      metadata: {
        countryCode: deviceIpReport.countryCode,
        isVpnOrTor: deviceIpReport.isVpnOrTor,
        isDataCenter: deviceIpReport.isDataCenter,
        warnings: deviceIpReport.warnings,
      },
    });
    const devStatus: CheckResult['status'] = deviceIpReport.warnings.length > 0 ? 'review' : 'passed';
    allChecks.push({
      id: `chk_dev_${randomUUID().slice(0, 8)}`,
      kind: 'device_ip',
      label: 'Device & IP',
      status: devStatus,
      detail:
        deviceIpReport.warnings.length === 0
          ? `${deviceIpReport.browser} on ${deviceIpReport.os} · ${sessionOrigin(deviceIpReport)}`
          : (deviceIpReport.warnings[0] ?? 'Network signal flagged'),
      evidenceIds: [devEv.id],
      riskPoints: deviceIpReport.riskPoints,
      warnings: deviceIpReport.warnings,
      reasonCodes: deviceIpReasonCodes(deviceIpReport),
      data: { report: deviceIpReport },
    });
    ledger.addTrace({
      kind: 'tool',
      specialist: 'device_ip',
      title: 'Analyzed session device and IP intelligence',
      toolCall: `${adapters.deviceIp.descriptor.id}.analyze()`,
      resultSummary:
        deviceIpReport.warnings.length === 0 ? 'Clean session signals' : deviceIpReport.warnings.join('; '),
      tone: devStatus === 'passed' ? 'approved' : 'review',
      durationMs: Date.now() - t0,
      evidenceIds: [devEv.id],
    });
  }

  // 5. Sanctions, PEP & Adverse Media specialist
  const screeningTargets = [...regRes.screeningTargets];
  if (input.subjectType === 'person' && input.person) {
    const birthYear = input.person.dateOfBirth
      ? Number.parseInt(input.person.dateOfBirth.slice(0, 4), 10)
      : undefined;
    screeningTargets.push({
      name: input.person.fullName,
      kind: 'person',
      birthYear: Number.isFinite(birthYear) ? birthYear : undefined,
      nationality: input.person.nationality,
      role: 'Applicant',
    });
  }

  // 5b. Record checks, when the flow asks for them: a person's details against official records.
  if (input.subjectType === 'person' && input.policy.requiredChecks.includes('identity_records')) {
    const records = await runRecordsSpecialist(
      input,
      docRes.checks.find((c) => c.kind === 'id_document'),
      adapters.records ?? [],
      ledger,
    );
    allChecks.push(records.check);
    if (records.claim) rawClaims.push(records.claim);
  }

  const runMedia = input.policy.requiredChecks.includes('adverse_media');
  const screenRes = await runScreeningAndMediaSpecialist(
    screeningTargets,
    adapters,
    ledger,
    runMedia,
    input.priorScreeningMatches,
  );
  const decisionMatches = [...screenRes.matches, ...screenRes.retained];
  const pendingMatchCount = decisionMatches.filter((m) => isOpenScreeningStatus(m.status)).length;
  const screenedNames = new Set(screenRes.screenedNames.map((name) => name.toLowerCase()));
  for (const node of regRes.ownershipNodes) node.screened = screenedNames.has(node.name.toLowerCase());
  allChecks.push(...screenRes.checks);
  rawClaims.push(...screenRes.claims);

  // 6. Workflow branches + Policy evaluation (deterministic code)
  const checkStatuses: Partial<Record<CheckKind, CheckResult['status']>> = {};
  for (const check of allChecks) {
    checkStatuses[check.kind] = check.status;
  }

  const prelimScore = allChecks.reduce((acc, c) => acc + c.riskPoints, extraRiskPoints);
  // A person can hold one passport, declare another nationality and live in a third country, and a
  // business can be owned from abroad; a high-risk list or a country branch applies if any is on it.
  const subjectCountries = [
    input.business?.jurisdiction,
    input.person?.nationality,
    input.person?.idCountry,
    input.person?.address?.country,
    docRes.documentCountry,
    ...regRes.ownershipNodes.map((node) => node.jurisdiction),
  ];

  const branchResult = evaluateWorkflowBranches(input.workflow, {
    countries: subjectCountries,
    riskScore: Math.min(100, prelimScore),
    questionnaireFlags: qFlags,
    checkStatuses,
    possibleMatchCount: pendingMatchCount,
    deviceIsVpnOrTor: Boolean(deviceIpReport?.isVpnOrTor),
  });

  secondApprovalReasons.push(...branchResult.forceSecondApprovalReasons);
  const tooFewJudges = consensusReviewReason(input.policy, adapters.decisionModel.judgingModels);
  const reviewReasons = [
    ...branchResult.forceReviewReasons,
    ...(qFlags.review ? ['Questionnaire rules routed this case to human review.'] : []),
    ...(tooFewJudges ? [tooFewJudges] : []),
  ];
  const policyEval = evaluatePolicy({
    policy: input.policy,
    checks: allChecks,
    matches: decisionMatches,
    subjectCountries,
    extraRiskPoints,
    forceReviewReasons: reviewReasons,
  });

  // 7. Build summary & enforce code-level citation grounding
  const summary = await adapters.llm.summarizeCaseForReviewer({
    subjectType: input.subjectType,
    checkSummaries: allChecks.map((c) => ({
      label: c.label,
      status: c.status,
      detail: c.detail,
      evidenceIds: c.evidenceIds,
    })),
    pendingMatchCount,
    riskLevel: policyEval.riskLevel,
  });

  const proposedAction: AgentRecommendation['proposedAction'] = policyEval.eligibleForAutoApprove
    ? 'approve'
    : allChecks.some((c) => c.status === 'failed')
      ? 'review'
      : screenRes.incomplete || pendingMatchCount > 0 || policyEval.riskLevel !== 'low'
        ? 'review'
        : 'approve';

  const rawRecommendation: AgentRecommendation = {
    proposedAction,
    headline: summary.headline,
    riskLevel: policyEval.riskLevel,
    riskScore: policyEval.riskScore,
    claims: rawClaims,
    policyNotes: [...policyEval.policyNotes, ...summary.notes],
    modelId: adapters.llm.modelId,
    promptVersion: PROMPT_VERSION,
  };

  const evidence = ledger.getEvidence();
  const validated = validateRecommendationCitations(rawRecommendation, evidence);

  ledger.addTrace({
    kind: 'handoff',
    specialist: 'case_agent',
    title: policyEval.eligibleForAutoApprove
      ? 'Prepared low-risk policy auto-approval'
      : 'Handed recommendation and evidence to reviewer',
    resultSummary: `${plural(validated.recommendation.claims.length, 'cited claim', 'cited claims')} · Risk ${policyEval.riskLevel} (${policyEval.riskScore}/100)`,
    tone: policyEval.eligibleForAutoApprove ? 'approved' : 'review',
    durationMs: Date.now() - startedAt,
    evidenceIds: evidence.map((e) => e.id),
  });

  return {
    evidence,
    checks: allChecks,
    ownershipNodes: regRes.ownershipNodes,
    screeningMatches: screenRes.matches,
    screenedNames: screenRes.screenedNames,
    deviceIpReport,
    recommendation: validated.recommendation,
    rejectedClaimCount: validated.rejectedClaims.length,
    trace: ledger.getTrace(),
    riskLevel: policyEval.riskLevel,
    riskScore: policyEval.riskScore,
    allChecksPassed: policyEval.allChecksPassed,
    eligibleForAutoApprove: policyEval.eligibleForAutoApprove,
    reviewReasons,
    secondApprovalReasons: [...new Set(secondApprovalReasons)],
    tags: branchResult.tags,
    modelId: adapters.llm.modelId,
    decisionModelId: adapters.decisionModel.descriptor.id,
    promptVersion: PROMPT_VERSION,
    durationMs: Date.now() - startedAt,
  };
}
