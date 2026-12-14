import type {
  DecisionModelAdapter,
  DeviceIpAdapter,
  MediaSearchAdapter,
  ModelAdapter,
  RegistryAdapter,
  ScreeningAdapter,
} from '@openkyc/adapters';
import type {
  AgentRecommendation,
  BusinessProfile,
  CheckResult,
  DeviceIpSnapshot,
  EvidenceSummary,
  OwnershipNode,
  PersonProfile,
  PolicyConfig,
  QuestionnaireAnswers,
  QuestionnaireTemplate,
  RiskLevel,
  ScreeningMatchRecord,
  SubjectType,
  TraceStep,
  WorkflowDefinition,
} from '@openkyc/core';

export interface SubmittedDocumentInput {
  id: string;
  kind: 'id_document' | 'selfie' | 'proof_of_address' | 'corporate_document';
  filename: string;
  mrzLines?: string[];
  extractedText?: string;
  issueDate?: string;
  livenessPassed?: boolean;
  faceMatchScore?: number;
}

export interface CaseInvestigationInput {
  caseId: string;
  tenantId: string;
  subjectType: SubjectType;
  person?: PersonProfile;
  business?: BusinessProfile;
  documents: SubmittedDocumentInput[];
  questionnaire?: {
    template: QuestionnaireTemplate;
    answers: QuestionnaireAnswers;
  };
  deviceIpInput?: {
    ipAddress: string;
    userAgent: string;
    fingerprintHash?: string;
    timezone?: string;
    language?: string;
    duplicateFingerprintCaseIds?: string[];
    duplicateIpCaseIds?: string[];
  };
  websiteHtmlOverride?: string;
  policy: PolicyConfig;
  workflow: WorkflowDefinition;
  now?: Date;
}

export interface AgentAdapters {
  registries: RegistryAdapter[];
  screening: ScreeningAdapter;
  /** Null when no adverse media source is configured; the check is then reported as not run. */
  media: MediaSearchAdapter | null;
  decisionModel: DecisionModelAdapter;
  llm: ModelAdapter;
  deviceIp: DeviceIpAdapter;
  fetchImpl?: typeof fetch;
}

export interface CaseInvestigationOutput {
  evidence: EvidenceSummary[];
  checks: CheckResult[];
  ownershipNodes: OwnershipNode[];
  screeningMatches: ScreeningMatchRecord[];
  deviceIpReport: DeviceIpSnapshot | null;
  recommendation: AgentRecommendation;
  rejectedClaimCount: number;
  trace: TraceStep[];
  riskLevel: RiskLevel;
  riskScore: number;
  allChecksPassed: boolean;
  eligibleForAutoApprove: boolean;
  tags: string[];
  modelId: string;
  decisionModelId: string;
  promptVersion: string;
  durationMs: number;
}
