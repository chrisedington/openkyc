import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { members, organizations } from '@openkyc/db';
import { createTestServer, withAuth, type TestServer } from './test-harness.ts';

// The auth library's organization endpoints would rename, re-role or delete a workspace with no
// step-up and no audit entry. They are all closed; the workspace changes only through our routes.

let t: TestServer;

beforeAll(async () => {
  t = await createTestServer();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

/** Every organization endpoint the plugin declares, read from the library rather than typed. */
const organizationPaths = () =>
  [
    ...new Set(
      Object.values(t.server.auth.api)
        .map((endpoint) => (endpoint as { path?: unknown }).path)
        .filter((path): path is string => typeof path === 'string' && path.startsWith('/organization/')),
    ),
  ].toSorted();

describe("the auth library's organization endpoints", () => {
  it('are closed to everyone, owners included', async () => {
    const { tenantId } = await t.createTenant('Closed Doors Ltd');
    const owner = await t.signInMember(tenantId, 'owner');
    const reviewer = await t.signInMember(tenantId, 'reviewer');
    const paths = organizationPaths();
    expect(paths).toEqual(
      expect.arrayContaining([
        '/organization/delete',
        '/organization/update',
        '/organization/update-member-role',
        '/organization/invite-member',
      ]),
    );

    for (const path of paths) {
      for (const cookie of [owner.cookie, reviewer.cookie]) {
        for (const method of ['GET', 'POST']) {
          const res = await t.request(
            `/api/auth${path}`,
            withAuth(
              { cookie },
              { method, body: method === 'POST' ? { organizationId: tenantId } : undefined },
            ),
          );
          expect({ path, method, status: res.status }).toEqual({ path, method, status: 404 });
        }
      }
    }

    // Nothing changed: the workspace and its owner are still there.
    const [org] = await t.testDb.runtime.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.id, tenantId));
    expect(org?.id).toBe(tenantId);
    const [stillOwner] = await t.testDb.runtime.db
      .select({ role: members.role })
      .from(members)
      .where(eq(members.userId, owner.userId));
    expect(stillOwner?.role).toBe('owner');
  });

  it('leave the rest of sign-in working', async () => {
    const { tenantId } = await t.createTenant('Still Signing In Ltd');
    const owner = await t.signInMember(tenantId, 'owner');
    const session = await t.request('/api/auth/get-session', withAuth({ cookie: owner.cookie }));
    expect(session.status).toBe(200);
    expect(((await session.json()) as { user?: { id: string } }).user?.id).toBe(owner.userId);
  });
});
