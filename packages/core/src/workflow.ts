import { z } from 'zod';
import { CHECK_KINDS, SUBJECT_TYPES, type CheckKind, type PolicyConfig } from './types.ts';
import { COUNTRY_CODE_HINT, countriesIn, isCountryCode } from './countries.ts';

export const WORKFLOW_STEP_KINDS = [
  'id_document',
  'liveness_selfie',
  'proof_of_address',
  'questionnaire',
  'company_details',
  'registry_ownership',
  'corporate_documents',
  'sanctions_screening',
  'adverse_media',
  'device_ip',
  'identity_records',
] as const;

export type WorkflowStepKind = (typeof WORKFLOW_STEP_KINDS)[number];

export const WorkflowStepSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(WORKFLOW_STEP_KINDS),
  label: z.string().min(1).max(120),
  enabled: z.boolean().default(true),
  required: z.boolean().default(true),
  interactive: z.boolean().default(true),
  questionnaireId: z.string().optional(),
  position: z.object({ x: z.number(), y: z.number() }).optional(),
});
export type WorkflowStep = z.infer<typeof WorkflowStepSchema>;

const REASON_NEEDED = 'Write the reason reviewers will see.';

export const WorkflowBranchRuleSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1, 'Give the rule a name.').max(140, 'Keep the name under 140 characters.'),
  sourceNodeId: z.string().min(1),
  condition: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('country_in'),
      countries: z
        .array(z.string().refine(isCountryCode, COUNTRY_CODE_HINT))
        .min(1, 'Add at least one country.'),
    }),
    z.object({
      kind: z.literal('risk_score_gte'),
      threshold: z.number('Enter a score from 0 to 100.').min(0, 'At least 0.').max(100, 'At most 100.'),
    }),
    z.object({ kind: z.literal('questionnaire_flag'), flag: z.enum(['review', 'edd', 'second_approval']) }),
    z.object({
      kind: z.literal('check_status'),
      checkKind: z.enum(CHECK_KINDS),
      status: z.enum(['review', 'failed']),
    }),
    z.object({ kind: z.literal('sanctions_possible_match') }),
    z.object({ kind: z.literal('device_vpn_detected') }),
  ]),
  action: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('route_review'), reason: z.string().min(1, REASON_NEEDED) }),
    z.object({ kind: z.literal('require_second_approval'), reason: z.string().min(1, REASON_NEEDED) }),
    z.object({ kind: z.literal('add_tag'), tag: z.string().min(1, 'Write the tag.') }),
  ]),
});
export type WorkflowBranchRule = z.infer<typeof WorkflowBranchRuleSchema>;

export const WorkflowDefinitionSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1).max(80),
  name: z.string().min(1, 'Give the flow a name.').max(160, 'Keep the name under 160 characters.'),
  description: z.string().max(400).default(''),
  subjectType: z.enum(SUBJECT_TYPES),
  mode: z.enum(['simple', 'advanced']).default('simple'),
  version: z.number().int().positive().default(1),
  policyId: z.string().min(1),
  steps: z.array(WorkflowStepSchema).min(1, 'A flow needs at least one step.'),
  branches: z.array(WorkflowBranchRuleSchema).default([]),
});
export type WorkflowDefinition = z.infer<typeof WorkflowDefinitionSchema>;

export const REQUESTABLE_STEP_KINDS = [
  'id_document',
  'liveness_selfie',
  'proof_of_address',
  'corporate_documents',
  'questionnaire',
] as const;

export type RequestableStep = (typeof REQUESTABLE_STEP_KINDS)[number];

export function requestableSteps(workflow: WorkflowDefinition): RequestableStep[] {
  return REQUESTABLE_STEP_KINDS.filter((kind) =>
    workflow.steps.some((step) => step.kind === kind && step.enabled && step.interactive),
  );
}

/**
 * Steps that compare the person's home address, so a person's flow asks for it when the business
 * did not send one.
 */
export const STEPS_NEEDING_ADDRESS: ReadonlySet<WorkflowStepKind> = new Set([
  'proof_of_address',
  'identity_records',
]);

const STEP_TO_CHECKS: Record<WorkflowStepKind, readonly CheckKind[]> = {
  id_document: ['id_document'],
  liveness_selfie: ['liveness_face'],
  proof_of_address: ['proof_of_address'],
  questionnaire: ['questionnaire'],
  company_details: ['business_activity'],
  registry_ownership: ['company_registry', 'ownership_ubo', 'directors'],
  corporate_documents: ['corporate_documents'],
  sanctions_screening: ['sanctions_pep'],
  adverse_media: ['adverse_media'],
  device_ip: ['device_ip'],
  identity_records: ['identity_records'],
};

