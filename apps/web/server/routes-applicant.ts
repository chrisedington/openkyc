import { randomUUID } from 'node:crypto';
import { and, eq, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import {
  BuiltinDeviceIpAdapter,
  sharedIpLocator,
  FixtureRegistryAdapter,
  FranceEntreprisesAdapter,
  GleifAdapter,
} from '@openkyc/adapters';
import {
  BusinessProfileSchema,
  DEFAULT_BRAND_COLOR,
  evaluateQuestionnaire,
  PersonProfileSchema,
  STARTER_KYB_QUESTIONNAIRE,
  STARTER_KYC_QUESTIONNAIRE,
} from '@openkyc/core';
import {
  applyCaseTransition,
  cases,
  deviceIpReports,
  getOrCreateTenantDek,
  organizations,
  questionnaireResponses,
  questionnaires,
  subjects,
  withTenant,
  type DbRuntime,
} from '@openkyc/db';
import { runInlineInvestigation } from '@openkyc/pipeline';
import {
  ApplicantWriteClosedError,
  asksForAddress,
  openForApplicant,
  requireApplicantWrite,
  resolveApplicantCase,
} from './applicant-case.ts';
import { noticeOf } from './routes-applicant-consent.ts';
import { applicantProgress, missingSteps } from './applicant-progress.ts';
import type { ServerConfig } from './config.ts';
import { clientIp, createRateLimiter, type AppVariables } from './middleware.ts';
import { refusalResponse } from './action-response.ts';

const isSet = (v: unknown) => v !== undefined && v !== null && v !== '';
const MAX_QUESTIONNAIRE_BYTES = 1024 * 1024;

export function registerApplicantRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  config: ServerConfig,
): void {
  const limiter = createRateLimiter(config)({ name: 'applicant', max: 60, windowMs: 60_000 });

  app.get('/api/applicant/:token', limiter, async (c) => {
    const token = c.req.param('token');
    const found = await resolveApplicantCase(runtime, token);
    if (!found) {
      return c.json({ error: 'not_found', message: 'Verification link is invalid or expired.' }, 404);
    }

    const data = await withTenant(runtime.db, found.tenantId, async (tx) => {
      const [org] = await tx
        .select({
          name: organizations.name,
          brandColor: organizations.brandColor,
          logo: organizations.logo,
          privacyPolicyUrl: organizations.privacyPolicyUrl,
        })
        .from(organizations)
        .where(eq(organizations.id, found.tenantId))
        .limit(1);

      const brand = org
        ? { name: org.name, brandColor: org.brandColor, logo: org.logo }
        : { name: 'OpenKYC', brandColor: DEFAULT_BRAND_COLOR, logo: null };
      if (found.state !== 'awaiting_applicant') {
        return {
          caseId: found.id,
          referenceCode: found.referenceCode,
          state: found.state,
          returnUrl: found.returnUrl,
          retentionDays: found.policySnapshot.retention.documentImagesDays,
          brand,
        };
      }

      const [sub] = await tx
        .select()
        .from(subjects)
        .where(and(eq(subjects.id, found.subjectId), eq(subjects.tenantId, found.tenantId)))
        .limit(1);

      const dek = await getOrCreateTenantDek(tx, runtime.crypto, found.tenantId);
      const profile = sub
        ? runtime.crypto.decryptJson<Record<string, unknown>>(dek, found.tenantId, sub.encryptedProfile)
        : {};

      const qStep = found.workflowSnapshot.steps.find((s) => s.kind === 'questionnaire' && s.enabled);
      const qRow = qStep?.questionnaireId
        ? (
            await tx
              .select()
              .from(questionnaires)
              .where(
                and(
                  eq(questionnaires.id, qStep.questionnaireId),
                  eq(questionnaires.tenantId, found.tenantId),
                ),
              )
              .limit(1)
          )[0]
        : undefined;

      const progress = await applicantProgress(tx, found);

      const [existingQ] = await tx
        .select({ answers: questionnaireResponses.answers, submittedAt: questionnaireResponses.submittedAt })
        .from(questionnaireResponses)
        .where(
          and(
            eq(questionnaireResponses.caseId, found.id),
            eq(questionnaireResponses.tenantId, found.tenantId),
          ),
        )
        .limit(1);

      return {
        caseId: found.id,
        referenceCode: found.referenceCode,
        subjectType: found.subjectType,
        state: found.state,
        returnUrl: found.returnUrl,
        consent: (() => {
          const { notice, sha256 } = noticeOf(found, org, asksForAddress(found, profile));
          return { given: found.applicantConsentedAt !== null, notice, noticeSha256: sha256 };
        })(),
        requestedSteps: found.requestedSteps,
        rfiMessage: found.rfiMessage,
        retentionDays: found.policySnapshot.retention.documentImagesDays,
        brand,
        workflow: {
          name: found.workflowSnapshot.name,
          steps: found.workflowSnapshot.steps.filter((s) => s.enabled && s.interactive),
        },
        questionnaire:
          qRow?.definition ??
          (found.subjectType === 'business' ? STARTER_KYB_QUESTIONNAIRE : STARTER_KYC_QUESTIONNAIRE),
        profile,
        asksAddress: asksForAddress(found, profile),
        progress,
        missingSteps: missingSteps(found, progress),
        questionnaireAnswers: existingQ?.answers ?? {},
      };
    });

    return c.json(data);
  });

  // A computer that handed the flow to a phone asks how it is going until the phone finishes. Its
  // own limit keeps that from using up the phone's on a shared connection, and it returns no
  // personal data, so asking often costs nothing to the person.
  const statusLimiter = createRateLimiter(config)({ name: 'applicant-status', max: 40, windowMs: 60_000 });
  app.get('/api/applicant/:token/status', statusLimiter, async (c) => {
    const found = await resolveApplicantCase(runtime, c.req.param('token'));
    if (!found) {
      return c.json({ error: 'not_found', message: 'Verification link is invalid or expired.' }, 404);
    }
    if (found.state !== 'awaiting_applicant') return c.json({ state: found.state });
    const progress = await withTenant(runtime.db, found.tenantId, (tx) => applicantProgress(tx, found));
    return c.json({ state: found.state, progress, missingSteps: missingSteps(found, progress) });
  });

  app.post('/api/applicant/:token/profile', limiter, async (c) => {
    const token = c.req.param('token');
    const gate = await openForApplicant(runtime, token);
    if (!gate.ok) return c.json(gate.body, gate.status);
    const found = gate.found;

    const schema =
      found.subjectType === 'business' ? BusinessProfileSchema.partial() : PersonProfileSchema.partial();
    const body = schema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      const issue = body.error.issues[0];
      const field = issue?.path[0];
      return c.json(
        {
          error: 'validation_error',
          // A rule of ours says what to write; zod's own messages are for developers.
          message:
            issue?.code === 'custom'
              ? issue.message
              : field
                ? `Check the ${String(field)} field and try again.`
                : 'Check the details and try again.',
          issues: body.error.issues,
        },
        400,
      );
    }

    const ignored = await withTenant(runtime.db, found.tenantId, async (tx) => {
      await requireApplicantWrite(tx, found);
      const [sub] = await tx
        .select()
        .from(subjects)
        .where(and(eq(subjects.id, found.subjectId), eq(subjects.tenantId, found.tenantId)))
        .limit(1);
      if (!sub) return [];

      const dek = await getOrCreateTenantDek(tx, runtime.crypto, found.tenantId);
      const existing = runtime.crypto.decryptJson<Record<string, unknown>>(
        dek,
        found.tenantId,
        sub.encryptedProfile,
      );
      // The applicant fills in what is missing but never changes what the business already gave:
      // those details are what their documents are checked against.
      const locked = Object.keys(body.data).filter((k) => isSet(existing[k]));
      const additions = Object.fromEntries(Object.entries(body.data).filter(([k]) => !isSet(existing[k])));
      const merged = { ...existing, ...additions };
      const displayName = String(merged['fullName'] ?? merged['legalName'] ?? sub.displayName).slice(0, 200);

      await tx
        .update(subjects)
        .set({
          displayName,
          jurisdiction:
            typeof merged['jurisdiction'] === 'string'
              ? merged['jurisdiction']
              : typeof merged['nationality'] === 'string'
                ? merged['nationality']
                : sub.jurisdiction,
          registrationNumber:
            typeof merged['registrationNumber'] === 'string'
              ? merged['registrationNumber']
              : sub.registrationNumber,
          encryptedProfile: runtime.crypto.encryptJson(dek, found.tenantId, merged),
          updatedAt: new Date(),
        })
        .where(and(eq(subjects.id, sub.id), eq(subjects.tenantId, found.tenantId)));
      return locked;
    }).catch((error: unknown) => {
      if (error instanceof ApplicantWriteClosedError) return error;
      throw error;
    });

    if (ignored instanceof ApplicantWriteClosedError)
      return c.json({ error: 'invalid_state', message: ignored.message }, 400);

    return c.json({ ok: true, ignored });
  });

  app.post('/api/applicant/:token/registry-lookup', limiter, async (c) => {
    const gate = await openForApplicant(runtime, c.req.param('token'));
    if (!gate.ok) return c.json(gate.body, gate.status);

    const parsed = z
      .object({
        jurisdiction: z.string().min(2).max(12),
        registrationNumber: z.string().optional(),
        legalName: z.string().optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'validation_error' }, 400);

    const adapters = [new FixtureRegistryAdapter(), new FranceEntreprisesAdapter(), new GleifAdapter()];
    for (const adapter of adapters) {
      if (!adapter.supportsJurisdiction(parsed.data.jurisdiction)) continue;
      try {
        const record = await adapter.lookupCompany(parsed.data);
        if (record) {
          return c.json({
            found: true,
            company: {
              legalName: record.legalName,
              registrationNumber: record.registrationNumber,
              jurisdiction: record.jurisdiction,
              status: record.status,
              registeredAddress: record.registeredAddress,
              incorporationDate: record.incorporationDate,
              officers: record.officers,
              owners: record.owners,
            },
          });
        }
      } catch {
        // continue to next adapter
      }
    }
    return c.json({ found: false, company: null });
  });

  app.post(
    '/api/applicant/:token/questionnaire',
    limiter,
    bodyLimit({ maxSize: MAX_QUESTIONNAIRE_BYTES, onError: (c) => c.json({ error: 'too_large' }, 413) }),
    async (c) => {
      const token = c.req.param('token');
      const gate = await openForApplicant(runtime, token);
      if (!gate.ok) return c.json(gate.body, gate.status);
      const found = gate.found;

      const parsed = z
        .object({ answers: z.record(z.string(), z.unknown()) })
        .safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ error: 'validation_error' }, 400);

      const evaluation = await withTenant(runtime.db, found.tenantId, async (tx) => {
        await requireApplicantWrite(tx, found);
        const qStep = found.workflowSnapshot.steps.find((s) => s.kind === 'questionnaire' && s.enabled);
        const qRow = qStep?.questionnaireId
          ? (
              await tx
                .select()
                .from(questionnaires)
                .where(
                  and(
                    eq(questionnaires.id, qStep.questionnaireId),
                    eq(questionnaires.tenantId, found.tenantId),
                  ),
                )
                .limit(1)
            )[0]
          : undefined;
        const template =
          qRow?.definition ??
          (found.subjectType === 'business' ? STARTER_KYB_QUESTIONNAIRE : STARTER_KYC_QUESTIONNAIRE);

        const answers = parsed.data.answers as Record<
          string,
          string | number | boolean | string[] | null | undefined
        >;
        const result = evaluateQuestionnaire(template, answers);
        const fieldIds = new Set(
          template.sections.flatMap((section) => section.fields.map((field) => field.id)),
        );
        const unknownIds = Object.keys(answers).filter((id) => !fieldIds.has(id));
        if (unknownIds.length > 0) {
          return {
            ok: false as const,
            result: {
              ...result,
              valid: false,
              invalidFieldIds: [...result.invalidFieldIds, 'unknown_answer'],
            },
          };
        }
        if (!result.valid) return { ok: false as const, result };

        await tx
          .delete(questionnaireResponses)
          .where(
            and(
              eq(questionnaireResponses.caseId, found.id),
              eq(questionnaireResponses.tenantId, found.tenantId),
            ),
          );

        await tx.insert(questionnaireResponses).values({
          id: `qr_${randomUUID().slice(0, 12)}`,
          tenantId: found.tenantId,
          caseId: found.id,
          questionnaireId: qRow?.id ?? null,
          templateSnapshot: template,
          answers,
          triggeredRules: result.triggeredRules,
          riskPoints: result.riskPoints,
        });

        return { ok: true as const, result };
      }).catch((error: unknown) => {
        if (error instanceof ApplicantWriteClosedError) return error;
        throw error;
      });

      if (evaluation instanceof ApplicantWriteClosedError)
        return c.json({ error: 'invalid_state', message: evaluation.message }, 400);

      if (!evaluation.ok) {
        return c.json(
          {
            error:
              evaluation.result.invalidFieldIds.length > 0
                ? 'invalid_field_answers'
                : 'missing_required_fields',
            missingFields: evaluation.result.missingRequiredFieldIds,
            invalidFields: evaluation.result.invalidFieldIds,
          },
          400,
        );
      }
      return c.json({ ok: true });
    },
  );

  app.post('/api/applicant/:token/submit', limiter, async (c) => {
    const token = c.req.param('token');
    const gate = await openForApplicant(runtime, token);
    if (!gate.ok) return c.json(gate.body, gate.status);
    const found = gate.found;

    const body = z
      .object({
        fingerprintHash: z.string().max(128).optional(),
        timezone: z.string().max(64).optional(),
        language: z.string().max(32).optional(),
      })
      .safeParse(await c.req.json().catch(() => ({})));

    const missing = await withTenant(runtime.db, found.tenantId, async (tx) =>
      missingSteps(found, await applicantProgress(tx, found)),
    );
    if (missing.length > 0) {
      return c.json(
        { error: 'incomplete', message: 'Some steps are not finished yet.', missingSteps: missing },
        400,
      );
    }

    const ipAddress = clientIp(c, config);
    const userAgent = c.req.header('user-agent') ?? 'Unknown';

    const trans = await withTenant(runtime.db, found.tenantId, async (tx) => {
      await requireApplicantWrite(tx, found);
      const fp = body.success ? body.data.fingerprintHash : undefined;
      const dupFp = fp
        ? (
            await tx
              .select({ caseId: deviceIpReports.caseId })
              .from(deviceIpReports)
              .where(
                and(
                  eq(deviceIpReports.tenantId, found.tenantId),
                  eq(deviceIpReports.fingerprintHash, fp),
                  ne(deviceIpReports.caseId, found.id),
                ),
              )
          ).map((r) => r.caseId)
        : [];

      const report = await new BuiltinDeviceIpAdapter({ locator: sharedIpLocator() }).analyze({
        ipAddress,
        userAgent,
        fingerprintHash: fp,
        timezone: body.success ? body.data.timezone : undefined,
        language: body.success ? body.data.language : undefined,
        duplicateFingerprintCaseIds: dupFp,
      });

      await tx.insert(deviceIpReports).values({
        id: `dev_${randomUUID().slice(0, 12)}`,
        tenantId: found.tenantId,
        caseId: found.id,
        ipAddress: report.ipAddress,
        fingerprintHash: report.fingerprintHash ?? null,
        isVpnOrTor: report.isVpnOrTor,
        isDataCenter: report.isDataCenter,
        riskPoints: report.riskPoints,
        report,
      });

      return applyCaseTransition(
        tx,
        found.tenantId,
        found.id,
        { type: 'applicant_submitted', requiredInputsPresent: true },
        { kind: 'applicant' },
      );
    }).catch((error: unknown) => {
      if (error instanceof ApplicantWriteClosedError) return error;
      throw error;
    });

    if (trans instanceof ApplicantWriteClosedError)
      return c.json({ error: 'invalid_state', message: trans.message }, 400);

    if (!trans.ok) return refusalResponse(c, trans);

    if (config.inlineWorkerEnabled && trans.investigationJobId) {
      await runInlineInvestigation(
        { runtime, pipeline: config.pipeline, storage: config.storage },
        found.tenantId,
        found.id,
        trans.investigationJobId,
      );
    }

    const [reloaded] = await runtime.db
      .select({ state: cases.state })
      .from(cases)
      .where(eq(cases.id, found.id))
      .limit(1);

    return c.json({ ok: true, state: reloaded?.state ?? trans.state });
  });
}
