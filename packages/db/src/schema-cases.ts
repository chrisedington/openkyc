import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { isNotNull } from 'drizzle-orm';
import type {
  CaseState,
  CheckStatus,
  DeclineReason,
  DeviceIpSnapshot,
  LivenessPose,
  LivenessProgress,
  LivenessState,
  PolicyConfig,
  QuestionnaireAnswers,
  QuestionnaireTemplate,
  RiskLevel,
  SubjectType,
  WorkflowDefinition,
} from '@openkyc/core';
import { organizations, users } from './schema-auth.ts';

export const policies = pgTable(
  'policies',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    version: integer('version').notNull(),
    name: text('name').notNull(),
    subjectType: text('subject_type').notNull(),
    config: jsonb('config').$type<PolicyConfig>().notNull(),
    createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('policies_tenant_slug_ver_uidx').on(t.tenantId, t.slug, t.version),
    index('policies_tenant_idx').on(t.tenantId),
  ],
);

export const questionnaires = pgTable(
  'questionnaires',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    version: integer('version').notNull().default(1),
    name: text('name').notNull(),
    subjectType: text('subject_type').notNull(),
    definition: jsonb('definition').$type<QuestionnaireTemplate>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('questionnaires_tenant_slug_ver_uidx').on(t.tenantId, t.slug, t.version),
    index('questionnaires_tenant_idx').on(t.tenantId),
  ],
);

export const workflows = pgTable(
  'workflows',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    version: integer('version').notNull().default(1),
    name: text('name').notNull(),
    subjectType: text('subject_type').notNull(),
    mode: text('mode').notNull().default('simple'),
    policyId: text('policy_id').references(() => policies.id, { onDelete: 'set null' }),
    definition: jsonb('definition').$type<WorkflowDefinition>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('workflows_tenant_slug_ver_uidx').on(t.tenantId, t.slug, t.version),
    index('workflows_tenant_idx').on(t.tenantId),
  ],
);

export const subjects = pgTable(
  'subjects',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    displayName: text('display_name').notNull(),
    jurisdiction: text('jurisdiction'),
    registrationNumber: text('registration_number'),
    lei: text('lei'),
    encryptedProfile: text('encrypted_profile').notNull(),
    externalRef: text('external_ref'),
    /** When an admin erased this subject's data. The record of what was decided stays. */
    erasedAt: timestamp('erased_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('subjects_tenant_idx').on(t.tenantId),
    // The directory: one kind, newest first, paged by (created_at, id).
    index('subjects_directory_idx').on(t.tenantId, t.kind, t.createdAt, t.id),
    index('subjects_external_ref_idx').on(t.tenantId, t.externalRef),
  ],
);

