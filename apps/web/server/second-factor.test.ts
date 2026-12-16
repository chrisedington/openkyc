import { createHmac } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LogMailAdapter } from '@openkyc/adapters';
import { users } from '@openkyc/db';
import { cookieFrom, createTestServer, TEST_MEMBER_PASSWORD, type TestServer } from './test-harness.ts';

/** The code an authenticator app shows now for a base32 secret (RFC 6238: SHA-1, 6 digits, 30 s). */
function authenticatorCode(secret: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secret.replace(/=+$/, '').toUpperCase()]
    .map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const hmac = createHmac('sha1', key).update(counter).digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0xf;
  return ((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
}

describe('the second factor after a sign-in code', () => {
  let t: TestServer;

  beforeAll(async () => {
    t = await createTestServer();
  }, 60_000);

  afterAll(async () => {
    await t?.close();
  });

  it('asks for the authenticator after a code, as after a password, and signs in once it is given', async () => {
    const origin = t.server.config.appUrl;
    const post = (path: string, cookie: string, body: unknown) =>
      t.server.app.request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin, cookie },
        body: JSON.stringify(body),
      });
    const signedIn = async (cookie: string) => {
      const res = await t.server.app.request('/api/auth/get-session', { headers: { cookie } });
      return ((await res.json()) as { session?: unknown } | null)?.session !== undefined;
    };
    const { tenantId } = await t.createTenant('Halvorsen Freight');
    const { cookie, userId } = await t.signInMember(tenantId, 'admin');
    const [member] = await t.testDb.runtime.db.select().from(users).where(eq(users.id, userId));
    const email = member?.email ?? '';

    // Turned on as Settings does it: the password, then a code from the app.
    const enabled = await post('/api/auth/two-factor/enable', cookie, { password: TEST_MEMBER_PASSWORD });
    expect(enabled.status).toBe(200);
    const { totpURI, backupCodes } = (await enabled.json()) as { totpURI: string; backupCodes: string[] };
    const secret = new URL(totpURI).searchParams.get('secret') ?? '';
    const activated = await post('/api/auth/two-factor/verify-totp', cookieFrom(enabled) || cookie, {
      code: authenticatorCode(secret),
    });
    expect(activated.status).toBe(200);

    // A sign-in code alone gives no session: the authenticator is asked for.
    const mail = t.server.config.mail;
    if (!(mail instanceof LogMailAdapter)) throw new Error('Tests expect the log mailer.');
    const signInByCode = async (held = '') => {
      await t.server.auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } });
      const otp = mail.sent.findLast((m) => m.to === email)?.text.match(/code (\d{6})/)?.[1] ?? '';
      const byCode = await post('/api/auth/sign-in/email-otp', held, { email, otp });
      expect(byCode.status).toBe(200);
      expect(await byCode.json()).toMatchObject({ twoFactorRedirect: true });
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
});
