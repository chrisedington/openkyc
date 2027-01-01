import type {
  DecisionModelAdapter,
  DeviceIpAdapter,
  DeviceIpInput,
  MediaSearchAdapter,
  ModelAdapter,
  RecordCheckAdapter,
  RegistryAdapter,
  ScreeningAdapter,
} from '@openkyc/adapters';
import type {
  AddressProofReading,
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
  RecordService,
  RiskLevel,
  ScreeningMatchRecord,
  SubjectType,
  TraceStep,
  WorkflowDefinition,
} from '@openkyc/core';

/**
 * What the server read from an uploaded image, when it was uploaded. Only server code writes
 * this; nothing the applicant sends ends up here.
 */
export interface DocumentReading {
  side?: 'front' | 'back';
  /** MRZ lines as read and corrected by position, and how many characters correction changed. */
  mrzLines?: string[];
  mrzCorrections?: number;
  /** Barcodes found on the image. The text came from the applicant's picture: untrusted. */
  barcodes?: Array<{ format: string; text: string }>;
  /** Whether a face was found on the document, its portrait. */
  portraitFound?: boolean;
  /** Problems with the photo itself: blurry, dark, glare, low resolution. */
  qualityProblems: string[];
  /** Set when the server could not read the image at all, e.g. the vision models are not installed. */
  notRead?: 'vision_unavailable';
}

/** A file the applicant submitted, and what the server read from it. */
export interface SubmittedDocumentInput {
  id: string;
  kind: 'id_document' | 'selfie' | 'proof_of_address' | 'corporate_document';
  filename: string;
  reading?: DocumentReading;
}

/** The server's verdict on the selfie: the liveness challenge, then comparison with the document. */
export interface FaceVerification {
  liveness: {
    status: 'passed' | 'failed' | 'not_run';
    /** Which check produced the verdict, e.g. `builtin_head_turn`. */
    method: string;
    detail: string;
  };
  match: {
    /** Cosine similarity between selfie and document portrait, or null when not compared. */
    similarity: number | null;
    /** Below this the faces are different people. */
    threshold: number;
    /** Between `threshold` and this, a person compares the faces. */
    reviewBelow: number;
    /**
     * Whether the portrait compared is on the same photo as the MRZ the identity check verified.
     * When it is not, a match proves nothing about the verified document.
     */
    portraitOnMrzImage: boolean;
    detail: string;
  };
  evidenceIds: string[];
}

export interface CaseInvestigationInput {
  caseId: string;
  tenantId: string;
  subjectType: SubjectType;
  /** Whether the applicant agreed to a notice that included record checks. */
  recordConsent?: boolean;
  person?: PersonProfile;
  business?: BusinessProfile;
  documents: SubmittedDocumentInput[];
  /** A rerun may be unable to screen a name with an earlier finding. */
  priorScreeningMatches?: Pick<
    ScreeningMatchRecord,
    'subjectName' | 'status' | 'listCategory' | 'evidenceId'
  >[];
  /** Produced by the server from the selfie capture and the document; absent when nothing ran. */
  faceVerification?: FaceVerification;
  /** What the worker read from a PDF proof of address; absent for a photo or when none was sent. */
  addressProof?: AddressProofReading;
  questionnaire?: {
    template: QuestionnaireTemplate;
    answers: QuestionnaireAnswers;
  };
  /** The document and address countries come from the case, not from the stored report. */
  deviceIpInput?: Omit<DeviceIpInput, 'documentCountry' | 'addressCountry'>;
  websiteHtmlOverride?: string;
  policy: PolicyConfig;
  workflow: WorkflowDefinition;
  now?: Date;
  /** The job that runs this investigation: a retried run asks paid sources with the same keys. */
  runId?: string;
}

/** A record provider a workspace turned on, with the checks it turned on. */
export interface RecordSource {
  adapter: RecordCheckAdapter;
  services: readonly RecordService[];
}

export interface AgentAdapters {
  registries: RegistryAdapter[];
  screening: ScreeningAdapter;
  /** Null when no adverse media source is configured; the check is then reported as not run. */
  media: MediaSearchAdapter | null;
  decisionModel: DecisionModelAdapter;
  llm: ModelAdapter;
  deviceIp: DeviceIpAdapter;
  /** The record providers that are on, each with the checks turned on. Empty when none is. */
  records?: readonly RecordSource[];
  fetchImpl?: typeof fetch;
}

export interface CaseInvestigationOutput {
  evidence: EvidenceSummary[];
  checks: CheckResult[];
  ownershipNodes: OwnershipNode[];
  screeningMatches: ScreeningMatchRecord[];
  /** The names this run screened, whatever it found. A name it could not screen is not one. */
  screenedNames: string[];
  deviceIpReport: DeviceIpSnapshot | null;
  recommendation: AgentRecommendation;
  rejectedClaimCount: number;
  trace: TraceStep[];
  riskLevel: RiskLevel;
  riskScore: number;
  allChecksPassed: boolean;
  eligibleForAutoApprove: boolean;
  /** Why the questionnaire or flow rules send this case to a person. Any one stops automatic approval. */
  reviewReasons: string[];
  /** Why those rules need a second reviewer to confirm whatever is decided. */
  secondApprovalReasons: string[];
  tags: string[];
  modelId: string;
  decisionModelId: string;
  promptVersion: string;
  durationMs: number;
}
