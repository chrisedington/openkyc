import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LogMailAdapter } from '@openkyc/adapters';
import { auditEvents, invitations, members } from '@openkyc/db';
import { inviteeSignIn, loadServerConfig } from './config.ts';
import {
  TEST_MEMBER_PASSWORD,
  cookieFrom,
  createTestServer,
  withAuth,
  type TestServer,
} from './test-harness.ts';

// A workspace grows by invitation: an admin invites an address with a role, and only someone who
// proves they own that address can join. Roles change and members leave the same way, audited.

let t: TestServer;

beforeAll(async () => {
  t = await createTestServer();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

interface Member {
  cookie: string;
  userId: string;
}

const call = (who: Member, method: string, path: string, body?: unknown) =>
  t.request(path, withAuth({ cookie: who.cookie }, { method, body }));

const confirm = (who: Member) =>
  call(who, 'POST', '/api/security/confirm', { method: 'password', password: TEST_MEMBER_PASSWORD });

const mail = () => {
  const adapter = t.server.config.mail;
  if (!(adapter instanceof LogMailAdapter)) throw new Error('Tests expect the log mailer.');
  return adapter.sent;
};

/** Signs in by emailed code, as an invited person with no account would: proves the mailbox. */
async function signInByCode(email: string): Promise<Member> {
  await t.server.auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } });
  const code = mail()
    .findLast((m) => m.to === email)
    ?.text.match(/code (\d{6})/)?.[1];
  if (!code) throw new Error('No sign-in code was sent.');
  const res = await t.server.auth.api.signInEmailOTP({ body: { email, otp: code }, asResponse: true });
  if (!res.ok) throw new Error(`Sign-in failed: ${await res.text()}`);
  const { user } = (await res.json()) as { user: { id: string } };
  return { cookie: cookieFrom(res), userId: user.id };
}

async function invite(owner: Member, email: string, role: string) {
  const res = await call(owner, 'POST', '/api/v1/team/invitations', { email, role });
  return {
    res,
    body: (await res.json()) as { invitation: { id: string }; inviteUrl: string; error?: string },
  };
}

const teamOf = async (who: Member) =>
  (await (await call(who, 'GET', '/api/v1/team')).json()) as {
    members: { id: string; userId: string; role: string }[];
    invitations: { id: string; email: string }[];
  };