export const cases = pgTable(
  'cases',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    referenceCode: text('reference_code').notNull(),
    subjectId: text('subject_id')
      .notNull()
      .references(() => subjects.id, { onDelete: 'cascade' }),
    subjectType: text('subject_type').$type<SubjectType>().notNull(),
    state: text('state').$type<CaseState>().notNull().default('awaiting_applicant'),
    riskLevel: text('risk_level').$type<RiskLevel>().notNull().default('low'),
    riskScore: integer('risk_score').notNull().default(0),
    incomplete: boolean('incomplete').notNull().default(false),
    /** Why the case's questionnaire or flow rules need a second reviewer. Rewritten by each investigation. */
    secondApprovalReasons: jsonb('second_approval_reasons').$type<string[]>().notNull().default([]),
    policyId: text('policy_id').references(() => policies.id, { onDelete: 'set null' }),
    policySnapshot: jsonb('policy_snapshot').$type<PolicyConfig>().notNull(),
    workflowId: text('workflow_id').references(() => workflows.id, { onDelete: 'set null' }),
    workflowSnapshot: jsonb('workflow_snapshot').$type<WorkflowDefinition>().notNull(),
    /** Set by an import while the source service still owns the decision. */
    externalSource: text('external_source'),
    applicantTokenHash: text('applicant_token_hash').unique(),
    requestedSteps: jsonb('requested_steps').$type<string[]>().notNull().default([]),
    rfiMessage: text('rfi_message'),
    selfieRequestedAt: timestamp('selfie_requested_at', { withTimezone: true }),
    tags: jsonb('tags').$type<string[]>().notNull().default([]),
    claimedByUserId: text('claimed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    firstReviewerUserId: text('first_reviewer_user_id').references(() => users.id, { onDelete: 'set null' }),
    pendingOutcome: text('pending_outcome'),
    /** What a decline tells the business it may pass on. Read only once the case is declined. */
    declineReason: text('decline_reason').$type<DeclineReason>(),
    parentCaseId: text('parent_case_id'),
    /** Where the applicant goes after finishing, set by the business when it created the case. */
    returnUrl: text('return_url'),
    /**
     * When the applicant agreed to the notice the hosted flow showed them. Nothing is collected
     * through the flow before it; the notice's hash is on the case's audit chain.
     */
    applicantConsentedAt: timestamp('applicant_consented_at', { withTimezone: true }),
    /** The business's own identifiers, echoed in reads and webhooks. Never personal data. */
    metadata: jsonb('metadata')
      .$type<Record<string, string | number | boolean | null>>()
      .notNull()
      .default({}),
    lastScreenedAt: timestamp('last_screened_at', { withTimezone: true }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /**
     * Until when the case keeps what it holds about the person: set when the case closes, from its
     * policy's `retention.extractedDataDays`, and cleared when that data is removed.
     */
    dataRetainedUntil: timestamp('data_retained_until', { withTimezone: true }),
    /** When the case's personal data was removed, by its retention period or by erasure. */
    dataRemovedAt: timestamp('data_removed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('cases_tenant_ref_uidx').on(t.tenantId, t.referenceCode),
    // The retention sweep looks for closed cases past their date across every workspace.
    index('cases_data_retained_idx').on(t.dataRetainedUntil).where(isNotNull(t.dataRetainedUntil)),
    index('cases_tenant_state_idx').on(t.tenantId, t.state),
    index('cases_claimed_by_idx').on(t.tenantId, t.claimedByUserId),
    index('cases_tenant_updated_idx').on(t.tenantId, t.updatedAt, t.id),
    index('cases_subject_idx').on(t.tenantId, t.subjectId),
  ],
);

export const ownershipNodes = pgTable(
  'ownership_nodes',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    caseId: text('case_id')
      .notNull()
      .references(() => cases.id, { onDelete: 'cascade' }),
    parentId: text('parent_id'),
    name: text('name').notNull(),
    kind: text('kind').notNull(),
    jurisdiction: text('jurisdiction'),
    registrationNumber: text('registration_number'),
    ownershipPercent: real('ownership_percent'),
    controlRoles: jsonb('control_roles').$type<string[]>().notNull().default([]),
    isUbo: boolean('is_ubo').notNull().default(false),
    screened: boolean('screened').notNull().default(false),
    linkedCaseId: text('linked_case_id'),
    sourceEvidenceId: text('source_evidence_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('ownership_case_idx').on(t.tenantId, t.caseId)],
);

export const evidence = pgTable(
  'evidence',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    caseId: text('case_id')
      .notNull()
      .references(() => cases.id, { onDelete: 'cascade' }),
    citationNumber: integer('citation_number').notNull(),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    source: text('source').notNull(),
    mimeType: text('mime_type'),
    storageKey: text('storage_key'),
    sha256: text('sha256'),
    /** Personal details about the item, such as what was read from a photo, sealed with the tenant's key. */
    encryptedPayload: text('encrypted_payload'),
    /** Only what is not personal, such as the upload slot. */
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('evidence_case_citation_uidx').on(t.caseId, t.citationNumber),
    index('evidence_tenant_case_idx').on(t.tenantId, t.caseId),
    // The retention sweep looks for files past their date across every workspace.
    index('evidence_expires_idx').on(t.expiresAt).where(isNotNull(t.expiresAt)),
  ],
);

export const checks = pgTable(
  'checks',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    caseId: text('case_id')
      .notNull()
      .references(() => cases.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    label: text('label').notNull(),
    status: text('status').$type<CheckStatus>().notNull().default('pending'),
    detail: text('detail').notNull().default(''),
    evidenceIds: jsonb('evidence_ids').$type<string[]>().notNull().default([]),
    riskPoints: integer('risk_points').notNull().default(0),
    warnings: jsonb('warnings').$type<string[]>().notNull().default([]),
    /** Stable codes for why the check did not pass, for API clients. See CHECK_REASON_CODES. */
    reasonCodes: jsonb('reason_codes').$type<string[]>().notNull().default([]),
    /**
     * What the check found, sealed with the tenant's key: names, numbers and dates read from
     * documents and registries are personal data. Null when the check recorded nothing.
     */
    encryptedData: text('encrypted_data'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('checks_tenant_case_idx').on(t.tenantId, t.caseId)],
);

export const screeningMatches = pgTable(
  'screening_matches',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    caseId: text('case_id')
      .notNull()
      .references(() => cases.id, { onDelete: 'cascade' }),
    subjectName: text('subject_name').notNull(),
    subjectBirthYear: integer('subject_birth_year'),
    subjectNationality: text('subject_nationality'),
    subjectRole: text('subject_role'),
    listName: text('list_name').notNull(),
    listCategory: text('list_category').notNull(),
    matchedName: text('matched_name').notNull(),
    matchedBirthYear: integer('matched_birth_year'),
    matchedNationality: text('matched_nationality'),
    matchScore: real('match_score').notNull(),
    riskScore: real('risk_score').notNull(),
    jevFalsePositiveProb: real('jev_false_positive_prob'),
    status: text('status').notNull().default('pending'),
    resolutionReason: text('resolution_reason'),
    resolvedByUserId: text('resolved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    evidenceId: text('evidence_id')
      .notNull()
      .references(() => evidence.id, { onDelete: 'cascade' }),
    sourceUrl: text('source_url'),
    details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('screening_tenant_case_idx').on(t.tenantId, t.caseId),
    // The screening queue: one view's statuses, newest first, paged by (created_at, id).
    index('screening_queue_idx').on(t.tenantId, t.status, t.createdAt, t.id),
  ],
);

export const questionnaireResponses = pgTable(
  'questionnaire_responses',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    caseId: text('case_id')
      .notNull()
      .references(() => cases.id, { onDelete: 'cascade' }),
    questionnaireId: text('questionnaire_id').references(() => questionnaires.id, { onDelete: 'set null' }),
    templateSnapshot: jsonb('template_snapshot').$type<QuestionnaireTemplate>().notNull(),
    answers: jsonb('answers').$type<QuestionnaireAnswers>().notNull(),
    triggeredRules: jsonb('triggered_rules')
      .$type<Array<{ ruleId: string; name: string; effect: string; reason: string }>>()
      .notNull()
      .default([]),
    riskPoints: integer('risk_points').notNull().default(0),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('q_responses_tenant_case_idx').on(t.tenantId, t.caseId)],
);

export const deviceIpReports = pgTable(
  'device_ip_reports',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    caseId: text('case_id')
      .notNull()
      .references(() => cases.id, { onDelete: 'cascade' }),
    ipAddress: text('ip_address').notNull(),
    fingerprintHash: text('fingerprint_hash'),
    isVpnOrTor: boolean('is_vpn_or_tor').notNull().default(false),
    isDataCenter: boolean('is_data_center').notNull().default(false),
    riskPoints: integer('risk_points').notNull().default(0),
    report: jsonb('report').$type<DeviceIpSnapshot>().notNull(),
    capturedAt: timestamp('captured_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('device_ip_tenant_case_idx').on(t.tenantId, t.caseId),
    index('device_ip_fingerprint_idx').on(t.tenantId, t.fingerprintHash),
    index('device_ip_addr_idx').on(t.tenantId, t.ipAddress),
  ],
);

/** A frame the server kept from a liveness challenge: one per completed pose, saved as evidence. */
export interface LivenessKeptFrame {
  pose: LivenessPose;
  evidenceId: string;
  sha256: string;
}

/**
 * One run of the built-in liveness challenge. `state` is the lifecycle in `@openkyc/core`'s
 * liveness module; it changes only through `advanceLiveness` and `failLiveness`.
 */
export const livenessSessions = pgTable(
  'liveness_sessions',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    caseId: text('case_id')
      .notNull()
      .references(() => cases.id, { onDelete: 'cascade' }),
    state: text('state').$type<LivenessState>().notNull(),
    progress: jsonb('progress').$type<Omit<LivenessProgress, 'state'>>().notNull(),
    keptFrames: jsonb('kept_frames').$type<LivenessKeptFrame[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('liveness_tenant_case_idx').on(t.tenantId, t.caseId)],
);
