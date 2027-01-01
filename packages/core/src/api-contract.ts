import { z } from 'zod';
import { CaseMetadataSchema, ReturnUrlSchema, type CaseMetadata } from './case-api.ts';
import { PUBLIC_CASE_STATUSES, type PublicCaseStatus, type WebhookEvent } from './case-status.ts';
import { DECLINE_REASONS, declineReasonMatchesOutcome, type DeclineReason } from './decline-reasons.ts';
import { NOTE_MAX_LENGTH } from './notes.ts';
import type { CheckReasonCode } from './reason-codes.ts';
import {
  BusinessProfileSchema,
  CASE_STATES,
  PersonProfileSchema,
  SUBJECT_TYPES,
  type CaseState,
  type CheckStatus,
  type RiskLevel,
  type ScreeningMatchStatus,
  type SubjectType,
} from './types.ts';

/*
 * The API an integration uses with an API key, in one place. The server parses requests with these
 * schemas and builds its answers as these types; the SDK sends and reads the same ones. Dates are
 * ISO 8601 strings, as they travel.
 */

export const CreateCaseSchema = z
  .object({
    subjectType: z.enum(SUBJECT_TYPES),
    workflowId: z.string().optional(),
    policyId: z.string().optional(),
    person: PersonProfileSchema.optional(),
    business: BusinessProfileSchema.optional(),
    /** The business's own ID for this applicant, for finding the case again. */
    externalRef: z.string().min(1).max(120).optional(),
    returnUrl: ReturnUrlSchema.optional(),
    metadata: CaseMetadataSchema.default({}),
  })
  .refine((data) => data.subjectType !== 'person' || data.person, {
    path: ['person'],
    message: 'Person profile required for KYC case.',
  })
  .refine((data) => data.subjectType !== 'business' || data.business, {
    path: ['business'],
    message: 'Business profile required for KYB case.',
  });
/** What a client sends: optional fields with defaults may be left out. */
export type CreateCaseRequest = z.input<typeof CreateCaseSchema>;

export interface CreateCaseResponse {
  id: string;
  referenceCode: string;
  subjectId: string;
  applicantToken: string;
  /** Shown once: the server keeps only a hash of the token. */
  applicantUrl: string;
  status: PublicCaseStatus;
}

/** The console's queues, as the sidebar links them. */
export const CASE_QUEUES = ['needs_review', 'assigned', 'waiting', 'high_risk'] as const;

export const ListCasesQuerySchema = z.object({
  queue: z.enum(CASE_QUEUES).optional(),
  state: z.enum(CASE_STATES).optional(),
  status: z.enum(PUBLIC_CASE_STATUSES).optional(),
  subjectType: z.enum(SUBJECT_TYPES).optional(),
  q: z.string().trim().max(120).optional(),
  externalRef: z.string().min(1).max(120).optional(),
  /** One person's or business's cases: the `subject.id` a case carries, or a directory entry's `id`. */
  subjectId: z.string().min(1).max(80).optional(),
  updatedSince: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(200).optional(),
});
export type ListCasesFilters = z.input<typeof ListCasesQuerySchema>;

export interface CaseListItem {
  /** A copy whose decisions are still made in a different service. */
  externalSource?: string;
  id: string;
  referenceCode: string;
  externalRef: string | null;
  subjectType: SubjectType;
  status: PublicCaseStatus;
  state: CaseState;
  riskLevel: RiskLevel;
  riskScore: number;
  incomplete: boolean;
  policySlug: string;
  policyVersion: number;
  claimedByUserId: string | null;
  pendingOutcome: string | null;
  tags: string[];
  /** Checks that have run: zero until the case has been investigated. */
  checkCount: number;
  /** Why the checks that did not pass did not pass, across every check, most serious first. */
  reasonCodes: CheckReasonCode[];
  /** Screening matches waiting for a person to set aside, confirm or escalate. */
  openMatchCount: number;
  /** Screening matches a person confirmed as the subject: the case must not be approved as is. */
  confirmedMatchCount: number;
  createdAt: string;
  updatedAt: string;
  /** Personal data: the subject's name and company details. */
  subject: {
    id: string;
    displayName: string;
    jurisdiction: string | null;
    registrationNumber: string | null;
    kind: string;
  };
}

export interface CaseListPage {
  cases: CaseListItem[];
  /** Pass back as `cursor`, with the same filters, for the next page. `null` on the last page. */
  nextCursor: string | null;
}

/**
 * What a business's system needs to act on a case, and nothing it should not store: statuses and
 * stable codes, never names, document numbers, reviewer prose or images.
 */
export interface CaseDecisionView {
  id: string;
  referenceCode: string;
  externalRef: string | null;
  metadata: CaseMetadata;
  status: PublicCaseStatus;
  state: CaseState;
  /** Steps the applicant was asked to redo, while the status is awaiting_applicant after a request. */
  requestedSteps: string[];
  checks: Array<{ kind: string; status: CheckStatus; reasonCodes: CheckReasonCode[] }>;
  /** Why the case was declined, in words the business may pass on (`DECLINE_REASON_COPY`). Null unless declined. */
  declineReason: DeclineReason | null;
  createdAt: string;
  updatedAt: string;
  decidedAt: string | null;
}

