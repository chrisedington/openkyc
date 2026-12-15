import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_KYC_POLICY, STARTER_KYC_WORKFLOW } from '@openkyc/core';
import { getOrCreateTenantDek, withTenant, type DbRuntime } from '../src/index.ts';
import { cases, organizations, subjects } from '../src/schema.ts';
import { createTestDatabase, type TestDatabase } from '../src/testing.ts';

// Migration 0022 dates the cases that closed before retention counted from closing. Fresh test
// databases hold no cases when it runs, so this seeds the rows an upgrade meets and runs its
// backfill statements as written.

const DAY = 86_400_000;
const BACKFILL = readFileSync(new URL('../migrations/0022_case_data_retention.sql', import.meta.url), 'utf8')
  .split('--> statement-breakpoint')
  .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
  .filter((s) => s.startsWith('UPDATE'));

let testDb: TestDatabase;
let runtime: DbRuntime;
const tenantId = `org_m22_${randomUUID().slice(0, 8)}`;

async function addCase(row: {
  state: 'approved' | 'withdrawn' | 'awaiting_applicant';
  decidedAt?: Date;
  updatedAt: Date;
  keepDays?: number;
  erasedAt?: Date;
}): Promise<string> {
  const id = `case_m22_${randomUUID().slice(0, 8)}`;
  const subjectId = `sub_m22_${randomUUID().slice(0, 8)}`;
  await withTenant(runtime.db, tenantId, async (tx) => {
    const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
    await tx.insert(subjects).values({
      id: subjectId,
      tenantId,
      kind: 'person',
      displayName: row.erasedAt ? '[Erased]' : 'Invented Applicant',
      encryptedProfile: runtime.crypto.encryptJson(dek, tenantId, {}),
      erasedAt: row.erasedAt ?? null,
    });
    await tx.insert(cases).values({
      id,
      tenantId,
      referenceCode: `KYC-${randomUUID().slice(0, 6).toUpperCase()}`,
      subjectId,
      subjectType: 'person',
      policySnapshot: {
        ...DEFAULT_KYC_POLICY,
        retention: { ...DEFAULT_KYC_POLICY.retention, extractedDataDays: row.keepDays ?? 1825 },
      },
      workflowSnapshot: STARTER_KYC_WORKFLOW,
      state: row.state,
      decidedAt: row.decidedAt ?? null,
      updatedAt: row.updatedAt,
    });
  });
  return id;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  runtime = testDb.runtime;
  await runtime.db.insert(organizations).values({ id: tenantId, name: 'Migration 22', slug: tenantId });
});

afterAll(async () => {
  await testDb?.drop();
});

describe('migration 0022 backfill', () => {
  it('dates closed cases from their decision, leaves open ones, and marks erased people’s cases removed', async () => {
    expect(BACKFILL).toHaveLength(2);
    const decided = new Date('2020-01-01T00:00:00Z');
    const lastChange = new Date('2021-06-01T12:00:00Z');
    const erased = new Date('2023-03-03T00:00:00Z');
    const ids = {
      decided: await addCase({
        state: 'approved',
        decidedAt: decided,
        updatedAt: lastChange,
        keepDays: 1825,
      }),
      withdrawn: await addCase({ state: 'withdrawn', updatedAt: lastChange, keepDays: 400 }),
      open: await addCase({ state: 'awaiting_applicant', updatedAt: lastChange }),
      erased: await addCase({
        state: 'approved',
        decidedAt: decided,
        updatedAt: lastChange,
        erasedAt: erased,
      }),
      oldPolicy: await addCase({ state: 'withdrawn', updatedAt: lastChange }),
    };
    // A policy saved before extractedDataDays existed counts as the default, five years.
    await runtime.pool.query(
      `UPDATE cases SET policy_snapshot = policy_snapshot #- '{retention,extractedDataDays}' WHERE id = $1`,
      [ids.oldPolicy],
    );

    for (const statement of BACKFILL) await runtime.pool.query(statement);

    const rows = await withTenant(runtime.db, tenantId, (tx) =>
      tx
        .select({ id: cases.id, until: cases.dataRetainedUntil, removed: cases.dataRemovedAt })
        .from(cases)
        .where(inArray(cases.id, Object.values(ids))),
    );
    const of = (id: string) => rows.find((r) => r.id === id);
    expect(of(ids.decided)).toMatchObject({ until: new Date(decided.getTime() + 1825 * DAY), removed: null });
    expect(of(ids.withdrawn)).toMatchObject({
      until: new Date(lastChange.getTime() + 400 * DAY),
      removed: null,
    });
    expect(of(ids.open)).toMatchObject({ until: null, removed: null });
    expect(of(ids.erased)).toMatchObject({ until: null, removed: erased });
    expect(of(ids.oldPolicy)).toMatchObject({
      until: new Date(lastChange.getTime() + 1825 * DAY),
      removed: null,
    });

    // Running it again changes nothing.
    for (const statement of BACKFILL) await runtime.pool.query(statement);
    const again = await withTenant(runtime.db, tenantId, (tx) =>
      tx
        .select({ id: cases.id, until: cases.dataRetainedUntil, removed: cases.dataRemovedAt })
        .from(cases)
        .where(eq(cases.tenantId, tenantId)),
    );
    expect(again.toSorted((a, b) => a.id.localeCompare(b.id))).toEqual(
      rows.toSorted((a, b) => a.id.localeCompare(b.id)),
    );
  });
});