describe('inviting a teammate', () => {
  it('lets the invited address join with its role, and no one else', async () => {
    const { tenantId } = await t.createTenant('Invite Ltd');
    const owner = await t.signInMember(tenantId, 'owner');

    // Inviting widens access, so it needs step-up.
    expect((await invite(owner, 'nina.berg@example.com', 'reviewer')).res.status).toBe(403);
    await confirm(owner);
    const { res, body } = await invite(owner, 'Nina.Berg@example.com', 'reviewer');
    expect(res.status).toBe(201);
    expect(body.inviteUrl).toBe(`https://verify.openkyc.dev/invite/${body.invitation.id}`);
    expect(mail().findLast((m) => m.to === 'nina.berg@example.com')?.text).toContain(body.inviteUrl);
    expect((await teamOf(owner)).invitations.map((i) => i.email)).toEqual(['nina.berg@example.com']);

    // Before signing in, the page can show what the invitation is for.
    const page = await t.request(`/api/invitations/${body.invitation.id}`);
    expect(await page.json()).toMatchObject({
      workspace: 'Invite Ltd',
      role: 'reviewer',
      email: 'nina.berg@example.com',
      state: 'pending',
      signedInAs: null,
    });

    // Someone else who has the link cannot use it.
    const other = await signInByCode('someone.else@example.com').catch((e: Error) => e);
    expect(other).toBeInstanceOf(Error); // invite only: no invitation, no account

    const nina = await signInByCode('nina.berg@example.com');
    // An account made by an emailed code has no name, so joining asks for one.
    const view = (await (await call(nina, 'GET', `/api/invitations/${body.invitation.id}`)).json()) as {
      needsName: boolean;
    };
    expect(view.needsName).toBe(true);
    const nameless = await call(nina, 'POST', `/api/invitations/${body.invitation.id}/accept`);
    expect(nameless.status).toBe(400);
    expect(((await nameless.json()) as { error: string }).error).toBe('name_required');
    const accepted = await call(nina, 'POST', `/api/invitations/${body.invitation.id}/accept`, {
      name: '  Nina Berg ',
    });
    expect(accepted.status).toBe(200);
    const me = (await (await call(nina, 'GET', '/api/security/me')).json()) as {
      user: { role: string; name: string };
      tenant: { id: string };
    };
    expect(me).toMatchObject({ user: { role: 'reviewer', name: 'Nina Berg' }, tenant: { id: tenantId } });

    // The link is spent: a second use is not a second membership.
    expect((await call(nina, 'POST', `/api/invitations/${body.invitation.id}/accept`)).status).toBe(200);
    const memberships = await t.testDb.runtime.db
      .select({ id: members.id })
      .from(members)
      .where(and(eq(members.organizationId, tenantId), eq(members.userId, nina.userId)));
    expect(memberships).toHaveLength(1);
    expect((await teamOf(owner)).invitations).toHaveLength(0);

    const actions = (
      await t.testDb.runtime.db
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(eq(auditEvents.tenantId, tenantId))
    ).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['team.invited', 'team.joined']));
  });

  it('refuses a signed-in person whose address is not the invited one', async () => {
    const { tenantId } = await t.createTenant('Mismatch Ltd');
    const owner = await t.signInMember(tenantId, 'owner');
    await confirm(owner);
    const { body } = await invite(owner, 'invited.person@example.com', 'viewer');
    const stranger = await t.signInMember((await t.createTenant('Elsewhere Ltd')).tenantId, 'owner');
    const res = await call(stranger, 'POST', `/api/invitations/${body.invitation.id}/accept`);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe('email_mismatch');
  });

  it('cannot be used once revoked or run out, and a new invitation replaces the old link', async () => {
    const { tenantId } = await t.createTenant('Lifecycle Ltd');
    const owner = await t.signInMember(tenantId, 'owner');
    await confirm(owner);
    const first = await invite(owner, 'omar.haddad@example.com', 'reviewer');
    const second = await invite(owner, 'omar.haddad@example.com', 'senior_reviewer');
    const omar = await signInByCode('omar.haddad@example.com');
    const replaced = await call(omar, 'POST', `/api/invitations/${first.body.invitation.id}/accept`);
    expect(replaced.status).toBe(410);

    expect(
      (await call(owner, 'POST', `/api/v1/team/invitations/${second.body.invitation.id}/revoke`)).status,
    ).toBe(200);
    const revoked = await call(omar, 'POST', `/api/invitations/${second.body.invitation.id}/accept`);
    expect(((await revoked.json()) as { error: string }).error).toBe('invitation_revoked');

    const third = await invite(owner, 'omar.haddad@example.com', 'reviewer');
    await t.testDb.runtime.db
      .update(invitations)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(invitations.id, third.body.invitation.id));
    const late = await call(omar, 'POST', `/api/invitations/${third.body.invitation.id}/accept`);
    expect(late.status).toBe(410);
    expect(((await late.json()) as { error: string }).error).toBe('invitation_expired');
    const [row] = await t.testDb.runtime.db
      .select({ status: invitations.status })
      .from(invitations)
      .where(eq(invitations.id, third.body.invitation.id));
    expect(row?.status).toBe('expired');
  });

  it('lets only admins invite, and only owners invite owners', async () => {
    const { tenantId } = await t.createTenant('Roles Ltd');
    const admin = await t.signInMember(tenantId, 'admin');
    const reviewer = await t.signInMember(tenantId, 'reviewer');
    await confirm(admin);
    await confirm(reviewer);
    expect((await invite(reviewer, 'x@example.com', 'viewer')).res.status).toBe(403);
    const asOwner = await invite(admin, 'y@example.com', 'owner');
    expect(asOwner.res.status).toBe(403);
    expect(asOwner.body.error).toBe('owner_only');
    expect((await invite(admin, 'y@example.com', 'admin')).res.status).toBe(201);
  });
});