export function compileWorkflowToPolicySnapshot(
  workflow: WorkflowDefinition,
  basePolicy: PolicyConfig,
): PolicyConfig {
  const checks = new Set<CheckKind>();
  for (const step of workflow.steps) {
    if (!step.enabled) continue;
    for (const check of STEP_TO_CHECKS[step.kind]) {
      checks.add(check);
    }
  }
  const requiredChecks = checks.size > 0 ? [...checks] : basePolicy.requiredChecks;
  return {
    ...basePolicy,
    requiredChecks,
  };
}

export interface WorkflowEvalContext {
  /** Every country the case names: nationality, document, residence or jurisdiction, in any form. */
  countries: readonly (string | undefined)[];
  riskScore: number;
  questionnaireFlags: { review: boolean; edd: boolean; secondApproval: boolean };
  checkStatuses: Partial<Record<CheckKind, 'pending' | 'passed' | 'review' | 'failed' | 'skipped'>>;
  possibleMatchCount: number;
  deviceIsVpnOrTor: boolean;
}

export interface WorkflowEvalResult {
  forceReviewReasons: string[];
  forceSecondApprovalReasons: string[];
  tags: string[];
}

export function evaluateWorkflowBranches(
  workflow: WorkflowDefinition,
  ctx: WorkflowEvalContext,
): WorkflowEvalResult {
  const forceReviewReasons: string[] = [];
  const forceSecondApprovalReasons: string[] = [];
  const tags = new Set<string>();

  for (const branch of workflow.branches) {
    let matched = false;
    switch (branch.condition.kind) {
      case 'country_in':
        matched = countriesIn(ctx.countries, branch.condition.countries).length > 0;
        break;
      case 'risk_score_gte':
        matched = ctx.riskScore >= branch.condition.threshold;
        break;
      case 'questionnaire_flag':
        if (branch.condition.flag === 'review') matched = ctx.questionnaireFlags.review;
        if (branch.condition.flag === 'edd') matched = ctx.questionnaireFlags.edd;
        if (branch.condition.flag === 'second_approval') matched = ctx.questionnaireFlags.secondApproval;
        break;
      case 'check_status':
        matched = ctx.checkStatuses[branch.condition.checkKind] === branch.condition.status;
        break;
      case 'sanctions_possible_match':
        matched = ctx.possibleMatchCount > 0;
        break;
      case 'device_vpn_detected':
        matched = ctx.deviceIsVpnOrTor;
        break;
    }

    if (!matched) continue;

    switch (branch.action.kind) {
      case 'route_review':
        forceReviewReasons.push(branch.action.reason);
        break;
      case 'require_second_approval':
        forceReviewReasons.push(branch.action.reason);
        // On the questionnaire's own second-approval flag, the rules that set it give the reasons.
        if (!(
          branch.condition.kind === 'questionnaire_flag' && branch.condition.flag === 'second_approval'
        )) {
          forceSecondApprovalReasons.push(branch.action.reason);
        }
        break;
      case 'add_tag':
        tags.add(branch.action.tag);
        break;
    }
  }

  return { forceReviewReasons, forceSecondApprovalReasons, tags: [...tags] };
}

