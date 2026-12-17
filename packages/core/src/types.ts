import { z } from 'zod';
import { CheckReasonCodeSchema } from './reason-codes.ts';
import { COUNTRY_CODE_HINT, isCountryCode } from './countries.ts';

export const CASE_STATES = [
  'awaiting_applicant',
  'investigating',
  'ready_for_review',
  'in_review',
  'awaiting_second_approval',
  'approved',
  'declined',
  'expired',
  'withdrawn',
] as const;

export type CaseState = (typeof CASE_STATES)[number];

export const FINAL_CASE_STATES: ReadonlySet<CaseState> = new Set([
  'approved',
  'declined',
  'expired',
  'withdrawn',
]);

export const SCREENING_RESOLUTION_STATES: readonly CaseState[] = ['ready_for_review', 'in_review'];

export const SUBJECT_TYPES = ['person', 'business'] as const;
export type SubjectType = (typeof SUBJECT_TYPES)[number];

export const RISK_LEVELS = ['low', 'medium', 'high'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const CHECK_STATUSES = ['pending', 'passed', 'review', 'failed', 'skipped'] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];

export const CHECK_KINDS = [
  'id_document',
  'liveness_face',
  'proof_of_address',
  'questionnaire',
  'company_registry',
  'ownership_ubo',
  'directors',
  'corporate_documents',
  'business_activity',
  'sanctions_pep',
  'adverse_media',
  'device_ip',
  'identity_records',
] as const;
export type CheckKind = (typeof CHECK_KINDS)[number];

export const TENANT_ROLES = ['owner', 'admin', 'reviewer', 'senior_reviewer', 'viewer'] as const;
export type TenantRole = (typeof TENANT_ROLES)[number];

/** Session roles that may act on cases (claim, request information, decide). */
export const REVIEWER_ROLES = ['owner', 'admin', 'reviewer', 'senior_reviewer'] as const;
/** Session roles that may change workspace configuration. */
export const ADMIN_ROLES = ['owner', 'admin'] as const;

/** An owner or admin: may change how the workspace verifies. */
export const isAdminRole = (role: string): boolean => (ADMIN_ROLES as readonly string[]).includes(role);
/** Who may confirm or return a decision that needs a second reviewer. */
export const SECOND_APPROVER_ROLES = ['owner', 'admin', 'senior_reviewer'] as const;

/**
 * What an API key may do. A key carries only the scopes it was created with; `*` grants all of
 * them. Keys, members, webhooks, providers and sign-in security are managed only by a signed-in
 * person, never with a key.
 */
export const API_SCOPES = [
  'cases:read',
  'cases:write',
  'cases:decide',
  'workflows:manage',
  'audit:read',
  '*',
] as const;
export type ApiScope = (typeof API_SCOPES)[number];

export const DEPLOYMENT_MODES = ['self_hosted', 'cloud'] as const;
export type DeploymentMode = (typeof DEPLOYMENT_MODES)[number];

export const EVIDENCE_KINDS = [
  'document',
  'selfie',
  'proof_of_address',
  'corporate_document',
  'registry_record',
  'screening_result',
  'media_result',
  'questionnaire_submission',
  'device_ip_snapshot',
  'vendor_result',
  'website_snapshot',
] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

export const SCREENING_MATCH_STATUSES = [
  'pending',
  'confirmed_match',
  'false_positive',
  'escalated',
] as const;
export type ScreeningMatchStatus = (typeof SCREENING_MATCH_STATUSES)[number];

/** Matches that still need a person. A case with one cannot be approved as it is. */
export const OPEN_SCREENING_STATUSES = [
  'pending',
  'escalated',
] as const satisfies readonly ScreeningMatchStatus[];
export const isOpenScreeningStatus = (status: string): boolean =>
  (OPEN_SCREENING_STATUSES as readonly string[]).includes(status);

