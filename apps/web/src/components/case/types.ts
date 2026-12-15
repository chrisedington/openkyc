import type {
  AgentRecommendation,
  DeviceIpSnapshot,
  PolicyConfig,
  QuestionnaireAnswers,
  QuestionnaireTemplate,
  TraceStep,
  WorkflowDefinition,
} from '@openkyc/core/browser';

export interface EvidenceRow {
  id: string;
  citationNumber: number;
  kind: string;
  title: string;
  source: string;
  mimeType: string | null;
  sha256: string | null;
  /** The applicant sent a file for this item: GET …/evidence/:id/file serves it. */
  hasFile: boolean;
  fetchedAt: string;
  metadata: Record<string, unknown>;
}

export interface CheckRow {
  id: string;
  kind: string;
  label: string;
  status: string;
  detail: string;
  evidenceIds: string[];
  riskPoints: number;
  warnings: string[];
  data: Record<string, unknown>;
}

export interface OwnershipNodeRow {
  id: string;
  parentId: string | null;
  name: string;
  kind: 'person' | 'company';
  jurisdiction: string | null;
  registrationNumber: string | null;
  ownershipPercent: number | null;
  controlRoles: string[];
  isUbo: boolean;
  screened: boolean;
  sourceEvidenceId: string | null;
}

export interface ScreeningMatchRow {
  id: string;
  subjectName: string;
  subjectBirthYear: number | null;
  subjectNationality: string | null;
  subjectRole: string | null;
  listName: string;
  listCategory: string;
  matchedName: string;
  matchedBirthYear: number | null;
  matchedNationality: string | null;
  matchScore: number;
  riskScore: number;
  jevFalsePositiveProb: number | null;
  status: string;
  resolutionReason: string | null;
  evidenceId: string;
  sourceUrl: string | null;
}

export interface CaseDetailPayload {
  case: {
    id: string;
    referenceCode: string;
    subjectType: 'person' | 'business';
    state: string;
    riskLevel: string;
    riskScore: number;
    incomplete: boolean;
    policySnapshot: PolicyConfig;
    workflowSnapshot: WorkflowDefinition;
    claimedByUserId: string | null;
    firstReviewerUserId: string | null;
    pendingOutcome: 'approved' | 'declined' | null;
    requestedSteps: string[];
    rfiMessage: string | null;
    tags: string[];
    createdAt: string;
    updatedAt: string;
  };
  subject: {
    id: string;
    kind: string;
    displayName: string;
    jurisdiction: string | null;
    registrationNumber: string | null;
    lei: string | null;
    erasedAt: string | null;
    profile: Record<string, unknown>;
  } | null;
  evidence: EvidenceRow[];
  checks: CheckRow[];
  ownershipNodes: OwnershipNodeRow[];
  screeningMatches: ScreeningMatchRow[];
  questionnaireResponse: {
    id: string;
    templateSnapshot: QuestionnaireTemplate;
    answers: QuestionnaireAnswers;
    triggeredRules: Array<{ ruleId: string; name: string; effect: string; reason: string }>;
    riskPoints: number;
    submittedAt: string;
  } | null;
  deviceIpReport: DeviceIpSnapshot | null;
  agentRun: {
    id: string;
    modelId: string;
    decisionModelId: string;
    promptVersion: string;
    toolCallCount: number;
    durationMs: number;
    completedAt: string | null;
  } | null;
  agentTraces: TraceStep[];
  recommendation: AgentRecommendation | null;
  decisions: Array<{
    id: string;
    outcome: string;
    stage: string;
    reason: string;
    actorKind: string;
    policyVersion: number;
    createdAt: string;
  }>;
  notes: Array<{
    id: string;
    body: string;
    mentions: string[];
    authorName: string | null;
    createdAt: string;
  }>;
  auditEvents: Array<{
    id: string;
    action: string;
    actorKind: string;
    previousState: string | null;
    newState: string | null;
    reason: string | null;
    prevHash: string;
    entryHash: string;
    createdAt: string;
  }>;
}
