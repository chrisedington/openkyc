import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { JobStatus } from './job-lifecycle.ts';
import type { AgentRecommendation, TraceStep } from '@openkyc/core';
import { organizations, users } from './schema-auth.ts';
import { cases } from './schema-cases.ts';

export const agentRuns = pgTable(
  'agent_runs',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    caseId: text('case_id')
      .notNull()
      .references(() => cases.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('running'),
    modelId: text('model_id').notNull(),
    decisionModelId: text('decision_model_id').notNull(),
    promptVersion: text('prompt_version').notNull(),
    toolCallCount: integer('tool_call_count').notNull().default(0),
    durationMs: integer('duration_ms').notNull().default(0),
    estimatedCostUsd: text('estimated_cost_usd').notNull().default('0.0000'),
    errorMessage: text('error_message'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (t) => [index('agent_runs_tenant_case_idx').on(t.tenantId, t.caseId)],
);

export const agentTraces = pgTable(
  'agent_traces',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    caseId: text('case_id')
      .notNull()
      .references(() => cases.id, { onDelete: 'cascade' }),
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id, { onDelete: 'cascade' }),
    sequence: integer('sequence').notNull(),
    step: jsonb('step').$type<TraceStep>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('agent_traces_run_idx').on(t.tenantId, t.runId, t.sequence)],
);

export const recommendations = pgTable(
  'recommendations',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    caseId: text('case_id')
      .notNull()
      .references(() => cases.id, { onDelete: 'cascade' }),
    runId: text('run_id').references(() => agentRuns.id, { onDelete: 'set null' }),
    payload: jsonb('payload').$type<AgentRecommendation>().notNull(),
    rejectedClaimCount: integer('rejected_claim_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('recommendations_tenant_case_idx').on(t.tenantId, t.caseId)],
);

export const decisions = pgTable(
  'decisions',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    caseId: text('case_id')
      .notNull()
      .references(() => cases.id, { onDelete: 'cascade' }),
    outcome: text('outcome').notNull(),
    stage: text('stage').notNull().default('primary'),
    reason: text('reason').notNull(),
    actorUserId: text('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorKind: text('actor_kind').notNull().default('reviewer'),
    policyVersion: integer('policy_version').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('decisions_tenant_case_idx').on(t.tenantId, t.caseId)],
);

export const caseNotes = pgTable(
  'case_notes',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    caseId: text('case_id')
      .notNull()
      .references(() => cases.id, { onDelete: 'cascade' }),
    authorUserId: text('author_user_id').references(() => users.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    mentions: jsonb('mentions').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('case_notes_tenant_case_idx').on(t.tenantId, t.caseId)],
);

export const providerConfigs = pgTable(
  'provider_configs',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    family: text('family').notNull(),
    provider: text('provider').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
    encryptedCredentials: text('encrypted_credentials'),
    lastTestedAt: timestamp('last_tested_at', { withTimezone: true }),
    lastTestStatus: text('last_test_status'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // One row per provider in a workspace: with two, a stale copy could hold the key that is used.
  (t) => [uniqueIndex('provider_configs_tenant_provider_key').on(t.tenantId, t.family, t.provider)],
);

export const webhooks = pgTable(
  'webhooks',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    events: jsonb('events').$type<string[]>().notNull().default(['case.status_changed']),
    encryptedSecret: text('encrypted_secret').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('webhooks_tenant_idx').on(t.tenantId)],
);

/** One attempt to deliver one event to one endpoint. The job that made it owns the retries. */
export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    webhookId: text('webhook_id')
      .notNull()
      .references(() => webhooks.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    status: text('status').notNull().default('pending'),
    httpStatus: integer('http_status'),
    /** Which attempt of its job this was, counting from 1. */
    attempts: integer('attempts').notNull().default(0),
    /** The `webhook.deliver` job whose attempt this was; its state says whether more will follow. */
    jobId: text('job_id'),
    durationMs: integer('duration_ms'),
    responsePreview: text('response_preview'),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('webhook_deliveries_tenant_idx').on(t.tenantId, t.webhookId),
    index('webhook_deliveries_recent_idx').on(t.tenantId, t.createdAt),
    index('webhook_deliveries_job_idx').on(t.jobId),
  ],
);

export const auditEvents = pgTable(
  'audit_events',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    caseId: text('case_id'),
    action: text('action').notNull(),
    actorKind: text('actor_kind').notNull(),
    actorUserId: text('actor_user_id'),
    previousState: text('previous_state'),
    newState: text('new_state'),
    reason: text('reason'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    prevHash: text('prev_hash').notNull(),
    entryHash: text('entry_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Insertion order. A chain is read in this order: timestamps can tie. */
    seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
  },
  (t) => [
    index('audit_tenant_seq_idx').on(t.tenantId, t.seq),
    index('audit_tenant_case_seq_idx').on(t.tenantId, t.caseId, t.seq),
  ],
);

export const jobs = pgTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id'),
    caseId: text('case_id'),
    type: text('type').notNull(),
    idempotencyKey: text('idempotency_key'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    status: text('status').$type<JobStatus>().notNull().default('queued'),
    runAt: timestamp('run_at', { withTimezone: true }).notNull().defaultNow(),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    lastError: text('last_error'),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    lockedBy: text('locked_by'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('jobs_claim_idx').on(t.status, t.runAt),
    index('jobs_case_type_idx').on(t.caseId, t.type, t.status),
  ],
);

/**
 * Each workspace's own sanctions, PEP and watchlist entries, imported by its admins. One workspace's
 * lists never change another's screening.
 */
export const sanctionsEntries = pgTable(
  'sanctions_entries',
  {
    tenantId: text('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    sourceList: text('source_list').notNull(),
    category: text('category').notNull(),
    entityType: text('entity_type').notNull(),
    primaryName: text('primary_name').notNull(),
    normalizedName: text('normalized_name').notNull(),
    aliases: jsonb('aliases').$type<string[]>().notNull().default([]),
    birthYear: integer('birth_year'),
    nationality: text('nationality'),
    programs: jsonb('programs').$type<string[]>().notNull().default([]),
    sourceUrl: text('source_url'),
    rawRecord: jsonb('raw_record').$type<Record<string, unknown>>().notNull().default({}),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.id] }),
    index('sanctions_tenant_source_idx').on(t.tenantId, t.sourceList),
  ],
);