export const PersonProfileSchema = z.object({
  fullName: z.string().min(1).max(200),
  dateOfBirth: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  nationality: z.string().min(2).max(3).refine(isCountryCode, COUNTRY_CODE_HINT).optional(),
  /** ICAO alpha-3 code of the country that issued the identity document the applicant is expected to use. */
  idCountry: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .refine(isCountryCode, COUNTRY_CODE_HINT)
    .optional(),
  /** The national ID or document number the applicant gave, compared with what the server reads. */
  idNumber: z.string().min(1).max(40).optional(),
  email: z.email().optional(),
  phone: z.string().max(40).optional(),
  address: z
    .object({
      line1: z.string().min(1).max(200),
      line2: z.string().max(200).optional(),
      city: z.string().min(1).max(120),
      region: z.string().max(120).optional(),
      postalCode: z.string().max(32).optional(),
      country: z.string().min(2).max(3).refine(isCountryCode, COUNTRY_CODE_HINT),
    })
    .optional(),
});
export type PersonProfile = z.infer<typeof PersonProfileSchema>;

export const BusinessProfileSchema = z.object({
  legalName: z.string().min(1).max(240),
  registrationNumber: z.string().min(1).max(80).optional(),
  jurisdiction: z.string().min(2).max(12).refine(isCountryCode, COUNTRY_CODE_HINT),
  lei: z.string().length(20).optional(),
  vatNumber: z.string().max(32).optional(),
  website: z.string().url().optional(),
  declaredActivity: z.string().max(1000).optional(),
  registeredAddress: z.string().max(400).optional(),
  incorporationDate: z.string().max(32).optional(),
  contactEmail: z.email().optional(),
});
export type BusinessProfile = z.infer<typeof BusinessProfileSchema>;

export const OwnershipNodeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(['person', 'company']),
  jurisdiction: z.string().optional(),
  registrationNumber: z.string().optional(),
  ownershipPercent: z.number().min(0).max(100).optional(),
  controlRoles: z.array(z.string()).default([]),
  isUbo: z.boolean().default(false),
  screened: z.boolean().default(false),
  linkedCaseId: z.string().optional(),
  parentId: z.string().nullable().default(null),
  sourceEvidenceId: z.string().optional(),
});
export type OwnershipNode = z.infer<typeof OwnershipNodeSchema>;

/**
 * The ranges a policy's numbers accept; the console's fields use the same ones. Timeouts each set a
 * timer on a case, so they are bounded too: a timer past the last date a Date can hold would stop
 * the move that sets it, and the case could not leave its state.
 */
export const POLICY_LIMITS = {
  uboThresholdPercent: { min: 1, max: 100, unit: 'percent' },
  proofOfAddressMaxAgeDays: { min: 30, max: 365, unit: 'days' },
  applicantHours: { min: 1, max: 2160, unit: 'hours' },
  investigationMinutes: { min: 1, max: 1440, unit: 'minutes' },
  claimLeaseMinutes: { min: 1, max: 1440, unit: 'minutes' },
  reviewSlaHours: { min: 1, max: 720, unit: 'hours' },
  secondApprovalSlaHours: { min: 1, max: 720, unit: 'hours' },
  documentImagesDays: { min: 1, max: 3650, unit: 'days' },
  extractedDataDays: { min: 30, max: 3650, unit: 'days' },
} as const;
type PolicyLimit = (typeof POLICY_LIMITS)[keyof typeof POLICY_LIMITS];

/** "2160 hours (90 days)", "1 hour": a limit, and in days when it is a whole number of them. */
function limitText(n: number, unit: PolicyLimit['unit']): string {
  if (unit === 'percent') return `${n}%`;
  const days = unit === 'hours' ? n / 24 : unit === 'minutes' ? n / 1440 : null;
  const inDays = days !== null && Number.isInteger(days) ? ` (${days} day${days === 1 ? '' : 's'})` : '';
  return `${n} ${n === 1 ? unit.slice(0, -1) : unit}${inDays}`;
}

