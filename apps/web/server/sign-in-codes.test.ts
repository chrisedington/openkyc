import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LogMailAdapter } from '@openkyc/adapters';
import { invitations, users } from '@openkyc/db';
import { CODES_PER_ADDRESS_PER_HOUR } from './signup-policy.ts';
import { createTestServer, type TestServer } from './test-harness.ts';

function codesTo(t: TestServer, email: string): number {
  const mail = t.server.config.mail;
  if (!(mail instanceof LogMailAdapter)) throw new Error('Tests expect the log mailer.');
  return mail.sent.filter((m) => m.to === email).length;
}

async function askForCode(t: TestServer, email: string) {
  const answer = await t.server.auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } });
  // Sent or not, the caller hears the same thing, so the answer does not reveal who has an account.
  expect(answer).toEqual({ success: true });
}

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

  it(`emails one address at most ${CODES_PER_ADDRESS_PER_HOUR} codes an hour`, async () => {
    const { ownerUserId } = await t.createTenant('Mensah Remit');
    const [owner] = await t.testDb.runtime.db.select().from(users).where(eq(users.id, ownerUserId));
    const email = owner?.email ?? '';
    for (let i = 0; i < CODES_PER_ADDRESS_PER_HOUR + 3; i++) await askForCode(t, email);
    expect(codesTo(t, email)).toBe(CODES_PER_ADDRESS_PER_HOUR);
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