export const STARTER_KYC_WORKFLOW: WorkflowDefinition = {
  id: 'wf-kyc-standard',
  slug: 'kyc-standard',
  name: 'Standard Individual KYC',
  description:
    'ID document with MRZ check, quick selfie, proof of address, questionnaire, AML screening, and device/IP risk check.',
  subjectType: 'person',
  mode: 'simple',
  version: 1,
  policyId: 'pol-kyc-standard-v1',
  steps: [
    {
      id: 's-id',
      kind: 'id_document',
      label: 'Identity document',
      enabled: true,
      required: true,
      interactive: true,
      position: { x: 40, y: 60 },
    },
    {
      id: 's-selfie',
      kind: 'liveness_selfie',
      label: 'Quick selfie',
      enabled: true,
      required: true,
      interactive: true,
      position: { x: 260, y: 60 },
    },
    {
      id: 's-poa',
      kind: 'proof_of_address',
      label: 'Proof of address',
      enabled: true,
      required: false,
      interactive: true,
      position: { x: 480, y: 60 },
    },
    {
      id: 's-q',
      kind: 'questionnaire',
      label: 'Source of funds questionnaire',
      enabled: true,
      required: true,
      interactive: true,
      questionnaireId: 'q-kyc-sof-v1',
      position: { x: 700, y: 60 },
    },
    {
      id: 's-aml',
      kind: 'sanctions_screening',
      label: 'Sanctions & PEP screening',
      enabled: true,
      required: true,
      interactive: false,
      position: { x: 260, y: 210 },
    },
    {
      id: 's-media',
      kind: 'adverse_media',
      label: 'Adverse media search',
      enabled: true,
      required: false,
      interactive: false,
      position: { x: 480, y: 210 },
    },
    {
      id: 's-dev',
      kind: 'device_ip',
      label: 'Device & IP intelligence',
      enabled: true,
      required: true,
      interactive: false,
      position: { x: 700, y: 210 },
    },
  ],
  branches: [
    {
      id: 'br-vpn-review',
      name: 'VPN / Tor session review',
      sourceNodeId: 's-dev',
      condition: { kind: 'device_vpn_detected' },
      action: { kind: 'route_review', reason: 'Applicant connected over VPN, proxy, or Tor exit node.' },
    },
    {
      id: 'br-sanctions-review',
      name: 'Possible sanctions match',
      sourceNodeId: 's-aml',
      condition: { kind: 'sanctions_possible_match' },
      action: { kind: 'route_review', reason: 'A person must confirm or dismiss every screening match.' },
    },
    {
      id: 'br-edd-second',
      name: 'EDD escalates to second approval',
      sourceNodeId: 's-q',
      condition: { kind: 'questionnaire_flag', flag: 'second_approval' },
      action: { kind: 'require_second_approval', reason: 'Questionnaire triggered senior second approval.' },
    },
  ],
};

export const STARTER_KYB_WORKFLOW: WorkflowDefinition = {
  id: 'wf-kyb-standard',
  slug: 'kyb-standard',
  name: 'Standard Business KYB',
  description:
    'Company registry lookup, recursive UBO resolution, corporate documents, business questionnaire, and entity + controller screening.',
  subjectType: 'business',
  mode: 'advanced',
  version: 1,
  policyId: 'pol-kyb-standard-v1',
  steps: [
    {
      id: 'b-details',
      kind: 'company_details',
      label: 'Company details & website',
      enabled: true,
      required: true,
      interactive: true,
      position: { x: 40, y: 60 },
    },
    {
      id: 'b-reg',
      kind: 'registry_ownership',
      label: 'Registry & UBO ownership',
      enabled: true,
      required: true,
      interactive: true,
      position: { x: 280, y: 60 },
    },
    {
      id: 'b-docs',
      kind: 'corporate_documents',
      label: 'Corporate documents',
      enabled: true,
      required: true,
      interactive: true,
      position: { x: 520, y: 60 },
    },
    {
      id: 'b-q',
      kind: 'questionnaire',
      label: 'Business profile questionnaire',
      enabled: true,
      required: true,
      interactive: true,
      questionnaireId: 'q-kyb-intake-v1',
      position: { x: 760, y: 60 },
    },
    {
      id: 'b-aml',
      kind: 'sanctions_screening',
      label: 'Entity & UBO sanctions screening',
      enabled: true,
      required: true,
      interactive: false,
      position: { x: 280, y: 210 },
    },
    {
      id: 'b-media',
      kind: 'adverse_media',
      label: 'Adverse media search',
      enabled: true,
      required: true,
      interactive: false,
      position: { x: 520, y: 210 },
    },
    {
      id: 'b-dev',
      kind: 'device_ip',
      label: 'Device & IP intelligence',
      enabled: true,
      required: true,
      interactive: false,
      position: { x: 760, y: 210 },
    },
  ],
  branches: [
    {
      id: 'br-kyb-sanctions',
      name: 'Possible entity or UBO match',
      sourceNodeId: 'b-aml',
      condition: { kind: 'sanctions_possible_match' },
      action: {
        kind: 'route_review',
        reason: 'Possible sanctions or PEP match on company, director, or UBO.',
      },
    },
    {
      id: 'br-kyb-high-risk',
      name: 'High risk requires four-eyes',
      sourceNodeId: 'b-q',
      condition: { kind: 'risk_score_gte', threshold: 65 },
      action: {
        kind: 'require_second_approval',
        reason: 'Risk score reached high band; requires second approval.',
      },
    },
  ],
};
