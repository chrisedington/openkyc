import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APIError } from 'better-auth/api';
import { LogMailAdapter } from '@openkyc/adapters';
import { invitations, users, verifications } from '@openkyc/db';
import { capCodeLifetime, CLIENT_IP_HEADER } from './auth.ts';
import { codeDelivery, loadServerConfig } from './config.ts';
import { CODES_PER_ADDRESS_PER_CLIENT_PER_HOUR, CODES_PER_ADDRESS_PER_HOUR } from './signup-policy.ts';
import { cookieFrom, createTestServer, TEST_MEMBER_PASSWORD, type TestServer } from './test-harness.ts';

function codesTo(t: TestServer, email: string): number {
  const mail = t.server.config.mail;
  if (!(mail instanceof LogMailAdapter)) throw new Error('Tests expect the log mailer.');
  return mail.sent.filter((m) => m.to === email).length;
}

function codesSentTo(t: TestServer, email: string): string[] {
  const mail = t.server.config.mail;
  if (!(mail instanceof LogMailAdapter)) throw new Error('Tests expect the log mailer.');
  return mail.sent.filter((m) => m.to === email).map((m) => m.text.match(/code (\d{6})/)?.[1] ?? '');
}

async function askForCode(t: TestServer, email: string, client = '203.0.113.10') {
  const answer = await t.server.auth.api.sendVerificationOTP({
    body: { email, type: 'sign-in' },
    headers: new Headers({ [CLIENT_IP_HEADER]: client }),
  });
  // Sent or not, the caller hears the same thing, so the answer does not reveal who has an account.
  expect(answer).toEqual({ success: true });
}

/** The answer to a code request, as status and message, whether it succeeded or was refused. */
/** Asks for a code over HTTP, as a page or a client would. */
function requestCode(t: TestServer, email: string, client: string, headers: Record<string, string>) {
  return t.server.app.request('/api/auth/email-otp/send-verification-otp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', [CLIENT_IP_HEADER]: client, ...headers },
    body: JSON.stringify({ email, type: 'sign-in' }),
  });
}

async function answerTo(t: TestServer, email: string, client = '203.0.113.10'): Promise<string> {
  try {
    const answer = await t.server.auth.api.sendVerificationOTP({
      body: { email, type: 'sign-in' },
      headers: new Headers({ [CLIENT_IP_HEADER]: client }),
    });
    return `200 ${JSON.stringify(answer)}`;
  } catch (error) {
    if (error instanceof APIError) return `${error.statusCode} ${error.message}`;
    throw error;
  }
}

/** The answer to signing in with `otp`, as status and message. */
async function signInAnswer(t: TestServer, email: string, otp: string): Promise<string> {
  try {
    await t.server.auth.api.signInEmailOTP({ body: { email, otp }, headers: new Headers() });
    return '200';
  } catch (error) {
    if (error instanceof APIError) return `${error.statusCode} ${error.message}`;
    throw error;
  }
}

async function signedIn(t: TestServer, cookie: string): Promise<boolean> {
  const res = await t.server.app.request('/api/auth/get-session', { headers: { cookie } });
  return ((await res.json()) as { session?: unknown } | null)?.session !== undefined;
}

const TOO_MANY_BODY = /^Too many codes were asked for this address/;
const TOO_MANY = new RegExp(`^429 ${TOO_MANY_BODY.source.slice(1)}`);

