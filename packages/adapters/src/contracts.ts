import type {
  DeviceIpPlace,
  DeviceIpSnapshot,
  RecordField,
  RecordFieldValue,
  RecordService,
} from '@openkyc/core';

export type AdapterFamily =
  | 'registry'
  | 'screening'
  | 'media'
  | 'identity'
  | 'identity_records'
  | 'device_ip'
  | 'decision_model'
  | 'model'
  | 'storage'
  | 'mail';

export interface AdapterDescriptor {
  id: string;
  family: AdapterFamily;
  name: string;
  description: string;
  countries?: string[];
  costTier: 'free' | 'low_cost' | 'byo_vendor';
  requiresCredentials: boolean;
}

export interface RegistryOfficer {
  name: string;
  role: string;
  appointedOn?: string;
  nationality?: string;
  birthYear?: number;
}

export interface RegistryOwner {
  name: string;
  kind: 'person' | 'company';
  ownershipPercent?: number;
  jurisdiction?: string;
  registrationNumber?: string;
  natureOfControl?: string[];
}

export interface RegistryCompanyRecord {
  provider: string;
  jurisdiction: string;
  registrationNumber: string;
  legalName: string;
  status: string;
  incorporationDate?: string;
  registeredAddress?: string;
  lei?: string;
  vatValid?: boolean;
  officers: RegistryOfficer[];
  owners: RegistryOwner[];
  sourceUrl?: string;
  raw: Record<string, unknown>;
}

export interface RegistryLookupQuery {
  jurisdiction: string;
  registrationNumber?: string;
  legalName?: string;
  lei?: string;
  vatNumber?: string;
}

export interface RegistryAdapter {
  readonly descriptor: AdapterDescriptor;
  supportsJurisdiction(jurisdiction: string): boolean;
  lookupCompany(query: RegistryLookupQuery): Promise<RegistryCompanyRecord | null>;
}

export interface ScreeningQuery {
  name: string;
  entityType: 'person' | 'company';
  birthYear?: number;
  nationality?: string;
  minScore?: number;
}

export interface ScreeningCandidate {
  id: string;
  listName: string;
  category: 'sanctions' | 'pep' | 'watchlist';
  matchedName: string;
  matchedBirthYear?: number;
  matchedNationality?: string;
  matchScore: number;
  riskScore: number;
  programs: string[];
  sourceUrl?: string;
  raw: Record<string, unknown>;
}

/** Whether screening can mean anything: a list that is empty or unreachable clears everyone. */
export interface ScreeningCoverage {
  ready: boolean;
  detail: string;
}

export interface ScreeningAdapter {
  readonly descriptor: AdapterDescriptor;
  coverage(): Promise<ScreeningCoverage>;
  screen(query: ScreeningQuery): Promise<ScreeningCandidate[]>;
}

export interface MediaArticle {
  title: string;
  url: string;
  domain: string;
  publishedAt?: string;
  snippet?: string;
  language?: string;
}

export interface MediaSearchAdapter {
  readonly descriptor: AdapterDescriptor;
  search(query: { name: string; jurisdiction?: string; limit?: number }): Promise<MediaArticle[]>;
}

export interface ScreeningJudgment {
  sameEntityProbability: number;
  falsePositiveProbability: number;
  matchStrength: 'weak' | 'possible' | 'strong';
  modelId: string;
  probabilities: Record<string, number>;
  /** When several models answered, each one's own answer; the fields above are the most cautious. */
  votes?: ScreeningJudgment[];
}

export interface DocumentJudgment {
  legibleProbability: number;
  tamperRiskProbability: number;
  consistentProbability: number;
  documentQuality: 'clear' | 'usable' | 'blurry' | 'suspicious';
  modelId: string;
  /** When several models answered, each one's own answer; the fields above are the most cautious. */
  votes?: DocumentJudgment[];
}

export interface ActivityJudgment {
  matchesDeclaredActivityProbability: number;
  prohibitedRiskProbability: number;
  industryCategory: string;
  modelId: string;
  /** When several models answered, each one's own answer; the fields above are the most cautious. */
  votes?: ActivityJudgment[];
}

export interface AdverseMediaJudgment {
  relevantFinancialCrimeProbability: number;
  severity: 'none' | 'low' | 'moderate' | 'severe';
  modelId: string;
  /** When several models answered, each one's own answer; the fields above are the most cautious. */
  votes?: AdverseMediaJudgment[];
}

