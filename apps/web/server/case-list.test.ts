import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiFixture, type ApiFixture } from './api-test-fixture.ts';

interface ListBody {
  cases: Array<{ id: string; externalRef: string | null; status: string; referenceCode: string }>;
  nextCursor: string | null;
}

let api: ApiFixture;
const created: string[] = [];

beforeAll(async () => {
  api = await createApiFixture();
  for (let i = 1; i <= 5; i++) {
    created.push((await api.createKycCase(api.keyA, { externalRef: `acct_list_${i}` })).id);
  }
  await api.createKycCase(api.keyB, { externalRef: 'acct_list_1' });
}, 60_000);

afterAll(async () => {
  await api?.drop();
});

const list = async (query: string, key = api.keyA) => {
  const res = await api.call(key, 'GET', `/api/v1/cases${query}`);
  return { status: res.status, body: (await res.json()) as ListBody };
};

describe('listing cases', () => {
  it('pages through every case once, newest change first', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const { status, body } = await list(`?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      expect(status).toBe(200);
      expect(body.cases.length).toBeLessThanOrEqual(2);
      seen.push(...body.cases.map((c) => c.id));
      cursor = body.nextCursor;
      pages++;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toEqual(created.toReversed());
  });

  it('finds a case by the business’s own reference, within its workspace only', async () => {
    const { body } = await list('?externalRef=acct_list_3');
    expect(body.cases).toHaveLength(1);
    expect(body.cases[0]).toMatchObject({
      id: created[2],
      externalRef: 'acct_list_3',
      status: 'awaiting_applicant',
    });

    const other = await list('?externalRef=acct_list_1', api.keyB);
    expect(other.body.cases).toHaveLength(1);
    expect(other.body.cases[0]?.id).not.toBe(created[0]);
  });

  it('filters by public status and by time of change', async () => {
    expect((await list('?status=awaiting_applicant')).body.cases).toHaveLength(5);
    expect((await list('?status=approved')).body.cases).toHaveLength(0);
    expect((await list('?updatedSince=2999-01-01T00:00:00Z')).body.cases).toHaveLength(0);
    expect((await list('?updatedSince=2000-01-01T00:00:00Z')).body.cases).toHaveLength(5);
  });

  it('reads a search as text, not as a pattern', async () => {
    const { body: all } = await list('?limit=1');
    const reference = all.cases[0]!.referenceCode;
    expect((await list(`?q=${reference.toLowerCase()}`)).body.cases.map((c) => c.referenceCode)).toEqual([
      reference,
    ]);
    expect((await list('?q=%25')).body.cases).toHaveLength(0);
    expect((await list('?q=_')).body.cases).toHaveLength(0);
  });

  it('refuses input it cannot use', async () => {
    expect((await list('?limit=500')).status).toBe(400);
    expect((await list('?status=done')).status).toBe(400);
    expect((await list('?updatedSince=yesterday')).status).toBe(400);
    const bad = await list('?cursor=not-a-cursor');
    expect(bad.status).toBe(400);
    expect((bad.body as unknown as { error: string }).error).toBe('invalid_cursor');
  });

  it('gives an API key nothing for the queue of cases assigned to a person', async () => {
    expect((await list('?queue=assigned')).body.cases).toHaveLength(0);
  });
});