export const RecordDecisionSchema = z
  .object({
    outcome: z.enum(['approved', 'declined']),
    reason: z.string().trim().min(3).max(1000),
    /** Required with a decline: why, in words you may pass on to the applicant. Not allowed with an approval. */
    declineReason: z.enum(DECLINE_REASONS).optional(),
    /** Your ID for the person who decided. Recorded with the decision; not shown to the applicant. */
    decidedBy: z.string().trim().min(1).max(120),
  })
  .superRefine(declineReasonMatchesOutcome);
export type RecordDecisionRequest = z.input<typeof RecordDecisionSchema>;

export interface RecordDecisionResponse extends CaseActionResponse {
  /** True when a second person must confirm the decision in the console. */
  pendingSecondApproval: boolean;
}

export const WithdrawCaseSchema = z.object({ reason: z.string().trim().min(3).max(500) });

/** The answer to an action that moves a case: withdrawing it, and the console's review actions. */
export interface CaseActionResponse {
  status: PublicCaseStatus;
  state: CaseState;
}

export const AddNoteSchema = z.object({ body: z.string().trim().min(1).max(NOTE_MAX_LENGTH) });
export type AddNoteRequest = z.infer<typeof AddNoteSchema>;

export interface NoteResponse {
  id: string;
  body: string;
  mentions: string[];
}

/** The body of every webhook delivery. */
export interface CaseStatusChangedEvent {
  /** The same on every retry of one event: drop repeats by it. */
  id: string;
  event: WebhookEvent;
  caseId: string;
  referenceCode: string;
  externalRef: string | null;
  metadata: CaseMetadata;
  previousStatus: PublicCaseStatus;
  status: PublicCaseStatus;
  previousState: CaseState;
  state: CaseState;
  /** The lifecycle event that moved the case, such as `api_decided` or `investigation_completed`. */
  trigger: string;
  /** Why the case was declined, in words the business may pass on. Null unless the new status is declined. */
  declineReason: DeclineReason | null;
  occurredAt: string;
}

/**
 * The answer to GET /api/v1/audit/verify. Each case's entries form one hash chain and the
 * workspace's own entries another; `brokenAtId` is the first entry that does not follow from the
 * one before it.
 */
export interface AuditVerification {
  valid: boolean;
  checkedCount: number;
  chainCount: number;
  brokenAtId?: string;
}

/** A person or business in the workspace's directory. */
export interface SubjectListItem {
  id: string;
  kind: SubjectType;
  displayName: string;
  jurisdiction: string | null;
  registrationNumber: string | null;
  lei: string | null;
  caseCount: number;
  /** Cases not yet decided, withdrawn or expired. A subject with open cases cannot be erased. */
  openCaseCount: number;
  erasedAt: string | null;
  createdAt: string;
}

export const ListSubjectsQuerySchema = z.object({
  kind: z.enum(SUBJECT_TYPES).optional(),
  /** Part of a name, registration number, LEI, jurisdiction or your own reference. */
  q: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(200).optional(),
});
export type ListSubjectsFilters = z.input<typeof ListSubjectsQuerySchema>;

/** One page of the directory, newest first. Pass `nextCursor` back as `cursor` for the next. */
export interface SubjectListPage {
  subjects: SubjectListItem[];
  nextCursor: string | null;
}

export const SCREENING_VIEWS = ['open', 'resolved'] as const;
export type ScreeningView = (typeof SCREENING_VIEWS)[number];

export const ListScreeningQuerySchema = z.object({
  /** `open`: matches that still need a person. `resolved`: those someone decided. */
  view: z.enum(SCREENING_VIEWS).default('open'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(200).optional(),
});

/** A possible sanctions, PEP or watchlist match, as the screening queue lists it. Personal data. */
export interface ScreeningQueueItem {
  id: string;
  caseId: string;
  caseReference: string;
  /** The name screened: the case's subject, or a person tied to it, such as an owner. */
  subjectName: string;
  subjectRole: string | null;
  matchedName: string;
  listName: string;
  listCategory: string;
  /** How alike the two names are, from 0 to 1. */
  matchScore: number;
  /** The decision model's estimate, from 0 to 1, that these are different people. Null when it did not run. */
  likelyNotAMatch: number | null;
  status: ScreeningMatchStatus;
  createdAt: string;
  resolvedAt: string | null;
}

/** One page of a screening view, newest first, and how many matches each view holds. */
export interface ScreeningQueuePage {
  matches: ScreeningQueueItem[];
  nextCursor: string | null;
  counts: Record<ScreeningView, number>;
}

export const EraseSubjectSchema = z.object({ reason: z.string().trim().min(3).max(500) });
export type EraseSubjectRequest = z.input<typeof EraseSubjectSchema>;

export interface EraseSubjectResponse {
  erased: true;
  caseCount: number;
  fileCount: number;
}

/** The body of every refusal. Branch on `error`; `message` is for people. */
export interface ApiErrorBody {
  error: string;
  message?: string;
}

/** GET /api/v1/retention: what a workspace holds about people now, and when it goes. */
export interface RetentionSummary {
  /** The newest version of each policy, whose periods new cases follow. */
  policies: Array<{
    id: string;
    name: string;
    slug: string;
    version: number;
    subjectType: string;
    /** Days a document image or selfie is kept after it is sent. */
    documentImagesDays: number;
    /** Days a closed case keeps what it holds about the person after it closes. */
    extractedDataDays: number;
  }>;
  filesStored: number;
  filesDueThisWeek: number;
  /** Closed cases that still hold personal data, and how many of them reach their date within 30 days. */
  closedCasesHoldingData: number;
  closedCasesDueThisMonth: number;
}
