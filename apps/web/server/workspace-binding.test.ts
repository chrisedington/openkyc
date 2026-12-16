import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ACCOUNT_CHANGED,
  ACCOUNT_HEADER,
  API_SCOPES,
  WORKSPACE_CHANGED,
  WORKSPACE_HEADER,
} from '@openkyc/core';
import { cases, members } from '@openkyc/db';
import { createTestServer, withAuth, type TestServer } from './test-harness.ts';

// A browser's session works in one workspace at a time, and another tab can move it. The console
// names the workspace it shows on each request; a request from a page that shows another is
// refused, so no one changes one workspace while looking at another. The name is only compared.

let t: TestServer;
let labs: string;
let payments: string;
let elsewhere: string;
let cookie: string;
let memberId: string;

const call = (method: string, path: string, shown?: string, body?: unknown) =>
  t.request(
    path,
    withAuth({ cookie }, { method, body, headers: shown === undefined ? {} : { [WORKSPACE_HEADER]: shown } }),
  );
const openCase = (shown?: string) =>
  call('POST', '/api/v1/cases', shown, { subjectType: 'person', person: { fullName: 'Amara Okafor' } });
const casesIn = async (tenantId: string) =>
  (await t.testDb.runtime.db.select({ id: cases.id }).from(cases).where(eq(cases.tenantId, tenantId))).length;
const tenantOf = async (res: Response) => ((await res.json()) as { tenant: { id: string } }).tenant.id;

beforeAll(async () => {
  t = await createTestServer();
  labs = (await t.createTenant('Okafor Labs')).tenantId;
  payments = (await t.createTenant('Okafor Payments')).tenantId;
  elsewhere = (await t.createTenant('Elsewhere Ltd')).tenantId;
  const member = await t.signInMember(labs, 'admin');
  cookie = member.cookie;
  memberId = member.userId;
  await t.testDb.runtime.db
    .insert(members)
    .values({ id: randomUUID(), organizationId: payments, userId: member.userId, role: 'admin' });
  // Another tab moves the session to Payments; the page under test still shows Labs.
  expect(
    (await call('POST', '/api/security/switch-workspace', undefined, { organizationId: payments })).status,
  ).toBe(200);
}, 60_000);

afterAll(async () => {
  await t?.close();
});

describe('the workspace a page shows', () => {
  it('acts in the session’s workspace when a page names it, or names none', async () => {
    expect(await tenantOf(await call('GET', '/api/security/me', payments))).toBe(payments);
    expect(await tenantOf(await call('GET', '/api/security/me'))).toBe(payments);
    expect((await openCase(payments)).status).toBe(201);
    expect(await casesIn(payments)).toBe(1);
  });

  it('refuses reads and writes from a page that shows another workspace, and changes neither', async () => {
    const write = await openCase(labs);
    expect(write.status).toBe(409);
    expect(((await write.json()) as { error: string }).error).toBe(WORKSPACE_CHANGED);
    expect((await call('GET', '/api/v1/cases', labs)).status).toBe(409);
    expect(await casesIn(labs)).toBe(0);
    expect(await casesIn(payments)).toBe(1);
  });

  it('answers a page naming a workspace the person is not in as it answers any other', async () => {
    const theirs = await openCase(elsewhere);
    const mine = await openCase(labs);
    expect(theirs.status).toBe(409);
    expect(await theirs.json()).toEqual(await mine.json());
    expect(await casesIn(elsewhere)).toBe(0);
  });

  it('leaves API keys alone: their workspace is the key’s', async () => {
    const key = await t.createApiKey(payments, [...API_SCOPES]);
    const res = await t.request(
      '/api/v1/cases',
      withAuth({ apiKey: key }, { headers: { [WORKSPACE_HEADER]: labs } }),
    );
    expect(res.status).toBe(200);
  });

  it('refuses a page opened for someone else, moving the workspace back included', async () => {
    // Another tab signs the browser in as another person, who is in both workspaces and works in
    // Payments. The page under test was opened for the first person and shows Labs.
    const other = await t.signInMember(payments, 'admin');
    await t.testDb.runtime.db
      .insert(members)
      .values({ id: randomUUID(), organizationId: labs, userId: other.userId, role: 'admin' });
    const asThem = (method: string, path: string, headers: Record<string, string> = {}, body?: unknown) =>
      t.request(path, withAuth({ cookie: other.cookie }, { method, body, headers }));
    expect(
      (await asThem('POST', '/api/security/switch-workspace', {}, { organizationId: payments })).status,
    ).toBe(200);
    const oldPage = { [WORKSPACE_HEADER]: labs, [ACCOUNT_HEADER]: memberId };
    const before = await casesIn(labs);
    for (const res of [
      await asThem('POST', '/api/security/switch-workspace', oldPage, { organizationId: labs }),
      await asThem('POST', '/api/v1/cases', oldPage, {
        subjectType: 'person',
        person: { fullName: 'Amara Okafor' },
      }),
      await asThem('GET', '/api/v1/cases', oldPage),
    ]) {
      expect(res.status).toBe(409);
      expect(((await res.json()) as { error: string }).error).toBe(ACCOUNT_CHANGED);
    }
    expect(await casesIn(labs)).toBe(before);
    // Their session stays where they left it, and a page opened for them acts as before.
    expect(await tenantOf(await asThem('GET', '/api/security/me'))).toBe(payments);
    const theirPage = { [WORKSPACE_HEADER]: payments, [ACCOUNT_HEADER]: other.userId };
    expect((await asThem('GET', '/api/v1/cases', theirPage)).status).toBe(200);
  });

  it('refuses a page opened for someone else when the person signed in now has no workspace', async () => {
    // Someone whose only workspace has since removed them.
    const newcomer = await t.signInMember(elsewhere, 'reviewer');
    await t.testDb.runtime.db.delete(members).where(eq(members.userId, newcomer.userId));
    const res = await t.request(
      '/api/v1/cases',
      withAuth(
        { cookie: newcomer.cookie },
        { headers: { [WORKSPACE_HEADER]: labs, [ACCOUNT_HEADER]: memberId } },
      ),
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe(ACCOUNT_CHANGED);
  });

  it('lets a page that still shows the old workspace move the session back, then act there', async () => {
    const back = await call('POST', '/api/security/switch-workspace', labs, { organizationId: labs });
    expect(back.status).toBe(200);
    expect((await openCase(labs)).status).toBe(201);
    expect(await casesIn(labs)).toBe(1);
  });
});
