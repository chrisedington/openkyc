import { createHash, randomUUID } from 'node:crypto';
import { and, eq, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  BuiltinDeviceIpAdapter,
  FixtureRegistryAdapter,
  FranceEntreprisesAdapter,
  GleifAdapter,
} from '@openkyc/adapters';
import {
  evaluateQuestionnaire,
  hashSecret,
  STARTER_KYB_QUESTIONNAIRE,
  STARTER_KYC_QUESTIONNAIRE,
  validateMrz,
} from '@openkyc/core';
import {
  appendAuditEvent,
  applyCaseTransition,
  cases,
  deviceIpReports,
  evidence,
  getOrCreateTenantDek,
  organizations,
  questionnaireResponses,
  questionnaires,
  subjects,
  withTenant,
  type DbRuntime,
} from '@openkyc/db';
import type { ServerConfig } from './config.ts';
import { runInlineCaseInvestigation } from './investigator.ts';
import { rateLimitMiddleware, type AppVariables } from './middleware.ts';

async function resolveApplicantCase(runtime: DbRuntime, rawToken: string) {
  const tokenHash = hashSecret(rawToken);
  const [caseRow] = await runtime.db
    .select()
    .from(cases)
    .where(eq(cases.applicantTokenHash, tokenHash))
    .limit(1);
  return caseRow ?? null;
}