describe('sign-in codes on an invite-only server', () => {
  let t: TestServer;

  beforeAll(async () => {
    t = await createTestServer();
  }, 60_000);

  afterAll(async () => {
    await t?.close();
  });

  it('emails no code to an address with no account and no invitation', async () => {
    await askForCode(t, 'stranger@example.com');
    expect(codesTo(t, 'stranger@example.com')).toBe(0);
  });

  it('answers wrong and late codes alike, whether or not the address may sign in', async () => {
    const { ownerUserId } = await t.createTenant('Okafor Freight');
    const [owner] = await t.testDb.runtime.db.select().from(users).where(eq(users.id, ownerUserId));
    const addresses = [owner?.email ?? '', 'no.one@example.com'];
    const storedCode = async (email: string) => {
      const [row] = await t.testDb.runtime.db
        .select({ value: verifications.value })
        .from(verifications)
        .where(eq(verifications.identifier, `sign-in-otp-${email}`));
      return row?.value.split(':')[0] ?? '';
    };
    const tries: string[][] = [];
    for (const email of addresses) {
      await askForCode(t, email, '198.51.100.30');
      // A code is stored for both, though only the account holder is emailed one.
      const code = await storedCode(email);
      expect(code).toMatch(/^\d{6}$/);
      const wrong = code === '000000' ? '111111' : '000000';
      const answers: string[] = [];
      for (let i = 0; i < 4; i++) answers.push(await signInAnswer(t, email, wrong));
      tries.push(answers);
    }
    expect(codesTo(t, addresses[1] ?? '')).toBe(0);
    expect(tries[0]).toEqual(tries[1]);
    expect(tries[0]?.at(-1)).toMatch(/^403 /);

    // A code that has run out answers alike too.
    for (const email of addresses) {
      await t.testDb.runtime.db
        .delete(verifications)
        .where(eq(verifications.identifier, `sign-in-otp-${email}`));
      await askForCode(t, email, '198.51.100.31');
      await t.testDb.runtime.db
        .update(verifications)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(verifications.identifier, `sign-in-otp-${email}`));
    }
    const late = await Promise.all(
      addresses.map(async (email) => signInAnswer(t, email, await storedCode(email))),
    );
    expect(late[0]).toEqual(late[1]);
    expect(late[0]).toMatch(/^400 /);
  });

  it('emails a code to someone with an account, and to someone invited', async () => {
    const { tenantId, ownerUserId } = await t.createTenant('Okafor Trading');
    const [owner] = await t.testDb.runtime.db.select().from(users).where(eq(users.id, ownerUserId));
    await askForCode(t, owner?.email ?? '');
    expect(codesTo(t, owner?.email ?? '')).toBe(1);

    await t.testDb.runtime.db.insert(invitations).values({
      id: `inv_${randomUUID().slice(0, 10)}`,
      organizationId: tenantId,
      email: 'ines.duarte@example.com',
      role: 'reviewer',
      status: 'pending',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      inviterId: ownerUserId,
    });
    await askForCode(t, 'Ines.Duarte@example.com');
    expect(codesTo(t, 'ines.duarte@example.com')).toBe(1);
  });

  it(`emails one address ${CODES_PER_ADDRESS_PER_CLIENT_PER_HOUR} codes an hour per client, and ${CODES_PER_ADDRESS_PER_HOUR} in all`, async () => {
    const { ownerUserId } = await t.createTenant('Mensah Remit');
    const [owner] = await t.testDb.runtime.db.select().from(users).where(eq(users.id, ownerUserId));
    const email = owner?.email ?? '';

    for (let i = 0; i < CODES_PER_ADDRESS_PER_CLIENT_PER_HOUR; i++)
      await askForCode(t, email, '198.51.100.1');
    // Past the allowance, the person is told to wait rather than to expect a code.
    expect(await answerTo(t, email, '198.51.100.1')).toMatch(TOO_MANY);
    expect(codesTo(t, email)).toBe(CODES_PER_ADDRESS_PER_CLIENT_PER_HOUR);

    // Another client still gets its own allowance, until the address's cap.
    const clients = CODES_PER_ADDRESS_PER_HOUR / CODES_PER_ADDRESS_PER_CLIENT_PER_HOUR;
    for (let client = 2; client <= clients; client++) {
      for (let i = 0; i < CODES_PER_ADDRESS_PER_CLIENT_PER_HOUR; i++) {
        await askForCode(t, email, `198.51.100.${client}`);
      }
    }
    expect(codesTo(t, email)).toBe(CODES_PER_ADDRESS_PER_HOUR);
    expect(await answerTo(t, email, '198.51.100.99')).toMatch(TOO_MANY);
  });

  it('answers a request over the limit with 429 and a code the page can read', async () => {
    const email = 'over.the.limit@example.com';
    const headers = { origin: t.server.config.appUrl };
    for (let i = 0; i < CODES_PER_ADDRESS_PER_CLIENT_PER_HOUR; i++) {
      expect((await requestCode(t, email, '192.0.2.90', headers)).status).toBe(200);
    }
    const over = await requestCode(t, email, '192.0.2.90', headers);
    expect(over.status).toBe(429);
    expect(await over.json()).toMatchObject({
      code: 'TOO_MANY_CODES',
      message: expect.stringMatching(TOO_MANY_BODY),
    });
  });

  it('refuses a request from no trusted page alike, whether or not the address has an account', async () => {
    const { ownerUserId } = await t.createTenant('Halvorsen Trading');
    const [owner] = await t.testDb.runtime.db.select().from(users).where(eq(users.id, ownerUserId));
    const answer = async (email: string, headers: Record<string, string>) => {
      const res = await requestCode(t, email, '192.0.2.91', headers);
      return `${res.status} ${await res.text()}`;
    };
    // Fetch metadata with no origin, and a foreign origin: Better Auth refuses both for an account
    // holder, so a stranger's address must get the same refusal, not the quiet success.
    const refused: Array<Record<string, string>> = [
      { 'sec-fetch-mode': 'cors' },
      { origin: 'https://elsewhere.example' },
    ];
    for (const headers of refused) {
      const holder = await answer(owner?.email ?? '', headers);
      expect(holder).toMatch(/^403 /);
      expect(await answer('nobody.here@example.com', headers)).toBe(holder);
    }
    expect(codesTo(t, owner?.email ?? '')).toBe(0);
  });

  it('tells a stranger to wait exactly as it tells an account holder', async () => {
    const { ownerUserId } = await t.createTenant('Lindqvist Exchange');
    const [owner] = await t.testDb.runtime.db.select().from(users).where(eq(users.id, ownerUserId));
    const answers = async (email: string) => {
      const all: string[] = [];
      for (let i = 0; i <= CODES_PER_ADDRESS_PER_CLIENT_PER_HOUR; i++)
        all.push(await answerTo(t, email, '192.0.2.77'));
      return all;
    };
    const holder = await answers(owner?.email ?? '');
    expect(await answers('no.one.here@example.com')).toEqual(holder);
    expect(holder.at(-1)).toMatch(TOO_MANY);
  });

  it('answers a malformed address the same whoever it names', async () => {
    const { ownerUserId } = await t.createTenant('Okeke Capital');
    const [owner] = await t.testDb.runtime.db.select().from(users).where(eq(users.id, ownerUserId));
    const email = owner?.email ?? '';
    const holder = await answerTo(t, ` ${email} `, '192.0.2.78');
    expect(holder).toMatch(/^400 /);
    expect(await answerTo(t, ' no.one.else@example.com ', '192.0.2.78')).toBe(holder);
    expect(codesTo(t, email)).toBe(0);
  });

  it('resends the code already issued, so someone else asking does not void it', async () => {
    const { ownerUserId } = await t.createTenant('Okafor Freight');
    const [owner] = await t.testDb.runtime.db.select().from(users).where(eq(users.id, ownerUserId));
    const email = owner?.email ?? '';
    await askForCode(t, email, '192.0.2.1');
    await askForCode(t, email, '192.0.2.99');
    const [first, second] = codesSentTo(t, email);
    expect(first).toMatch(/^\d{6}$/);
    expect(second).toBe(first);
  });

  it('replaces a code first issued over 10 minutes ago instead of renewing it', async () => {
    const { ownerUserId } = await t.createTenant('Okafor Logistics');
    const [owner] = await t.testDb.runtime.db.select().from(users).where(eq(users.id, ownerUserId));
    const email = owner?.email ?? '';
    await askForCode(t, email, '192.0.2.10');
    await t.testDb.runtime.db
      .update(verifications)
      .set({ createdAt: new Date(Date.now() - 11 * 60 * 1000) })
      .where(eq(verifications.identifier, `sign-in-otp-${email}`));
    await askForCode(t, email, '192.0.2.11');
    const [first, second] = codesSentTo(t, email);
    expect(second).not.toBe(first);
  });

  it('never lets a renewed code outlive twenty minutes from when it was first issued', async () => {
    const db = t.testDb.runtime.db;
    const now = Date.now();
    const minutes = (n: number) => new Date(now + n * 60 * 1000);
    // As a renewal leaves a code that turned ten minutes old while the request ran, and a fresh one.
    await db.insert(verifications).values([
      {
        id: randomUUID(),
        identifier: 'sign-in-otp-late.renewal@example.com',
        value: '123456:0',
        createdAt: minutes(-15),
        expiresAt: minutes(10),
      },
      {
        id: randomUUID(),
        identifier: 'sign-in-otp-fresh.code@example.com',
        value: '654321:0',
        createdAt: minutes(-1),
        expiresAt: minutes(9),
      },
    ]);
    await capCodeLifetime(db, 'sign-in-otp-late.renewal@example.com');
    await capCodeLifetime(db, 'sign-in-otp-fresh.code@example.com');
    const expiry = async (identifier: string) =>
      (
        await db
          .select({ at: verifications.expiresAt })
          .from(verifications)
          .where(eq(verifications.identifier, identifier))
      )[0]?.at.getTime();
    expect(await expiry('sign-in-otp-late.renewal@example.com')).toBe(minutes(5).getTime());
    expect(await expiry('sign-in-otp-fresh.code@example.com')).toBe(minutes(9).getTime());
  });

  it('refuses a code past twenty minutes from its first issue, even if its renewal went uncapped', async () => {
    const { ownerUserId } = await t.createTenant('Lindqvist Shipping');
    const [owner] = await t.testDb.runtime.db.select().from(users).where(eq(users.id, ownerUserId));
    const email = owner?.email ?? '';
    const now = Date.now();
    // As a renewal leaves a code when the process stops before the cap after it runs.
    await t.testDb.runtime.db.insert(verifications).values({
      id: randomUUID(),
      identifier: `sign-in-otp-${email}`,
      value: '424242:0',
      createdAt: new Date(now - 21 * 60 * 1000),
      expiresAt: new Date(now + 5 * 60 * 1000),
    });
    expect(await signInAnswer(t, email, '424242')).toBe('400 OTP expired');
  });

  it('ends the session a browser held when its holder signs in again, and keeps it if they do not', async () => {
    const { ownerUserId } = await t.createTenant('Achterberg Couriers');
    const [owner] = await t.testDb.runtime.db.select().from(users).where(eq(users.id, ownerUserId));
    const email = owner?.email ?? '';
    const origin = t.server.config.appUrl;
    const signIn = async (cookie: string, wrong = false) => {
      await askForCode(t, email, '198.51.100.40');
      const code = codesSentTo(t, email).at(-1) ?? '';
      const otp = wrong ? (code === '000000' ? '111111' : '000000') : code;
      return t.server.app.request('/api/auth/sign-in/email-otp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin, cookie },
        body: JSON.stringify({ email, otp }),
      });
    };
    const first = await signIn('');
    expect(first.status).toBe(200);
    const held = cookieFrom(first);

    // A sign-in that fails leaves the session the browser held as it was.
    expect((await signIn(held, true)).status).toBe(400);
    expect(await signedIn(t, held)).toBe(true);

    const second = await signIn(held);
    expect(second.status).toBe(200);
    expect(await signedIn(t, cookieFrom(second))).toBe(true);
    expect(await signedIn(t, held)).toBe(false);
  });

  it('leaves no session behind when signing in again stops at the authenticator step', async () => {
    const { tenantId } = await t.createTenant('Lindqvist Freight');
    const { cookie: held, userId } = await t.signInMember(tenantId, 'admin');
    const db = t.testDb.runtime.db;
    const [member] = await db.select().from(users).where(eq(users.id, userId));
    // Better Auth asks for an authenticator code from anyone with this flag set.
    await db.update(users).set({ twoFactorEnabled: true }).where(eq(users.id, userId));
    const again = await t.server.app.request('/api/auth/sign-in/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: t.server.config.appUrl, cookie: held },
      body: JSON.stringify({ email: member?.email, password: TEST_MEMBER_PASSWORD }),
    });
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ twoFactorRedirect: true });
    // Asking for the code clears the browser's session cookie, so the session it held is ended
    // too, rather than left valid with nothing holding it. While the browser held one, the code
    // would be checked against it and the fresh sign-in would never finish.
    expect(again.headers.getSetCookie().find((c) => c.includes('session_token='))).toMatch(/Max-Age=0/i);
    expect(await signedIn(t, held)).toBe(false);
    expect(await signedIn(t, cookieFrom(again))).toBe(false);
  });

  it('leaves the stored code untouched when a request is withheld', async () => {
    const { ownerUserId } = await t.createTenant('Okafor Holdings');
    const [owner] = await t.testDb.runtime.db.select().from(users).where(eq(users.id, ownerUserId));
    const email = owner?.email ?? '';
    for (let i = 0; i < CODES_PER_ADDRESS_PER_CLIENT_PER_HOUR; i++) await askForCode(t, email, '192.0.2.20');
    const stored = () =>
      t.testDb.runtime.db
        .select({ expiresAt: verifications.expiresAt, value: verifications.value })
        .from(verifications)
        .where(eq(verifications.identifier, `sign-in-otp-${email}`));
    const before = await stored();
    expect(await answerTo(t, email, '192.0.2.20')).toMatch(TOO_MANY);
    expect(await stored()).toEqual(before);
  });

  it('refuses every other kind of code alike, whether or not the address has an account', async () => {
    const { ownerUserId } = await t.createTenant('Mensah Remit');
    const [owner] = await t.testDb.runtime.db.select().from(users).where(eq(users.id, ownerUserId));
    const answers = new Set<string>();
    for (const email of [owner?.email ?? '', 'nobody.here@example.com']) {
      for (const type of ['email-verification', 'forget-password', 'change-email']) {
        const res = await t.request('/api/auth/email-otp/send-verification-otp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: 'https://verify.openkyc.dev' },
          body: JSON.stringify({ email, type }),
        });
        answers.add(`${res.status} ${await res.text()}`);
      }
      expect(codesTo(t, email)).toBe(0);
    }
    expect([...answers]).toHaveLength(1);
    expect([...answers][0]).toMatch(/^400 /);
  });

  it('closes the routes that reset a password or change an address by emailed code', async () => {
    for (const path of [
      '/api/auth/email-otp/request-password-reset',
      '/api/auth/forget-password/email-otp',
      '/api/auth/email-otp/reset-password',
      '/api/auth/email-otp/request-email-change',
      '/api/auth/email-otp/change-email',
    ]) {
      const res = await t.request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'stranger@example.com' }),
      });
      expect(res.status).toBe(404);
    }
  });
});

