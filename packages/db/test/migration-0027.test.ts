import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_KYC_POLICY, STARTER_KYC_WORKFLOW } from '@openkyc/core';
import type { DbRuntime } from '../src/index.ts';
import { agentRuns, cases, evidence, organizations, subjects } from '../src/schema.ts';
import { createTestDatabase, type TestDatabase } from '../src/testing.ts';

// Migration 0027 names the run each investigation's evidence came from, matching a run and its
// evidence by the transaction time both were written at. Fresh test databases hold no runs when it
// runs, so this seeds what an upgrade meets and runs the statement as written.

const STATEMENT = readFileSync(new URL('../migrations/0027_evidence_run_ids.sql', import.meta.url), 'utf8')
  .replace(/^\s*--.*$/gm, '')
  .trim();

let testDb: TestDatabase;
let runtime: DbRuntime;
const tenantId = `org_m27_${randomUUID().slice(0, 8)}`;
const caseId = `case_m27_${randomUUID().slice(0, 8)}`;

const first = new Date('2026-12-16T09:04:47.958Z');
const second = new Date('2026-12-16T15:00:00.123Z');

async function addEvidence(n: number, createdAt: Date, metadata: Record<string, unknown> = {}) {
  const id = `ev_m27_${n}`;
  await runtime.db.insert(evidence).values({
    id,
    tenantId,
    caseId,
    citationNumber: n,
    kind: 'document',
    title: `Item ${n}`,
    source: 'Seeded',
    metadata,
    createdAt,
  });
  return id;
}

const runOf = async (id: string) =>
  (await runtime.db.select({ metadata: evidence.metadata }).from(evidence).where(eq(evidence.id, id)))[0]
    ?.metadata['runId'];

beforeAll(async () => {
  testDb = await createTestDatabase();
  runtime = testDb.runtime;
  await runtime.db.insert(organizations).values({ id: tenantId, name: 'Migration 27', slug: tenantId });
  const subjectId = `sub_m27_${randomUUID().slice(0, 8)}`;
  await runtime.db.insert(subjects).values({
    id: subjectId,
    tenantId,
    kind: 'person',
    displayName: 'Anna Maria Eriksson',
    encryptedProfile: 'sealed',
  });
  await runtime.db.insert(cases).values({
    id: caseId,
    tenantId,
    referenceCode: 'KYC-M27',
    subjectId,
    subjectType: 'person',
    state: 'ready_for_review',
    policySnapshot: DEFAULT_KYC_POLICY,
    workflowSnapshot: STARTER_KYC_WORKFLOW,
  });
});

afterAll(async () => {
  await testDb?.drop();
});

describe('migration 0027', () => {
  it('names the run each investigation item was written with, and leaves uploads alone', async () => {
    const run = (id: string, startedAt: Date) =>
      runtime.db.insert(agentRuns).values({
        id,
        tenantId,
        caseId,
        status: 'completed',
        modelId: 'm',
        decisionModelId: 'd',
        promptVersion: 'v',
        startedAt,
      });
    await run('run_m27_a', first);
    await run('run_m27_b', second);

    const upload = await addEvidence(1, first, { slot: 'id_front' });
    const fromFirst = await addEvidence(2, first);
    const fromSecond = await addEvidence(3, second);
    const tagged = await addEvidence(4, second, { runId: 'run_kept' });
    const elsewhere = await addEvidence(5, new Date('2026-12-16T10:00:00Z'));

    await runtime.pool.query(STATEMENT);

    expect(await runOf(upload)).toBeUndefined();
    expect(await runOf(fromFirst)).toBe('run_m27_a');
    expect(await runOf(fromSecond)).toBe('run_m27_b');
    expect(await runOf(tagged)).toBe('run_kept');
    expect(await runOf(elsewhere)).toBeUndefined();
  });
});
