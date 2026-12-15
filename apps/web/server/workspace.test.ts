import { and, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_SCOPES, CONSENT_NOTICE_VERSION } from '@openkyc/core';
import { auditEvents, organizations } from '@openkyc/db';
import { TEST_MEMBER_PASSWORD, createTestServer, withAuth, type TestServer } from './test-harness.ts';

// How a workspace presents itself to applicants: its name, logo, colour and privacy policy. Admins
// change it after step-up, each change is audited, and the applicant page and notice follow.

let t: TestServer;

beforeAll(async () => {
  t = await createTestServer();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

type Member = { cookie: string };
const call = (who: Member, method: string, path: string, body?: unknown) =>
  t.request(path, withAuth({ cookie: who.cookie }, { method, body }));
const confirm = (who: Member) =>
  call(who, 'POST', '/api/security/confirm', { method: 'password', password: TEST_MEMBER_PASSWORD });

/** Uploads a logo as the console does: multipart, the browser setting the boundary. */
const upload = (who: Member, bytes: Buffer, type: string) => {
  const form = new FormData();
  form.append('logo', new File([new Uint8Array(bytes)], 'logo', { type }));
  return t.request('/api/v1/workspace/logo', { method: 'PUT', headers: { Cookie: who.cookie }, body: form });
};

const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

/** Opens a case for an invented person through the API and returns its applicant token. */
async function openCase(tenantId: string): Promise<string> {
  const key = await t.createApiKey(tenantId, [...API_SCOPES]);
  const res = await t.request(
    '/api/v1/cases',
    withAuth(
      { apiKey: key },
      { method: 'POST', body: { subjectType: 'person', person: { fullName: 'Anna Maria Eriksson' } } },
    ),
  );
  return ((await res.json()) as { applicantToken: string }).applicantToken;
}

interface ApplicantFlow {
  brand: Record<string, unknown>;
  consent: {
    given: boolean;
    noticeSha256: string;
    notice: { version: number; privacyPolicy: string | null };
  };
}
const applicantFlow = async (token: string) =>
  (await (await t.request(`/api/applicant/${token}`)).json()) as ApplicantFlow;
const agree = (token: string, noticeSha256: string) =>
  t.request(`/api/applicant/${token}/consent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ noticeSha256 }),
  });

const actionsIn = async (tenantId: string) =>
  (
    await t.testDb.runtime.db
      .select({ action: auditEvents.action, metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(eq(auditEvents.tenantId, tenantId))
  ).filter((e) => e.action.startsWith('workspace.'));

describe('workspace branding', () => {
  it('lets an admin who confirmed it is them change the name, colour and privacy policy, audited', async () => {
    const { tenantId } = await t.createTenant('Acme Pay');
    const admin = await t.signInMember(tenantId, 'admin');
    const reviewer = await t.signInMember(tenantId, 'reviewer');
    const change = {
      name: 'Acme Pay Ltd',
      brandColor: '1d4ed8',
      privacyPolicyUrl: 'https://acme-pay.example.com/privacy',
    };

    // Everyone can read it; only admins change it, and only after step-up.
    expect((await call(reviewer, 'GET', '/api/v1/workspace')).status).toBe(200);
    expect((await call(reviewer, 'PATCH', '/api/v1/workspace', change)).status).toBe(403);
    const unconfirmed = await call(admin, 'PATCH', '/api/v1/workspace', change);
    expect(unconfirmed.status).toBe(403);
    await confirm(admin);

    const saved = await call(admin, 'PATCH', '/api/v1/workspace', change);
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { workspace: unknown }).workspace).toEqual({
      name: 'Acme Pay Ltd',
      logo: null,
      brandColor: '#1D4ED8',
      privacyPolicyUrl: 'https://acme-pay.example.com/privacy',
    });
    // The same values again change nothing and write nothing.
    await call(admin, 'PATCH', '/api/v1/workspace', change);
    const audited = await actionsIn(tenantId);
    expect(audited).toHaveLength(1);
    expect(audited[0]?.metadata).toMatchObject({
      changed: { brandColor: { to: '#1D4ED8' }, privacyPolicyUrl: { from: null } },
    });

    // An empty address takes the link away.
    const cleared = await call(admin, 'PATCH', '/api/v1/workspace', { privacyPolicyUrl: '' });
    expect(
      ((await cleared.json()) as { workspace: { privacyPolicyUrl: unknown } }).workspace.privacyPolicyUrl,
    ).toBeNull();
  });

  it('refuses a colour too light to see, a colour that is not one, and a privacy policy not on https', async () => {
    const { tenantId } = await t.createTenant('Pale Ltd');
    const admin = await t.signInMember(tenantId, 'owner');
    await confirm(admin);
    const light = await call(admin, 'PATCH', '/api/v1/workspace', { brandColor: '#FDE68A' });
    expect(light.status).toBe(400);
    expect(await errorOf(light)).toBe('brand_color_low_contrast');
    expect(await errorOf(await call(admin, 'PATCH', '/api/v1/workspace', { brandColor: 'teal' }))).toBe(
      'invalid_color',
    );
    for (const privacyPolicyUrl of [
      'http://pale.example.com/privacy',
      'javascript:alert(1)',
      'https://localhost/x',
    ]) {
      const res = await call(admin, 'PATCH', '/api/v1/workspace', { privacyPolicyUrl });
      expect(res.status, privacyPolicyUrl).toBe(400);
    }
    expect(await actionsIn(tenantId)).toEqual([]);
  });

  it('redraws an uploaded logo as a small PNG that keeps its transparency, and refuses anything else', async () => {
    const { tenantId } = await t.createTenant('Logo Ltd');
    const admin = await t.signInMember(tenantId, 'admin');
    await confirm(admin);
    const big = await sharp({
      create: { width: 800, height: 400, channels: 4, background: { r: 29, g: 78, b: 216, alpha: 0.5 } },
    })
      .png()
      .toBuffer();
    const res = await upload(admin, big, 'image/png');
    expect(res.status).toBe(200);
    const { logo } = ((await res.json()) as { workspace: { logo: string } }).workspace;
    expect(logo).toMatch(/^data:image\/png;base64,/);
    const kept = await sharp(Buffer.from(logo.split(',')[1] ?? '', 'base64')).metadata();
    expect(kept).toMatchObject({ format: 'png', width: 256, height: 128, hasAlpha: true });

    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    expect(await errorOf(await upload(admin, svg, 'image/svg+xml'))).toBe('logo_unreadable');
    expect(await errorOf(await upload(admin, Buffer.from('not an image'), 'image/png'))).toBe(
      'logo_unreadable',
    );

    expect((await call(admin, 'DELETE', '/api/v1/workspace/logo')).status).toBe(200);
    expect((await actionsIn(tenantId)).map((e) => e.action)).toEqual([
      'workspace.logo_changed',
      'workspace.logo_removed',
    ]);
  });

  it('shows applicants the brand and links the privacy policy from the notice', async () => {
    const { tenantId } = await t.createTenant('Shown Ltd');
    const admin = await t.signInMember(tenantId, 'owner');
    await confirm(admin);
    await call(admin, 'PATCH', '/api/v1/workspace', {
      brandColor: '#7C3AED',
      privacyPolicyUrl: 'https://shown.example.com/privacy',
    });
    const flow = await applicantFlow(await openCase(tenantId));
    expect(flow.brand).toEqual({ name: 'Shown Ltd', brandColor: '#7C3AED', logo: null });
    expect(flow.consent.notice).toMatchObject({
      version: CONSENT_NOTICE_VERSION,
      privacyPolicy: 'https://shown.example.com/privacy',
    });
  });

  it('shows the new notice to someone reading the old one, and does not ask again of someone who agreed', async () => {
    const { tenantId } = await t.createTenant('Moving Ltd');
    const admin = await t.signInMember(tenantId, 'owner');
    await confirm(admin);
    const token = await openCase(tenantId);
    const opened = await applicantFlow(token);

    // The admin links a privacy policy while the applicant is reading the notice without one.
    await call(admin, 'PATCH', '/api/v1/workspace', {
      privacyPolicyUrl: 'https://moving.example.com/privacy',
    });
    const stale = await agree(token, opened.consent.noticeSha256);
    expect(stale.status).toBe(409);
    expect(await errorOf(stale)).toBe('notice_changed');
    const reread = await applicantFlow(token);
    expect(reread.consent.notice.privacyPolicy).toBe('https://moving.example.com/privacy');
    expect((await agree(token, reread.consent.noticeSha256)).status).toBe(200);

    // A later change does not undo the agreement or ask for a new one: the chain keeps what they read.
    await call(admin, 'PATCH', '/api/v1/workspace', {
      privacyPolicyUrl: 'https://moving.example.com/privacy-v2',
    });
    expect((await applicantFlow(token)).consent.given).toBe(true);
    const [consented] = await t.testDb.runtime.db
      .select({ metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenantId), eq(auditEvents.action, 'applicant.consented')));
    expect(consented?.metadata).toMatchObject({
      notice: { privacyPolicy: 'https://moving.example.com/privacy' },
    });
  });

  it('changes only the signed-in workspace, and keeps the logo out of every page load', async () => {
    const a = await t.createTenant('Alpha Ltd');
    const b = await t.createTenant('Beta Ltd');
    const adminB = await t.signInMember(b.tenantId, 'admin');
    await confirm(adminB);
    await call(adminB, 'PATCH', '/api/v1/workspace', { name: 'Beta Renamed' });
    await upload(
      adminB,
      await sharp({ create: { width: 64, height: 64, channels: 3, background: '#123456' } })
        .png()
        .toBuffer(),
      'image/png',
    );
    const [alpha] = await t.testDb.runtime.db
      .select({ name: organizations.name, logo: organizations.logo })
      .from(organizations)
      .where(eq(organizations.id, a.tenantId));
    expect(alpha).toEqual({ name: 'Alpha Ltd', logo: null });

    const me = (await (await call(adminB, 'GET', '/api/security/me')).json()) as {
      tenant: Record<string, unknown>;
    };
    expect(me.tenant).toMatchObject({ name: 'Beta Renamed' });
    expect(me.tenant).not.toHaveProperty('logo');
  });
});
