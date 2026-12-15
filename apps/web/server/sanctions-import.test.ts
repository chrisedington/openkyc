import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SanctionsListsResponse } from '@openkyc/core';
import { auditEvents, withTenant } from '@openkyc/db';
import { and, eq } from 'drizzle-orm';
import { buildTenantAdapters } from '@openkyc/pipeline';
import { createTestServer, withAuth, type TestServer } from './test-harness.ts';

const HEADER = 'id,name,type,program,nationality,birth_year';

let t: TestServer;
let a: { tenant: string; admin: string };
let b: { tenant: string; admin: string };

async function workspace(name: string) {
  const { tenantId } = await t.createTenant(name);
  const { cookie } = await t.signInMember(tenantId, 'admin');
  return { tenant: tenantId, admin: cookie };
}

const importList = (ws: { admin: string }, sourceList: string, rows: string[]) =>
  t.request(
    '/api/v1/sanctions/import',
    withAuth(
      { cookie: ws.admin },
      { method: 'POST', body: { sourceList, csv: [HEADER, ...rows].join('\n') } },
    ),
  );

/** The names screening finds for `name` in the workspace, as an investigation would see them. */
async function screen(tenantId: string, name: string): Promise<string[]> {
  const { runtime } = t.server;
  const adapters = await withTenant(runtime.db, tenantId, (tx) =>
    buildTenantAdapters(runtime, tx, tenantId, { allowFixtures: false }),
  );
  const found = await adapters.screening.screen({ name, entityType: 'person' });
  return found.map((c) => c.matchedName);
}

beforeAll(async () => {
  t = await createTestServer();
  a = await workspace('Sanctions A');
  b = await workspace('Sanctions B');
}, 60_000);

afterAll(async () => {
  await t?.close();
});

describe('sanctions lists', () => {
  it('screen only the workspace that imported them', async () => {
    expect((await importList(a, 'Fixture List', ['1,Daniel Reyes,individual,FIXTURE,CO,1961'])).status).toBe(
      200,
    );
    expect(await screen(a.tenant, 'Daniel Reyes')).toEqual(['Daniel Reyes']);
    expect(await screen(b.tenant, 'Daniel Reyes')).toEqual([]);

    // Another workspace importing the same list and IDs neither sees nor changes the first one's.
    expect((await importList(b, 'Fixture List', ['1,Harmless Name,individual,FIXTURE,CO,1961'])).status).toBe(
      200,
    );
    expect(await screen(a.tenant, 'Daniel Reyes')).toEqual(['Daniel Reyes']);
    const providers = (await (
      await t.request('/api/v1/providers', withAuth({ cookie: b.admin }))
    ).json()) as { sanctionsIndexCount: number };
    expect(providers.sanctionsIndexCount).toBe(1);
  });

  it('replace a list when it is imported again, so delisted entries stop matching', async () => {
    await importList(a, 'Other List', ['9,Priya Nair,individual,FIXTURE,GB,1985']);
    const again = await importList(a, 'Fixture List', ['2,Lotte de Vries,individual,FIXTURE,NL,1976']);
    expect(await again.json()).toEqual({ imported: 1, replaced: 1, skippedRows: [] });
    expect(await screen(a.tenant, 'Daniel Reyes')).toEqual([]);
    expect(await screen(a.tenant, 'Lotte de Vries')).toEqual(['Lotte de Vries']);
    // Each list is replaced on its own.
    expect(await screen(a.tenant, 'Priya Nair')).toEqual(['Priya Nair']);
  });

  it('screen every entry of a long list', async () => {
    const rows = Array.from(
      { length: 6000 },
      (_, i) => `${i},Invented Entry ${i},individual,FIXTURE,UTO,1970`,
    );
    rows.push('6000,Viktor Kovalenko,individual,FIXTURE,UTO,1968');
    const res = await importList(a, 'Long List', rows);
    expect(await res.json()).toMatchObject({ imported: 6001 });
    expect(await screen(a.tenant, 'Viktor Kovalenko')).toEqual(['Viktor Kovalenko']);
  });
});

const listsOf = async (cookie: string) =>
  (await (await t.request('/api/v1/sanctions/lists', withAuth({ cookie }))).json()) as SanctionsListsResponse;
const removeList = (cookie: string, name: string) =>
  t.request(
    `/api/v1/sanctions/lists/${encodeURIComponent(name)}`,
    withAuth({ cookie }, { method: 'DELETE' }),
  );