const policyNumber = (limit: PolicyLimit, fallback: number) =>
  z
    .number('Enter a number.')
    .int('Use a whole number.')
    .min(limit.min, `At least ${limitText(limit.min, limit.unit)}.`)
    .max(limit.max, `At most ${limitText(limit.max, limit.unit)}.`)
    .default(fallback);

export const PolicyConfigSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1).max(80),
  version: z.number().int().positive(),
  name: z.string().min(1).max(160),
  subjectType: z.enum(SUBJECT_TYPES),
  requiredChecks: z.array(z.enum(CHECK_KINDS)).min(1),
  uboThresholdPercent: z
    .number('Enter a number.')
    .min(POLICY_LIMITS.uboThresholdPercent.min, 'At least 1%.')
    .max(POLICY_LIMITS.uboThresholdPercent.max, 'At most 100%.')
    .default(25),
  proofOfAddressMaxAgeDays: policyNumber(POLICY_LIMITS.proofOfAddressMaxAgeDays, 90),
  autoApprove: z.object({
    enabled: z.boolean().default(false),
    maxRiskLevel: z.enum(['low', 'medium']).default('low'),
    /**
     * Whether a selfie that passed OpenKYC's own head-turn challenge may count as a pass. Off, a
     * person confirms every selfie. On in the policies a new workspace starts with; a policy saved
     * without it reads it as off. The challenge is not tested against presentation attacks (ADR 0031).
     */
    trustBuiltInLiveness: z.boolean().default(false),
    /**
     * Whether a PDF proof of address the worker read, stating the applicant's name, the address
     * sent and a recent date, may count as a pass. A forged PDF can state the same details, so it
     * is off unless a workspace turns it on, in the starter policies too (ADR 0040).
     */
    trustAddressProof: z.boolean().default(false),
    /**
     * Whether approving without a person needs two or more models judging. With fewer set up, the
     * built-in rules included, every case goes to a person. Off in policies saved before it existed.
     */
    requireConsensus: z.boolean().default(false),
  }),
  secondApproval: z.object({
    requiredOnHighRisk: z.boolean().default(true),
    requiredOnDecline: z.boolean().default(false),
    requiredOnConfirmedSanctions: z.boolean().default(true),
  }),
  /**
   * Whether a person in the business's own system may decide a case through the API, for a case
   * waiting in the review queue. Off unless set; absent in policies written before it existed.
   */
  apiDecisions: z
    .object({
      enabled: z.boolean().default(false),
      /** Declining is the business's own risk call; approving through the API is a separate choice. */
      allowApprove: z.boolean().default(false),
    })
    .optional(),
  timeouts: z.object({
    /** How long the applicant has to finish before the case expires. */
    applicantHours: policyNumber(POLICY_LIMITS.applicantHours, 336),
    /** How long the checks may run before the case goes to a person anyway. */
    investigationMinutes: policyNumber(POLICY_LIMITS.investigationMinutes, 60),
    /** How long a reviewer holds a claimed case before it returns to the queue. */
    claimLeaseMinutes: policyNumber(POLICY_LIMITS.claimLeaseMinutes, 30),
    /** How long a case may wait for review, or for a second approver, before it is flagged late. */
    reviewSlaHours: policyNumber(POLICY_LIMITS.reviewSlaHours, 24),
    secondApprovalSlaHours: policyNumber(POLICY_LIMITS.secondApprovalSlaHours, 24),
  }),
  retention: z.object({
    documentImagesDays: policyNumber(POLICY_LIMITS.documentImagesDays, 90),
    /** Days a closed case keeps what it holds about the person, counted from when it closed. */
    extractedDataDays: policyNumber(POLICY_LIMITS.extractedDataDays, 1825),
  }),
  highRiskCountries: z.array(z.string().refine(isCountryCode, COUNTRY_CODE_HINT)).default([]),
});
export type PolicyConfig = z.infer<typeof PolicyConfigSchema>;