describe('sign-in codes where anyone may sign up', () => {
  let t: TestServer;

  beforeAll(async () => {
    t = await createTestServer({ DEPLOYMENT_MODE: 'cloud' });
  }, 60_000);

  afterAll(async () => {
    await t?.close();
  });

  it('emails a code to a new address, since it may create an account', async () => {
    await askForCode(t, 'ana.silva@example.com');
    expect(codesTo(t, 'ana.silva@example.com')).toBe(1);
  });
});

describe('how a server delivers sign-in codes', () => {
  const production = {
    APP_ENV: 'production',
    APP_URL: 'https://verify.example.com',
    BETTER_AUTH_SECRET: 'a-very-long-unique-random-production-secret-string-0002',
    OPENKYC_MASTER_KEY: Buffer.alloc(32, 9).toString('base64'),
    DATABASE_URL: 'postgres://openkyc:unused@127.0.0.1:5439/unused',
  };

  it('by email with a mail server, in the log only outside production, and not at all otherwise', () => {
    expect(codeDelivery(loadServerConfig({ ...production, SMTP_HOST: 'smtp.example.com' }))).toBe('email');
    expect(codeDelivery(loadServerConfig({ ...production, APP_ENV: 'development' }))).toBe('log');
    expect(codeDelivery(loadServerConfig(production))).toBe('none');
  });

  it('is what the sign-in page is told', async () => {
    const t = await createTestServer();
    try {
      const status = (await (await t.request('/api/setup/status')).json()) as { codeDelivery?: string };
      expect(status.codeDelivery).toBe('log');
    } finally {
      await t.close();
    }
  }, 60_000);
});