describe('the lists page', () => {
  let ws: { tenant: string; admin: string };
  let viewer: string;
  beforeAll(async () => {
    ws = await workspace('Lists page');
    viewer = (await t.signInMember(ws.tenant, 'viewer')).cookie;
  });

  it('shows each list with its people and businesses, to anyone in the workspace', async () => {
    await importList(ws, 'Watch List B', [
      '1,Invented Person,individual,,UTO,1970',
      '2,Invented Trading Co,entity,,,',
    ]);
    await importList(ws, 'Watch List A', ['1,Another Invented Person,,,,']);
    const answer = await listsOf(viewer);
    expect(answer.screenedWith).toBe('lists');
    expect(answer.lists.map(({ name, people, businesses }) => ({ name, people, businesses }))).toEqual([
      { name: 'Watch List A', people: 1, businesses: 0 },
      { name: 'Watch List B', people: 1, businesses: 1 },
    ]);
    expect(Date.parse(answer.lists[0]?.updatedAt ?? '')).toBeGreaterThan(Date.now() - 60_000);
    // Another workspace's lists are not among them.
    expect((await listsOf(b.admin)).lists.map((l) => l.name)).not.toContain('Watch List A');
  });

  it('says what is wrong with a file it cannot read, and which rows it left out', async () => {
    const noHeader = await t.request(
      '/api/v1/sanctions/import',
      withAuth(
        { cookie: ws.admin },
        { method: 'POST', body: { sourceList: 'Bad', csv: '1,Invented Person\n' } },
      ),
    );
    expect(noHeader.status).toBe(400);
    expect(await noHeader.json()).toMatchObject({
      error: 'invalid_csv',
      message: expect.stringContaining('id and name'),
    });

    const empty = await importList(ws, 'Empty', [',No Id,individual,,,']);
    expect(empty.status).toBe(400);
    expect(await empty.json()).toMatchObject({ error: 'invalid_csv' });

    const partly = await importList(ws, 'Partly', ['1,Invented Person,,,,', ',No Id,,,,']);
    expect(await partly.json()).toEqual({ imported: 1, replaced: 0, skippedRows: [3] });
    expect((await listsOf(ws.admin)).lists.map((l) => l.name)).not.toContain('Bad');
  });

  it('refuses a name that differs from a list only in capitals, and keeps that list whole', async () => {
    await importList(ws, 'Cased List', ['1,Invented Person,,,,']);
    const clash = await importList(ws, 'cased list', [
      '1,Invented Person,,,,',
      '2,Another Invented Person,,,,',
    ]);
    expect(clash.status).toBe(409);
    expect(await clash.json()).toMatchObject({
      error: 'list_name_taken',
      message: expect.stringContaining('already a list named Cased List'),
    });
    const names = (await listsOf(ws.admin)).lists.filter((l) => l.name.toLowerCase() === 'cased list');
    expect(names.map(({ name, people }) => ({ name, people }))).toEqual([{ name: 'Cased List', people: 1 }]);
  });

  it('imports two of the same list at once without losing either', async () => {
    const rows = Array.from({ length: 3000 }, (_, i) => `${i},Invented Entry ${i},individual,,UTO,1970`);
    const both = await Promise.all([importList(ws, 'Busy List', rows), importList(ws, 'Busy List', rows)]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect((await listsOf(ws.admin)).lists.find((l) => l.name === 'Busy List')?.people).toBe(3000);
  });

  it('says it screens with OpenSanctions once a workspace turns it on', async () => {
    const other = await workspace('Lists with OpenSanctions');
    expect((await listsOf(other.admin)).screenedWith).toBe('lists');
    const on = await t.request(
      '/api/v1/providers',
      withAuth(
        { cookie: other.admin },
        {
          method: 'PUT',
          body: { family: 'screening', provider: 'opensanctions', enabled: true, settings: {} },
        },
      ),
    );
    expect(on.status).toBe(200);
    expect((await listsOf(other.admin)).screenedWith).toBe('opensanctions');
  });

  it('lets an admin remove a list, and records it', async () => {
    await importList(ws, 'Mistake', ['1,Invented Person,,,,']);
    expect((await importList({ admin: viewer }, 'Viewer List', ['1,Invented Person,,,,'])).status).toBe(403);
    expect((await removeList(viewer, 'Mistake')).status).toBe(403);
    // Another workspace's admin cannot reach it.
    expect((await removeList(b.admin, 'Mistake')).status).toBe(404);

    const removed = await removeList(ws.admin, 'Mistake');
    expect(await removed.json()).toEqual({ removed: 1 });
    expect((await listsOf(ws.admin)).lists.map((l) => l.name)).not.toContain('Mistake');
    expect((await removeList(ws.admin, 'Mistake')).status).toBe(404);
    const audit = await withTenant(t.server.runtime.db, ws.tenant, (tx) =>
      tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(and(eq(auditEvents.tenantId, ws.tenant), eq(auditEvents.action, 'sanctions.list_removed'))),
    );
    expect(audit.map((e) => e.metadata)).toEqual([{ sourceList: 'Mistake', count: 1 }]);
  });
});
