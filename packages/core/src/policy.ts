import {
  isOpenScreeningStatus,
  type CheckResult,
  type PolicyConfig,
  type RiskLevel,
  type ScreeningMatchRecord,
} from './types.ts';
import { countriesIn } from './countries.ts';

export const DEFAULT_KYC_POLICY: PolicyConfig = {
  id: 'pol-kyc-standard-v1',
  slug: 'kyc-standard',
  version: 1,
  name: 'KYC Standard',
  subjectType: 'person',
  requiredChecks: ['id_document', 'liveness_face', 'questionnaire', 'sanctions_pep', 'device_ip'],
  uboThresholdPercent: 25,
  proofOfAddressMaxAgeDays: 90,
  autoApprove: {
    enabled: true,
    maxRiskLevel: 'low',
    trustBuiltInLiveness: false,
    trustAddressProof: false,
    requireConsensus: false,
  },
  secondApproval: {
    requiredOnHighRisk: true,
    requiredOnDecline: false,
    requiredOnConfirmedSanctions: true,
  },
  timeouts: {
    applicantHours: 336,
    investigationMinutes: 60,
    claimLeaseMinutes: 30,
    reviewSlaHours: 24,
    secondApprovalSlaHours: 24,
  },
  retention: {
    documentImagesDays: 90,
    extractedDataDays: 1825,
  },
  highRiskCountries: ['KP', 'IR', 'MM'],
};

export const DEFAULT_KYB_POLICY: PolicyConfig = {
  id: 'pol-kyb-standard-v1',
  slug: 'kyb-standard',
  version: 1,
  name: 'KYB Standard',
  subjectType: 'business',
  requiredChecks: [
    'company_registry',
    'directors',
    'ownership_ubo',
    'corporate_documents',
    'sanctions_pep',
    'adverse_media',
    'business_activity',
    'device_ip',
  ],
  uboThresholdPercent: 25,
  proofOfAddressMaxAgeDays: 90,
  autoApprove: {
    enabled: false,
    maxRiskLevel: 'low',
    trustBuiltInLiveness: false,
    trustAddressProof: false,
    requireConsensus: false,
  },
  secondApproval: {
    requiredOnHighRisk: true,
    requiredOnDecline: false,
    requiredOnConfirmedSanctions: true,
  },
  timeouts: {
    applicantHours: 336,
    investigationMinutes: 60,
    claimLeaseMinutes: 30,
    reviewSlaHours: 24,
    secondApprovalSlaHours: 24,
  },
  retention: {
    documentImagesDays: 90,
    extractedDataDays: 1825,
  },
  highRiskCountries: ['KP', 'IR', 'MM'],
};

/**
 * The policy a case gets when its workspace has none published for it: the defaults, approving
 * nothing on its own. Automatic approval happens only where a published policy allows it.
 */
export function unpublishedPolicy(subjectType: 'person' | 'business'): PolicyConfig {
  const base = subjectType === 'business' ? DEFAULT_KYB_POLICY : DEFAULT_KYC_POLICY;
  return {
    ...base,
    autoApprove: {
      ...base.autoApprove,
      enabled: false,
      trustBuiltInLiveness: false,
      trustAddressProof: false,
    },
  };
}

export interface PolicyEvaluationInput {
  policy: PolicyConfig;
  checks: readonly CheckResult[];
  matches: readonly Pick<ScreeningMatchRecord, 'status' | 'listCategory'>[];
  /** Every country the case names: nationality, document, residence or jurisdiction, in any form. */
  subjectCountries?: readonly (string | undefined)[];
  extraRiskPoints?: number;
  forceReviewReasons?: readonly string[];
}

export interface PolicyEvaluationOutput {
  riskScore: number;
  riskLevel: RiskLevel;
  allChecksPassed: boolean;
  possibleMatchCount: number;
  confirmedSanctionsCount: number;
  eligibleForAutoApprove: boolean;
  policyNotes: string[];
}

