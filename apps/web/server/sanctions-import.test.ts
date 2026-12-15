import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@openkyc/db';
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
    expect(await again.json()).toEqual({ imported: 1, replaced: 1 });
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