export interface DecisionModelAdapter {
  readonly descriptor: AdapterDescriptor;
  /**
   * How many models can answer this adapter's questions: none for the built-in rules or a model that
   * cannot be asked, one for a single model, the sum of its members for a consensus. A policy can ask
   * for two or more before approving on its own.
   */
  readonly judgingModels: number;
  judgeScreeningMatch(input: {
    subjectName: string;
    subjectBirthYear?: number;
    subjectNationality?: string;
    matchedName: string;
    matchedBirthYear?: number;
    matchedNationality?: string;
    listName: string;
    programs: string[];
  }): Promise<ScreeningJudgment>;

  judgeDocumentQuality(input: {
    documentType: string;
    mrzValid: boolean;
    /** What is wrong with the MRZ, by field name: never a value read from it or from the application. */
    mrzWarnings: string[];
    extractedTextSummary: string;
    declaredName?: string;
  }): Promise<DocumentJudgment>;

  judgeBusinessActivity(input: {
    legalName: string;
    declaredActivity: string;
    websiteExcerpt: string;
  }): Promise<ActivityJudgment>;

  judgeAdverseMedia(input: {
    subjectName: string;
    articleTitle: string;
    articleSnippet: string;
  }): Promise<AdverseMediaJudgment>;
}

export interface ModelAdapter {
  readonly descriptor: AdapterDescriptor;
  readonly modelId: string;
  summarizeCaseForReviewer(input: {
    subjectType: 'person' | 'business';
    checkSummaries: Array<{ label: string; status: string; detail: string; evidenceIds: string[] }>;
    pendingMatchCount: number;
    riskLevel: 'low' | 'medium' | 'high';
  }): Promise<{ headline: string; notes: string[] }>;
}

export interface DeviceIpInput {
  ipAddress: string;
  userAgent: string;
  fingerprintHash?: string;
  timezone?: string;
  language?: string;
  documentCountry?: string;
  addressCountry?: string;
  duplicateFingerprintCaseIds?: string[];
  duplicateIpCaseIds?: string[];
  /** The place found when the applicant submitted, reused rather than looked up again. */
  placed?: DeviceIpPlace;
}

export interface DeviceIpAdapter {
  readonly descriptor: AdapterDescriptor;
  analyze(input: DeviceIpInput): Promise<DeviceIpSnapshot>;
}

export interface StorageAdapter {
  readonly descriptor: AdapterDescriptor;
  putObject(key: string, data: Buffer, contentType: string): Promise<void>;
  getObject(key: string): Promise<Buffer>;
  deleteObject(key: string): Promise<void>;
}

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface MailAdapter {
  readonly descriptor: AdapterDescriptor;
  send(message: MailMessage): Promise<{ delivered: boolean; transport: string }>;
}

/** One record check to ask: the provider's check, the details it compares and the person's consent. */
export interface RecordCheckRequest {
  service: RecordService;
  values: Partial<Record<RecordField, RecordFieldValue>>;
  /** The person was told, before they agreed, that their details are checked against records. */
  consent: boolean;
  /** The same key for the same check of the same run, so a retried request is not billed twice. */
  idempotencyKey: string;
}

export type RecordFieldMatch = 'full_match' | 'partial_match' | 'no_match';

/**
 * - `match`, `partial_match`, `no_match`: the record source compared the details.
 * - `inconclusive`: it answered without saying either way.
 * - `unavailable`: it did not answer, or refused the key or the account; nothing was compared.
 * - `refused`: it refused the details as sent, such as a number in the wrong format.
 */
export type RecordCheckOutcome =
  'match' | 'partial_match' | 'no_match' | 'inconclusive' | 'unavailable' | 'refused';

export interface RecordCheckAnswer {
  serviceId: string;
  outcome: RecordCheckOutcome;
  /** How each detail compared, by field name. Never the record's own values. */
  fields: Partial<Record<string, RecordFieldMatch>>;
  /** The provider's reference for the request, for its support. */
  reference?: string;
  /** Why nothing was compared, for a reviewer: never a value that was sent. */
  problem?: string;
}

export interface RecordCheckAdapter {
  readonly descriptor: AdapterDescriptor;
  check(request: RecordCheckRequest): Promise<RecordCheckAnswer>;
}