export const EvidenceSummarySchema = z.object({
  id: z.string().min(1),
  citationNumber: z.number().int().positive(),
  kind: z.enum(EVIDENCE_KINDS),
  title: z.string().min(1),
  source: z.string().min(1),
  fetchedAt: z.string(),
  summary: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).default({}),
});
export type EvidenceSummary = z.infer<typeof EvidenceSummarySchema>;

export const CheckResultSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(CHECK_KINDS),
  label: z.string().min(1),
  status: z.enum(CHECK_STATUSES),
  detail: z.string(),
  evidenceIds: z.array(z.string()).default([]),
  riskPoints: z.number().min(0).max(100).default(0),
  warnings: z.array(z.string()).default([]),
  /**
   * Why the check did not pass, as codes from `CHECK_REASON_CODES`. A pass carries a code only for a
   * finding that did not block it.
   */
  reasonCodes: z.array(CheckReasonCodeSchema).default([]),
  data: z.record(z.string(), z.unknown()).default({}),
});
export type CheckResult = z.infer<typeof CheckResultSchema>;

export const RecommendationClaimSchema = z.object({
  text: z.string().min(1),
  evidenceIds: z.array(z.string()).min(1),
  tone: z.enum(['positive', 'warning', 'neutral']).default('neutral'),
});
export type RecommendationClaim = z.infer<typeof RecommendationClaimSchema>;

export const AgentRecommendationSchema = z.object({
  proposedAction: z.enum(['approve', 'review', 'request_info', 'decline']),
  headline: z.string().min(1),
  riskLevel: z.enum(RISK_LEVELS),
  riskScore: z.number().min(0).max(100),
  claims: z.array(RecommendationClaimSchema),
  policyNotes: z.array(z.string()).default([]),
  modelId: z.string(),
  promptVersion: z.string(),
});
export type AgentRecommendation = z.infer<typeof AgentRecommendationSchema>;

export const ScreeningMatchRecordSchema = z.object({
  id: z.string().min(1),
  subjectName: z.string().min(1),
  subjectBirthYear: z.number().int().optional(),
  subjectNationality: z.string().optional(),
  subjectRole: z.string().optional(),
  listName: z.string().min(1),
  listCategory: z.enum(['sanctions', 'pep', 'adverse_media', 'watchlist']),
  matchedName: z.string().min(1),
  matchedBirthYear: z.number().int().optional(),
  matchedNationality: z.string().optional(),
  matchScore: z.number().min(0).max(1),
  riskScore: z.number().min(0).max(1),
  jevFalsePositiveProb: z.number().min(0).max(1).optional(),
  status: z.enum(SCREENING_MATCH_STATUSES).default('pending'),
  resolutionReason: z.string().optional(),
  evidenceId: z.string().min(1),
  sourceUrl: z.string().optional(),
  details: z.record(z.string(), z.unknown()).default({}),
});
export type ScreeningMatchRecord = z.infer<typeof ScreeningMatchRecordSchema>;

export const TraceStepSchema = z.object({
  id: z.string().min(1),
  sequence: z.number().int().nonnegative(),
  kind: z.enum(['plan', 'tool', 'decision_model', 'reason', 'handoff']),
  specialist: z.string().min(1),
  title: z.string().min(1),
  toolCall: z.string().optional(),
  resultSummary: z.string(),
  tone: z.enum(['approved', 'review', 'declined', 'neutral']).default('neutral'),
  durationMs: z.number().int().nonnegative(),
  timestamp: z.string(),
  evidenceIds: z.array(z.string()).default([]),
  decisionProbabilities: z.record(z.string(), z.unknown()).optional(),
});
export type TraceStep = z.infer<typeof TraceStepSchema>;

export interface ApiKeyPermissions {
  casesRead: boolean;
  casesWrite: boolean;
  casesDecide: boolean;
  workflowsManage: boolean;
  webhooksManage: boolean;
  auditRead: boolean;
  mcpRead: boolean;
}