describe('changing and removing members', () => {
  it('keeps one owner, lets only owners touch owners, and audits each change', async () => {
    const { tenantId } = await t.createTenant('Members Ltd');
    const owner = await t.signInMember(tenantId, 'owner');
    const admin = await t.signInMember(tenantId, 'admin');
    const reviewer = await t.signInMember(tenantId, 'reviewer');
    const idOf = async (userId: string) => (await teamOf(owner)).members.find((m) => m.userId === userId)?.id;
    const ownerId = await idOf(owner.userId);
    const reviewerId = await idOf(reviewer.userId);

    // Changing a role needs step-up.
    expect(
      (await call(admin, 'PATCH', `/api/v1/team/members/${reviewerId}`, { role: 'senior_reviewer' })).status,
    ).toBe(403);
    await confirm(admin);
    await confirm(owner);
    expect(
      (await call(admin, 'PATCH', `/api/v1/team/members/${reviewerId}`, { role: 'senior_reviewer' })).status,
    ).toBe(200);
    const adminOnOwner = await call(admin, 'DELETE', `/api/v1/team/members/${ownerId}`);
    expect(adminOnOwner.status).toBe(403);
    const lastOwner = await call(owner, 'PATCH', `/api/v1/team/members/${ownerId}`, { role: 'admin' });
    expect(lastOwner.status).toBe(409);
    expect(((await lastOwner.json()) as { error: string }).error).toBe('last_owner');

    // A removed member loses access on their next request.
    expect((await call(admin, 'DELETE', `/api/v1/team/members/${reviewerId}`)).status).toBe(200);
    expect((await call(reviewer, 'GET', '/api/v1/cases')).status).toBe(403);

    const changes = await t.testDb.runtime.db
      .select({ action: auditEvents.action, metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(eq(auditEvents.tenantId, tenantId));
    expect(changes.map((c) => c.action)).toEqual(
      expect.arrayContaining(['team.role_changed', 'team.member_removed']),
    );
  });

  it('withdraws invitations their sender can no longer give', async () => {
    const { tenantId } = await t.createTenant('Grants Ltd');
    const owner = await t.signInMember(tenantId, 'owner');
    const coOwner = await t.signInMember(tenantId, 'owner');
    const admin = await t.signInMember(tenantId, 'admin');
    for (const who of [owner, coOwner, admin]) await confirm(who);
    const idOf = async (userId: string) => (await teamOf(owner)).members.find((m) => m.userId === userId)?.id;
    const statusOf = async (id: string) =>
      (await t.testDb.runtime.db.select().from(invitations).where(eq(invitations.id, id)))[0]?.status;

    const ownerInvite = (await invite(coOwner, 'farah.owner@example.com', 'owner')).body.invitation.id;
    const keptInvite = (await invite(coOwner, 'li.reviewer@example.com', 'reviewer')).body.invitation.id;
    const adminInvite = (await invite(admin, 'sam.viewer@example.com', 'viewer')).body.invitation.id;

    // An owner made admin can still invite reviewers, but no longer owners.
    expect(
      (await call(owner, 'PATCH', `/api/v1/team/members/${await idOf(coOwner.userId)}`, { role: 'admin' }))
        .status,
    ).toBe(200);
    expect(await statusOf(ownerInvite)).toBe('revoked');
    expect(await statusOf(keptInvite)).toBe('pending');

    // A removed admin's invitations go with them.
    expect((await call(owner, 'DELETE', `/api/v1/team/members/${await idOf(admin.userId)}`)).status).toBe(
      200,
    );
    expect(await statusOf(adminInvite)).toBe('revoked');
    const removal = await t.testDb.runtime.db
      .select({ metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenantId), eq(auditEvents.action, 'team.member_removed')));
    expect(removal[0]?.metadata).toMatchObject({ withdrawnInvitations: [adminInvite] });

    // A link whose sender left some other way is refused when used, and stays refused.
    const orphan = (await invite(coOwner, 'ivo.reviewer@example.com', 'reviewer')).body.invitation.id;
    await t.testDb.runtime.db
      .delete(members)
      .where(and(eq(members.organizationId, tenantId), eq(members.userId, coOwner.userId)));
    const ivo = await signInByCode('ivo.reviewer@example.com');
    const accept = await call(ivo, 'POST', `/api/invitations/${orphan}/accept`);
    expect(accept.status).toBe(410);
    expect(((await accept.json()) as { error: string }).error).toBe('invitation_revoked');
    expect(await statusOf(orphan)).toBe('revoked');
  });

  it('cannot reach another workspace’s members or invitations', async () => {
    const a = await t.createTenant('Tenant A Team');
    const b = await t.createTenant('Tenant B Team');
    const ownerA = await t.signInMember(a.tenantId, 'owner');
    const ownerB = await t.signInMember(b.tenantId, 'owner');
    const reviewerB = await t.signInMember(b.tenantId, 'reviewer');
    await confirm(ownerA);
    await confirm(ownerB);
    const memberB = (await teamOf(ownerB)).members.find((m) => m.userId === reviewerB.userId)?.id;
    const inviteB = await invite(ownerB, 'b.only@example.com', 'viewer');

    expect((await call(ownerA, 'PATCH', `/api/v1/team/members/${memberB}`, { role: 'admin' })).status).toBe(
      404,
    );
    expect((await call(ownerA, 'DELETE', `/api/v1/team/members/${memberB}`)).status).toBe(404);
    expect(
      (await call(ownerA, 'POST', `/api/v1/team/invitations/${inviteB.body.invitation.id}/revoke`)).status,
    ).toBe(404);
    expect((await teamOf(ownerA)).members.map((m) => m.userId)).not.toContain(reviewerB.userId);
    expect((await teamOf(ownerA)).invitations).toHaveLength(0);
    const [still] = await t.testDb.runtime.db
      .select({ role: members.role })
      .from(members)
      .where(eq(members.id, memberB ?? ''));
    expect(still?.role).toBe('reviewer');
  });
});

describe('a server where no one could accept an invitation', () => {
  const base = { APP_ENV: 'test', APP_URL: 'https://verify.openkyc.dev', DATABASE_URL: 'postgres://unused' };
  // Test values only: production refuses to start without its own secrets.
  const production = {
    APP_ENV: 'production',
    BETTER_AUTH_SECRET: 'team-test-auth-secret-0123456789abcdef0123',
    OPENKYC_MASTER_KEY: 'team-test-master-key-0123456789abcdef0123',
  };

  it('knows how an invited person can prove their address', () => {
    // Production logs never show sign-in codes, so without SMTP or Google there is no way in.
    expect(inviteeSignIn(loadServerConfig({ ...base, ...production }))).toEqual({
      emailed: false,
      emailCode: false,
      google: false,
    });
    expect(inviteeSignIn(loadServerConfig(base)).emailCode).toBe(true);
    expect(
      inviteeSignIn(loadServerConfig({ ...base, ...production, SMTP_HOST: 'smtp.example.com' })),
    ).toEqual({
      emailed: true,
      emailCode: true,
      google: false,
    });
    expect(
      inviteeSignIn(
        loadServerConfig({
          ...base,
          ...production,
          GOOGLE_CLIENT_ID: 'id',
          GOOGLE_CLIENT_SECRET: 'secret',
        }),
      ).google,
    ).toBe(true);
  });

  it('refuses to send an invitation and says what to set up', async () => {
    const quiet = await createTestServer(production);
    try {
      const { tenantId } = await quiet.createTenant('Quiet Ltd');
      const owner = await quiet.signInMember(tenantId, 'owner');
      const as = (method: string, path: string, body?: unknown) =>
        quiet.request(path, withAuth({ cookie: owner.cookie }, { method, body }));
      await as('POST', '/api/security/confirm', { method: 'password', password: TEST_MEMBER_PASSWORD });
      const team = (await (await as('GET', '/api/v1/team')).json()) as { signIn: unknown };
      expect(team.signIn).toEqual({ emailed: false, emailCode: false, google: false });
      const res = await as('POST', '/api/v1/team/invitations', {
        email: 'ada.lane@example.com',
        role: 'reviewer',
      });
      expect(res.status).toBe(409);
      const body = (await res.json()) as { error: string; message: string };
      expect(body.error).toBe('no_sign_in_method');
      expect(body.message).toMatch(/SMTP_HOST/);
    } finally {
      await quiet.close();
    }
  });
});
