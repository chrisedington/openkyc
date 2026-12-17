import { and, eq, isNull } from 'drizzle-orm';
import type { Hono } from 'hono';
import { z } from 'zod';
import { consentNotice, consentNoticeSha256, type ConsentNotice } from '@openkyc/core';
import {
  appendAuditEvent,
  cases,
  organizations,
  withTenant,
  type DbRuntime,
  type TenantTx,
} from '@openkyc/db';
import {
  applicantProfile,
  asksForAddress,
  resolveApplicantCase,
  type ApplicantCase,
} from './applicant-case.ts';
import type { ServerConfig } from './config.ts';
import { createRateLimiter, type AppVariables } from './middleware.ts';

/** The notice a case's applicant is shown, and the hash their agreement is recorded with. */
/** The business as the notice names it: its workspace name, and its privacy policy if it gave one. */
export interface NoticeBusiness {
  name: string;
  privacyPolicyUrl: string | null;
}

const UNNAMED: NoticeBusiness = { name: 'OpenKYC', privacyPolicyUrl: null };

export function noticeOf(
  found: ApplicantCase,
  business: NoticeBusiness | undefined,
  asksAddress: boolean,
): { notice: ConsentNotice; sha256: string } {
  const { name, privacyPolicyUrl } = business ?? UNNAMED;
  const notice = consentNotice({
    business: name,
    privacyPolicyUrl,
    subjectType: found.subjectType,
    steps: found.workflowSnapshot.steps.filter((s) => s.enabled).map((s) => s.kind),
    retentionDays: found.policySnapshot.retention.documentImagesDays,
    asksAddress,
  });
  return { notice, sha256: consentNoticeSha256(notice) };
}

async function noticeFor(runtime: DbRuntime, tx: TenantTx, found: ApplicantCase) {
  const [org] = await tx
    .select({ name: organizations.name, privacyPolicyUrl: organizations.privacyPolicyUrl })
    .from(organizations)
    .where(eq(organizations.id, found.tenantId))
    .limit(1);
  return noticeOf(found, org, asksForAddress(found, await applicantProfile(runtime, tx, found)));
}

const ConsentBody = z.object({ noticeSha256: z.string().regex(/^[0-9a-f]{64}$/) });

/**
 * The applicant agrees to the notice before the flow takes anything from them. The page sends back
 * the hash of the notice it showed, so what is recorded is what the person read; a notice that
 * changed in between is refused, and the page shows the new one.
 */
export function registerApplicantConsentRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  config: ServerConfig,
): void {
  const limiter = createRateLimiter(config)({ name: 'applicant-consent', max: 20, windowMs: 60_000 });

  app.post('/api/applicant/:token/consent', limiter, async (c) => {
    const found = await resolveApplicantCase(runtime, c.req.param('token'));
    if (!found) {
      return c.json({ error: 'not_found', message: 'Verification link is invalid or expired.' }, 404);
    }
    if (found.state !== 'awaiting_applicant') {
      return c.json(
        { error: 'invalid_state', message: 'This verification is no longer taking anything from you.' },
        400,
      );
    }
    if (found.applicantConsentedAt) return c.json({ consentedAt: found.applicantConsentedAt.toISOString() });
    const body = ConsentBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      return c.json({ error: 'validation_error', message: 'Send the notice you agreed to.' }, 400);

    const outcome = await withTenant(runtime.db, found.tenantId, async (tx) => {
      const { notice, sha256 } = await noticeFor(runtime, tx, found);
      if (sha256 !== body.data.noticeSha256) return { changed: true } as const;
      const [agreed] = await tx
        .update(cases)
        .set({ applicantConsentedAt: new Date() })
        .where(
          and(eq(cases.id, found.id), eq(cases.tenantId, found.tenantId), isNull(cases.applicantConsentedAt)),
        )
        .returning({ at: cases.applicantConsentedAt });
      // Two taps at once: the second finds it already given and records nothing more.
      if (!agreed?.at) return { at: null } as const;
      await appendAuditEvent(tx, {
        tenantId: found.tenantId,
        caseId: found.id,
        action: 'applicant.consented',
        actorKind: 'applicant',
        // The whole notice, not only its hash: what the person agreed to can be read back from the
        // chain alone, whatever the code or the workspace's name says later. It names no person.
        metadata: { noticeVersion: notice.version, noticeSha256: sha256, notice },
      });
      return { at: agreed.at } as const;
    });

    if ('changed' in outcome) {
      return c.json({ error: 'notice_changed', message: 'The notice has changed. Read it again.' }, 409);
    }
    return c.json({ consentedAt: (outcome.at ?? new Date()).toISOString() });
  });
}
