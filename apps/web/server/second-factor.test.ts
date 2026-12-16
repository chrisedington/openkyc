import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LogMailAdapter } from '@openkyc/adapters';
import { users } from '@openkyc/db';
import { authenticatorCode } from './test-authenticator.ts';
import { cookieFrom, createTestServer, TEST_MEMBER_PASSWORD, type TestServer } from './test-harness.ts';

describe('the second factor after a sign-in code', () => {
  let t: TestServer;

  beforeAll(async () => {
    t = await createTestServer();
  }, 60_000);

  afterAll(async () => {
    await t?.close();
  });

  const post = (path: string, cookie: string, body: unknown) =>
    t.server.app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: t.server.config.appUrl, cookie },
      body: JSON.stringify(body),
    });
  const signedIn = async (cookie: string) => {
    const res = await t.server.app.request('/api/auth/get-session', { headers: { cookie } });
    return ((await res.json()) as { session?: unknown } | null)?.session !== undefined;
  };

  /** A member with an authenticator app turned on as Settings does it: the password, then a code. */
  const memberWithTheApp = async (workspace: string) => {
    const { tenantId } = await t.createTenant(workspace);
    const { cookie, userId } = await t.signInMember(tenantId, 'admin');
    // As after accepting an invitation by code. Until an address is proven, Better Auth's first code
    // sign-in to it ends every session and removes the password, in case someone else registered it.
    const [member] = await t.testDb.runtime.db
      .update(users)
      .set({ emailVerified: true })
      .where(eq(users.id, userId))
      .returning();
    const turnOn = async (session: string) => {
      const enabled = await post('/api/auth/two-factor/enable', session, { password: TEST_MEMBER_PASSWORD });
      expect(enabled.status).toBe(200);
      const { totpURI, backupCodes } = (await enabled.json()) as { totpURI: string; backupCodes: string[] };
      const secret = new URL(totpURI).searchParams.get('secret') ?? '';
      const activated = await post('/api/auth/two-factor/verify-totp', cookieFrom(enabled) || session, {
        code: authenticatorCode(secret),
      });
      expect(activated.status).toBe(200);
      return { secret, backupCodes, session: cookieFrom(activated) };
    };
    return { email: member?.email ?? '', turnOn, ...(await turnOn(cookie)) };
  };

  /** Signs in with an emailed code, from a browser holding `held` cookies. */
  const codeSignIn = async (email: string, held = '') => {
    const mail = t.server.config.mail;
    if (!(mail instanceof LogMailAdapter)) throw new Error('Tests expect the log mailer.');
    await t.server.auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } });
    const otp = mail.sent.findLast((m) => m.to === email)?.text.match(/code (\d{6})/)?.[1] ?? '';
    const byCode = await post('/api/auth/sign-in/email-otp', held, { email, otp });
    expect(byCode.status).toBe(200);
    return {
      asked: ((await byCode.json()) as { twoFactorRedirect?: boolean }).twoFactorRedirect === true,
      byCode,
    };
  };

  it('asks for the authenticator after a code, as after a password, and signs in once it is given', async () => {
    const { email, secret, backupCodes } = await memberWithTheApp('Halvorsen Freight');

    // A sign-in code alone gives no session: the authenticator is asked for.
    const signInByCode = async (held = '') => {
      const { asked, byCode } = await codeSignIn(email, held);
      expect(asked).toBe(true);
      const pending = cookieFrom(byCode);
      expect(await signedIn(pending)).toBe(false);
      return pending;
    };

    // With a code from the app, the sign-in completes.
    const done = await post('/api/auth/two-factor/verify-totp', await signInByCode(), {
      code: authenticatorCode(secret),
    });
    expect(done.status).toBe(200);
    expect(await signedIn(cookieFrom(done))).toBe(true);

    // Signed in again from a browser that holds a session, as "Sign in again" does: the held session
    // ends as the app is asked for, and finishing gives a new one.
    const held = cookieFrom(done);
    const pending = await signInByCode(held);
    expect(await signedIn(held)).toBe(false);
    const again = await post('/api/auth/two-factor/verify-totp', pending, {
      code: authenticatorCode(secret),
    });
    expect(again.status).toBe(200);
    expect(cookieFrom(again)).not.toBe(held);
    expect(await signedIn(cookieFrom(again))).toBe(true);

    // Without the app, a recovery code completes it instead, so losing the app locks no one out.
    const recovered = await post('/api/auth/two-factor/verify-backup-code', await signInByCode(), {
      code: backupCodes[0],
    });
    expect(recovered.status).toBe(200);
    expect(await signedIn(cookieFrom(recovered))).toBe(true);
  });

  it('asks a trusted browser again once the app is turned off and on, from wherever', async () => {
    const { email, secret, session, turnOn } = await memberWithTheApp('Brightwater Mills');
    const trustCookie = (res: Response) =>
      cookieFrom(res)
        .split('; ')
        .find((c) => c.includes('trust_device')) ?? '';

    // This browser is trusted to skip the step, and does.
    const pending = cookieFrom((await codeSignIn(email)).byCode);
    const trusting = await post('/api/auth/two-factor/verify-totp', pending, {
      code: authenticatorCode(secret),
      trustDevice: true,
    });
    expect(trusting.status).toBe(200);
    const skipped = await codeSignIn(email, trustCookie(trusting));
    expect(skipped.asked).toBe(false);
    const trusted = trustCookie(skipped.byCode);
    expect(trusted).not.toBe('');

    // Turned off from another browser, then set up again.
    const off = await post('/api/auth/two-factor/disable', session, { password: TEST_MEMBER_PASSWORD });
    expect(off.status).toBe(200);
    await turnOn(cookieFrom(off));

    // The browser trusted before is asked for the new app like any other.
    expect((await codeSignIn(email, trusted)).asked).toBe(true);
  });
});
