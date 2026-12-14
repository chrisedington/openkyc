import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appendAuditEvent, verifyAuditLog, withTenant, type DbRuntime } from '../src/index.ts';
import * as schema from '../src/schema.ts';
import { createTestDatabase, type TestDatabase } from '../src/testing.ts';

let testDb: TestDatabase;
let runtime: DbRuntime;

const newTenant = async () => {
  const id = `org_audit_${randomUUID().slice(0, 8)}`;
  await runtime.db.insert(schema.organizations).values({ id, name: 'Audit Workspace', slug: id });
  return id;
};

const append = (tenantId: string, caseId: string | null, action: string, now?: Date) =>
  withTenant(runtime.db, tenantId, (tx) =>
    appendAuditEvent(tx, { tenantId, caseId, action, actorKind: 'system', now }),
  );

const verify = (tenantId: string, caseId?: string) =>
  withTenant(runtime.db, tenantId, (tx) => verifyAuditLog(tx, tenantId, caseId));

beforeAll(async () => {
  testDb = await createTestDatabase();
  runtime = testDb.runtime;
});

afterAll(async () => {
  await testDb?.drop();
});

describe('audit chains', () => {
  it('keeps one chain per case and one for the workspace, and verifies them all', async () => {
    const tenant = await newTenant();
    await append(tenant, 'case_1', 'case.created');
    await append(tenant, 'case_2', 'case.created');
    await append(tenant, null, 'webhook.created');
    await append(tenant, 'case_1', 'case.withdrawn');
    await append(tenant, null, 'api_key.created');

    expect(await verify(tenant)).toEqual({ valid: true, checkedCount: 5, chainCount: 3 });
    expect(await verify(tenant, 'case_1')).toEqual({ valid: true, checkedCount: 2, chainCount: 1 });
  });

  it('does not fork when many writers append to one case at once', async () => {
    const tenant = await newTenant();
    // Separate transactions, as separate requests and workers would be.
    await Promise.all(Array.from({ length: 12 }, (_, i) => append(tenant, 'case_busy', `note.${i}`)));

    const rows = await runtime.db
      .select({ prevHash: schema.auditEvents.prevHash })
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.tenantId, tenant));
    expect(new Set(rows.map((r) => r.prevHash)).size).toBe(12);
    expect(await verify(tenant, 'case_busy')).toMatchObject({ valid: true, checkedCount: 12 });
  });

  it('orders entries by when they went in, even with equal timestamps', async () => {
    const tenant = await newTenant();
    const now = new Date('2026-12-14T10:00:00.000Z');
    await withTenant(runtime.db, tenant, async (tx) => {
      for (const action of ['case.submitted', 'case.investigating', 'case.ready_for_review']) {
        await appendAuditEvent(tx, {
          tenantId: tenant,
          caseId: 'case_tied',
          action,
          actorKind: 'system',
          now,
        });
      }
    });
    expect(await verify(tenant)).toMatchObject({ valid: true, checkedCount: 3 });
  });

  it('names the first entry that does not follow from the one before', async () => {
    const tenant = await newTenant();
    const first = await append(tenant, 'case_t', 'case.created');
    await append(tenant, 'case_t', 'case.submitted');

    // Updates and deletes are refused, so a forger can only add rows. One that claims to follow
    // the first entry, beside the real second one, is caught.
    const forgedId = `aud_${randomUUID()}`;
    await runtime.db.insert(schema.auditEvents).values({
      id: forgedId,
      tenantId: tenant,
      caseId: 'case_t',
      action: 'case.approved',
      actorKind: 'reviewer',
      prevHash: first.entryHash,
      entryHash: 'f'.repeat(64),
    });
    expect(await verify(tenant, 'case_t')).toEqual({
      valid: false,
      checkedCount: 2,
      chainCount: 1,
      brokenAtId: forgedId,
    });
  });
});