export function registerApplicantRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  config: ServerConfig,
): void {
  const limiter = rateLimitMiddleware({ max: 40, windowMs: 60_000 });

  app.get('/api/applicant/:token', limiter, async (c) => {
    const token = c.req.param('token');
    const found = await resolveApplicantCase(runtime, token);
    if (!found) {
      return c.json({ error: 'not_found', message: 'Verification link is invalid or expired.' }, 404);
    }

    const data = await withTenant(runtime.db, found.tenantId, async (tx) => {
      const [org] = await tx
        .select({ name: organizations.name, brandColor: organizations.brandColor, logo: organizations.logo })
        .from(organizations)
        .where(eq(organizations.id, found.tenantId))
        .limit(1);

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

      const uploaded = await tx
        .select({
          id: evidence.id,
          kind: evidence.kind,
          title: evidence.title,
          fetchedAt: evidence.fetchedAt,
        })
        .from(evidence)
        .where(and(eq(evidence.caseId, found.id), eq(evidence.tenantId, found.tenantId)));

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
        requestedSteps: found.requestedSteps,
        rfiMessage: found.rfiMessage,
        retentionDays: found.policySnapshot.retention.documentImagesDays,
        brand: org ?? { name: 'OpenKYC', brandColor: '#0E7A6D', logo: null },
        workflow: {
          name: found.workflowSnapshot.name,
          steps: found.workflowSnapshot.steps.filter((s) => s.enabled && s.interactive),
        },
        questionnaire:
          qRow?.definition ??
          (found.subjectType === 'business' ? STARTER_KYB_QUESTIONNAIRE : STARTER_KYC_QUESTIONNAIRE),
        profile,
        uploadedDocuments: uploaded,
        questionnaireAnswers: existingQ?.answers ?? {},
      };
    });

    return c.json(data);
  });

  app.post('/api/applicant/:token/profile', limiter, async (c) => {
    const token = c.req.param('token');
    const found = await resolveApplicantCase(runtime, token);
    if (!found || found.state !== 'awaiting_applicant') {
      return c.json(
        { error: 'invalid_state', message: 'This verification is no longer accepting edits.' },
        400,
      );
    }

    const body = z.record(z.string(), z.unknown()).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'validation_error' }, 400);

    await withTenant(runtime.db, found.tenantId, async (tx) => {
      const [sub] = await tx
        .select()
        .from(subjects)
        .where(and(eq(subjects.id, found.subjectId), eq(subjects.tenantId, found.tenantId)))
        .limit(1);
      if (!sub) return;

      const dek = await getOrCreateTenantDek(tx, runtime.crypto, found.tenantId);
      const existing = runtime.crypto.decryptJson<Record<string, unknown>>(
        dek,
        found.tenantId,
        sub.encryptedProfile,
      );
      const merged = { ...existing, ...body.data };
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
    });

    return c.json({ ok: true });
  });

  app.post('/api/applicant/:token/registry-lookup', limiter, async (c) => {
    const token = c.req.param('token');
    const found = await resolveApplicantCase(runtime, token);
    if (!found) return c.json({ error: 'not_found' }, 404);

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

  app.post('/api/applicant/:token/upload', limiter, async (c) => {
    const token = c.req.param('token');
    const found = await resolveApplicantCase(runtime, token);
    if (!found || found.state !== 'awaiting_applicant') {
      return c.json(
        { error: 'invalid_state', message: 'Verification cannot accept uploads in its current state.' },
        400,
      );
    }

    const parsed = z
      .object({
        kind: z.enum(['document', 'selfie', 'proof_of_address', 'corporate_document']),
        filename: z.string().min(1).max(180),
        mimeType: z.string().min(3).max(80).default('application/octet-stream'),
        contentBase64: z.string().max(15_000_000).optional(),
        mrzLines: z.array(z.string()).max(3).optional(),
        extractedText: z.string().max(20_000).optional(),
        issueDate: z.string().max(32).optional(),
        livenessPassed: z.boolean().optional(),
        faceMatchScore: z.number().min(0).max(1).optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'validation_error', issues: parsed.error.issues }, 400);

    const mrzPreview = parsed.data.mrzLines ? validateMrz(parsed.data.mrzLines) : null;

    const saved = await withTenant(runtime.db, found.tenantId, async (tx) => {
      const dek = await getOrCreateTenantDek(tx, runtime.crypto, found.tenantId);
      const existing = await tx
        .select({ id: evidence.id })
        .from(evidence)
        .where(and(eq(evidence.caseId, found.id), eq(evidence.tenantId, found.tenantId)));

      const evId = `ev_${randomUUID().slice(0, 12)}`;
      let storageKey: string | null = null;
      let sha256Hex: string | null = null;

      if (parsed.data.contentBase64) {
        const rawBytes = Buffer.from(parsed.data.contentBase64, 'base64');
        sha256Hex = createHash('sha256').update(rawBytes).digest('hex');
        const sealed = runtime.crypto.encryptBytes(dek, found.tenantId, rawBytes);
        storageKey = `${found.tenantId}/${found.id}/${evId}.enc`;
        await config.storage.putObject(storageKey, sealed, 'application/octet-stream');
      }

      const retentionDays = found.policySnapshot.retention.documentImagesDays;
      const expiresAt = new Date(Date.now() + retentionDays * 86_400_000);

      await tx.insert(evidence).values({
        id: evId,
        tenantId: found.tenantId,
        caseId: found.id,
        citationNumber: existing.length + 1,
        kind: parsed.data.kind,
        title: parsed.data.filename,
        source: 'Uploaded by applicant',
        mimeType: parsed.data.mimeType,
        storageKey,
        sha256: sha256Hex,
        metadata: {
          mrzLines: parsed.data.mrzLines,
          extractedText: parsed.data.extractedText,
          issueDate: parsed.data.issueDate,
          livenessPassed: parsed.data.livenessPassed,
          faceMatchScore: parsed.data.faceMatchScore,
        },
        expiresAt,
      });

      await appendAuditEvent(tx, {
        tenantId: found.tenantId,
        caseId: found.id,
        action: 'applicant.document_uploaded',
        actorKind: 'applicant',
        metadata: { evidenceId: evId, kind: parsed.data.kind },
      });

      return { id: evId, citationNumber: existing.length + 1 };
    });

    return c.json({ ok: true, evidence: saved, mrzPreview }, 201);
  });

  app.post('/api/applicant/:token/questionnaire', limiter, async (c) => {
    const token = c.req.param('token');
    const found = await resolveApplicantCase(runtime, token);
    if (!found || found.state !== 'awaiting_applicant') {
      return c.json({ error: 'invalid_state' }, 400);
    }

    const parsed = z
      .object({ answers: z.record(z.string(), z.unknown()) })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'validation_error' }, 400);

    const evaluation = await withTenant(runtime.db, found.tenantId, async (tx) => {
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
    });

    if (!evaluation.ok) {
      return c.json(
        {
          error: 'missing_required_fields',
          missingFields: evaluation.result.missingRequiredFieldIds,
        },
        400,
      );
    }
    return c.json({ ok: true });
  });

  app.post('/api/applicant/:token/submit', limiter, async (c) => {
    const token = c.req.param('token');
    const found = await resolveApplicantCase(runtime, token);
    if (!found || found.state !== 'awaiting_applicant') {
      return c.json(
        { error: 'invalid_state', message: 'This verification has already been submitted.' },
        400,
      );
    }

    const body = z
      .object({
        fingerprintHash: z.string().max(128).optional(),
        timezone: z.string().max(64).optional(),
        language: z.string().max(32).optional(),
      })
      .safeParse(await c.req.json().catch(() => ({})));

    const ipAddress = c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? '127.0.0.1';
    const userAgent = c.req.header('user-agent') ?? 'Unknown';

    const trans = await withTenant(runtime.db, found.tenantId, async (tx) => {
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

      const report = await new BuiltinDeviceIpAdapter().analyze({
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
    });

    if (!trans.ok) return c.json(trans, 400);

    if (config.inlineWorkerEnabled) {
      await runInlineCaseInvestigation(runtime, found.tenantId, found.id);
    }

    const [reloaded] = await runtime.db
      .select({ state: cases.state })
      .from(cases)
      .where(eq(cases.id, found.id))
      .limit(1);

    return c.json({ ok: true, state: reloaded?.state ?? trans.state });
  });
}