export function riskLevelFromScore(score: number): RiskLevel {
  if (score >= 60) return 'high';
  if (score >= 25) return 'medium';
  return 'low';
}

export function evaluatePolicy(input: PolicyEvaluationInput): PolicyEvaluationOutput {
  const notes: string[] = [];
  let riskScore = input.extraRiskPoints ?? 0;

  for (const check of input.checks) {
    riskScore += check.riskPoints;
    if (check.status === 'failed') riskScore += 25;
    if (check.status === 'review') riskScore += 12;
  }

  const highRisk = countriesIn(input.subjectCountries ?? [], input.policy.highRiskCountries);
  if (highRisk.length > 0) {
    riskScore += 35;
    notes.push(
      `${highRisk.join(', ')} ${highRisk.length > 1 ? 'are' : 'is'} marked high risk in policy ${input.policy.slug} v${input.policy.version}.`,
    );
  }

  const pendingMatches = input.matches.filter((m) => isOpenScreeningStatus(m.status));
  const confirmedSanctions = input.matches.filter(
    (m) => m.status === 'confirmed_match' && m.listCategory === 'sanctions',
  );

  if (pendingMatches.length > 0) {
    riskScore += 20;
    notes.push('Your policy requires a person to confirm or dismiss every screening match.');
  }
  if (confirmedSanctions.length > 0) {
    riskScore = Math.max(riskScore, 85);
    notes.push('Confirmed sanctions match requires human decision and second approval.');
  }

  for (const reason of input.forceReviewReasons ?? []) {
    notes.push(reason);
  }

  riskScore = Math.min(100, Math.max(0, Math.round(riskScore)));
  const riskLevel = riskLevelFromScore(riskScore);

  const checkByKind = new Map(input.checks.map((c) => [c.kind, c]));
  const allRequiredPresentAndPassed = input.policy.requiredChecks.every((kind) => {
    const check = checkByKind.get(kind);
    return check !== undefined && check.status === 'passed';
  });
  const noFailedOrReviewChecks = input.checks.every((c) => c.status === 'passed' || c.status === 'skipped');
  const allChecksPassed = allRequiredPresentAndPassed && noFailedOrReviewChecks;

  const eligibleForAutoApprove =
    input.policy.autoApprove.enabled &&
    allChecksPassed &&
    pendingMatches.length === 0 &&
    confirmedSanctions.length === 0 &&
    (input.forceReviewReasons?.length ?? 0) === 0 &&
    (riskLevel === 'low' || (input.policy.autoApprove.maxRiskLevel === 'medium' && riskLevel === 'medium'));

  if (!input.policy.autoApprove.enabled) {
    notes.push(`Policy ${input.policy.slug} v${input.policy.version} requires manual review for all cases.`);
  }

  return {
    riskScore,
    riskLevel,
    allChecksPassed,
    possibleMatchCount: pendingMatches.length,
    confirmedSanctionsCount: confirmedSanctions.length,
    eligibleForAutoApprove,
    policyNotes: notes,
  };
}

/** The fewest judging models a policy that asks for a consensus accepts before approving on its own. */
export const CONSENSUS_MIN_MODELS = 2;

/**
 * Why a case waits for a person because too few models judged it, or null. It applies only to a
 * policy that approves on its own and asks for a consensus, and it counts the models that can be asked
 * in the investigation, whether or not the case had anything for them to judge.
 */
export function consensusReviewReason(policy: PolicyConfig, judgingModels: number): string | null {
  if (!policy.autoApprove.enabled || !policy.autoApprove.requireConsensus) return null;
  if (judgingModels >= CONSENSUS_MIN_MODELS) return null;
  const can = judgingModels === 0 ? 'no model can' : `only ${judgingModels} can`;
  return `Policy ${policy.slug} v${policy.version} approves on its own only when ${CONSENSUS_MIN_MODELS} or more models judge, and ${can}.`;
}
