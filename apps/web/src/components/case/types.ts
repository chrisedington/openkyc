import {
  FINAL_CASE_STATES,
  type AgentRecommendation,
  type CaseState,
  type DeclineReason,
  type DeviceIpSnapshot,
  type MetadataValue,
  type PolicyConfig,
  type QuestionnaireAnswers,
  type QuestionnaireTemplate,
  type TraceStep,
  type WorkflowDefinition,
} from '@openkyc/core/browser';
import type { DecisionRow } from './decisions.ts';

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
  /** Gathered by an investigation before the latest, when the checks ran again. */
  earlierRun: boolean;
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
  /** Why the check did not pass, as `CHECK_REASON_CODES` names it. */
  reasonCodes: string[];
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
  /** The list entry's programmes and the decision model's judgment, as the investigation kept them. */
  details: Record<string, unknown>;
}

export interface CaseDetailPayload {
  case: {
    id: string;
    referenceCode: string;
    externalSource?: string | null;
    subjectType: 'person' | 'business';
    state: CaseState;
    riskLevel: string;
    riskScore: number;
    incomplete: boolean;
    policySnapshot: PolicyConfig;
    workflowSnapshot: WorkflowDefinition;
    claimedByUserId: string | null;
    firstReviewerUserId: string | null;
    pendingOutcome: 'approved' | 'declined' | null;
    /** What a decline lets the business tell the applicant; set with the decline or the proposal. */
    declineReason: DeclineReason | null;
    requestedSteps: string[];
    rfiMessage: string | null;
    tags: string[];
    /** Why the case's questionnaire or flow rules need a second reviewer to confirm any decision. */
    secondApprovalReasons: string[];
    /** When the case's personal data was removed, by erasure or at the end of its retention period. */
    dataRemovedAt: string | null;
    /** What the business's system sent with the case; shown as its properties. */
    metadata: Record<string, MetadataValue>;
    createdAt: string;
    updatedAt: string;
  };
  subject: {
    id: string;
    kind: string;
    displayName: string;
    /** The business's own reference for this person or company. */
    externalRef: string | null;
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
  /** Newest first, as the server sends them. */
  decisions: DecisionRow[];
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
    /** The person who did it, when a person did. */
    actorUserId?: string | null;
    previousState: string | null;
    newState: string | null;
    reason: string | null;
    prevHash: string;
    entryHash: string;
    createdAt: string;
  }>;
}

/** Approved, declined, expired or withdrawn: nothing more will arrive for the case. */
export const isClosed = (state: CaseState) => FINAL_CASE_STATES.has(state);
