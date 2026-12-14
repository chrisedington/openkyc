import { randomUUID } from 'node:crypto';
import { and, eq, lt } from 'drizzle-orm';
import { safeFetch } from '@openkyc/adapters';
import { runCaseInvestigation, type SubmittedDocumentInput } from '@openkyc/agents';
import {
  sanitizeLogContext,
  signWebhookPayload,
  type BusinessProfile,
  type PersonProfile,
} from '@openkyc/core';
import {
  agentRuns,
  agentTraces,
  appendAuditEvent,
  applyCaseTransition,
  cases,
  checks,
  deviceIpReports,
  evidence,
  getOrCreateTenantDek,
  ownershipNodes,
  questionnaireResponses,
  recommendations,
  screeningMatches,
  subjects,
  webhookDeliveries,
  webhooks,
  withTenant,
  type ClaimedJob,
  type DbRuntime,
} from '@openkyc/db';
import { buildTenantAgentAdapters } from './adapters-factory.ts';

export async function handleJob(runtime: DbRuntime, job: ClaimedJob): Promise<void> {
  switch (job.type) {
    case 'case.investigate':
      if (!job.tenantId || !job.caseId) return;
      await executeCaseInvestigation(runtime, job.tenantId, job.caseId);
      return;
    case 'timer.applicant_timeout':
      if (!job.tenantId || !job.caseId) return;
      await withTenant(runtime.db, job.tenantId, async (tx) => {
        await applyCaseTransition(
          tx,
          job.tenantId!,
          job.caseId!,
          { type: 'applicant_timed_out' },
          { kind: 'scheduler' },
        );
      });
      return;
    case 'timer.investigation_timeout':
      if (!job.tenantId || !job.caseId) return;
      await withTenant(runtime.db, job.tenantId, async (tx) => {
        await applyCaseTransition(
          tx,
          job.tenantId!,
          job.caseId!,
          { type: 'investigation_timed_out' },
          { kind: 'scheduler' },
        );
      });
      return;
    case 'timer.claim_lease':
      if (!job.tenantId || !job.caseId) return;
      await withTenant(runtime.db, job.tenantId, async (tx) => {
        await applyCaseTransition(
          tx,
          job.tenantId!,
          job.caseId!,
          { type: 'claim_expired' },
          { kind: 'scheduler' },
        );
      });
      return;
    case 'timer.review_sla':
    case 'timer.second_approval_sla':
      if (!job.tenantId || !job.caseId) return;
      await withTenant(runtime.db, job.tenantId, async (tx) => {
        await appendAuditEvent(tx, {
          tenantId: job.tenantId!,
          caseId: job.caseId!,
          action: `case.${job.type}_breached`,
          actorKind: 'scheduler',
          reason: `SLA alert triggered for ${job.type}`,
        });
      });
      return;
    case 'webhook.deliver':
      if (!job.tenantId) return;
      await executeWebhookDelivery(runtime, job.tenantId, job.payload);
      return;
    case 'retention.purge':
      if (!job.tenantId) return;
      await executeRetentionPurge(runtime, job.tenantId);
      return;
    default:
      return;
  }
}

export async function executeCaseInvestigation(
  runtime: DbRuntime,
  tenantId: string,
  caseId: string,
): Promise<void> {
  await withTenant(runtime.db, tenantId, async (tx) => {
    const [caseRow] = await tx
      .select()
      .from(cases)
      .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId)))
      .limit(1);
    if (!caseRow || caseRow.state !== 'investigating') return;

    const [subjectRow] = await tx
      .select()
      .from(subjects)
      .where(and(eq(subjects.id, caseRow.subjectId), eq(subjects.tenantId, tenantId)))
      .limit(1);
    if (!subjectRow) return;

    const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
    const decryptedProfile = runtime.crypto.decryptJson<Record<string, unknown>>(
      dek,
      tenantId,
      subjectRow.encryptedProfile,
    );

    const existingEvidence = await tx
      .select()
      .from(evidence)
      .where(and(eq(evidence.caseId, caseId), eq(evidence.tenantId, tenantId)));

    const uploadedDocs: SubmittedDocumentInput[] = existingEvidence
      .filter((e) => ['document', 'selfie', 'proof_of_address', 'corporate_document'].includes(e.kind))
      .map((e) => {
        const meta = e.metadata ?? {};
        return {
          id: e.id,
          kind: e.kind === 'document' ? 'id_document' : (e.kind as SubmittedDocumentInput['kind']),
          filename: e.title,
          mrzLines: Array.isArray(meta['mrzLines']) ? (meta['mrzLines'] as string[]) : undefined,
          extractedText: typeof meta['extractedText'] === 'string' ? meta['extractedText'] : undefined,
          issueDate: typeof meta['issueDate'] === 'string' ? meta['issueDate'] : undefined,
          livenessPassed: typeof meta['livenessPassed'] === 'boolean' ? meta['livenessPassed'] : undefined,
          faceMatchScore: typeof meta['faceMatchScore'] === 'number' ? meta['faceMatchScore'] : undefined,
        };
      });

    const [qRow] = await tx
      .select()
      .from(questionnaireResponses)
      .where(and(eq(questionnaireResponses.caseId, caseId), eq(questionnaireResponses.tenantId, tenantId)))
      .limit(1);

    const [devRow] = await tx
      .select()
      .from(deviceIpReports)
      .where(and(eq(deviceIpReports.caseId, caseId), eq(deviceIpReports.tenantId, tenantId)))
      .limit(1);

    const adapters = await buildTenantAgentAdapters(runtime, tx, tenantId);
    const runId = `run_${randomUUID().slice(0, 12)}`;

    const output = await runCaseInvestigation(
      {
        caseId,
        tenantId,
        subjectType: caseRow.subjectType as 'person' | 'business',
        person: caseRow.subjectType === 'person' ? (decryptedProfile as unknown as PersonProfile) : undefined,
        business:
          caseRow.subjectType === 'business' ? (decryptedProfile as unknown as BusinessProfile) : undefined,
        documents: uploadedDocs,
        questionnaire: qRow ? { template: qRow.templateSnapshot, answers: qRow.answers } : undefined,
        deviceIpInput: devRow
          ? {
              ipAddress: devRow.ipAddress,
              userAgent: devRow.report.userAgent,
              fingerprintHash: devRow.fingerprintHash ?? undefined,
              timezone: devRow.report.timezone,
              language: devRow.report.language,
            }
          : undefined,
        policy: caseRow.policySnapshot,
        workflow: caseRow.workflowSnapshot,
      },
      adapters,
    );

    const citationOffset = existingEvidence.length;
    const evIdMap = new Map<string, string>();
    for (let i = 0; i < output.evidence.length; i++) {
      const ev = output.evidence[i]!;
      const persistedId = ev.id;
      evIdMap.set(ev.id, persistedId);
      await tx.insert(evidence).values({
        id: persistedId,
        tenantId,
        caseId,
        citationNumber: citationOffset + i + 1,
        kind: ev.kind,
        title: ev.title,
        source: ev.source,
        metadata: ev.metadata,
        fetchedAt: new Date(ev.fetchedAt),
      });
    }

    await tx.delete(checks).where(and(eq(checks.caseId, caseId), eq(checks.tenantId, tenantId)));
    if (output.checks.length > 0) {
      await tx.insert(checks).values(
        output.checks.map((c) => ({
          id: c.id,
          tenantId,
          caseId,
          kind: c.kind,
          label: c.label,
          status: c.status,
          detail: c.detail,
          evidenceIds: c.evidenceIds,
          riskPoints: c.riskPoints,
          warnings: c.warnings,
          data: c.data,
        })),
      );
    }

    if (output.ownershipNodes.length > 0) {
      await tx
        .delete(ownershipNodes)
        .where(and(eq(ownershipNodes.caseId, caseId), eq(ownershipNodes.tenantId, tenantId)));
      await tx.insert(ownershipNodes).values(
        output.ownershipNodes.map((n) => ({
          id: n.id,
          tenantId,
          caseId,
          parentId: n.parentId,
          name: n.name,
          kind: n.kind,
          jurisdiction: n.jurisdiction ?? null,
          registrationNumber: n.registrationNumber ?? null,
          ownershipPercent: n.ownershipPercent ?? null,
          controlRoles: n.controlRoles,
          isUbo: n.isUbo,
          screened: n.screened,
          sourceEvidenceId: n.sourceEvidenceId ?? null,
        })),
      );
    }

    if (output.screeningMatches.length > 0) {
      await tx.insert(screeningMatches).values(
        output.screeningMatches.map((m) => ({
          id: m.id,
          tenantId,
          caseId,
          subjectName: m.subjectName,
          subjectBirthYear: m.subjectBirthYear ?? null,
          subjectNationality: m.subjectNationality ?? null,
          subjectRole: m.subjectRole ?? null,
          listName: m.listName,
          listCategory: m.listCategory,
          matchedName: m.matchedName,
          matchedBirthYear: m.matchedBirthYear ?? null,
          matchedNationality: m.matchedNationality ?? null,
          matchScore: m.matchScore,
          riskScore: m.riskScore,
          jevFalsePositiveProb: m.jevFalsePositiveProb ?? null,
          status: 'pending',
          evidenceId: m.evidenceId,
          sourceUrl: m.sourceUrl ?? null,
          details: m.details,
        })),
      );
    }

    await tx.insert(agentRuns).values({
      id: runId,
      tenantId,
      caseId,
      status: 'completed',
      modelId: output.modelId,
      decisionModelId: output.decisionModelId,
      promptVersion: output.promptVersion,
      toolCallCount: output.trace.filter((t) => t.kind === 'tool' || t.kind === 'decision_model').length,
      durationMs: output.durationMs,
      completedAt: new Date(),
    });

    if (output.trace.length > 0) {
      await tx.insert(agentTraces).values(
        output.trace.map((step) => ({
          id: step.id,
          tenantId,
          caseId,
          runId,
          sequence: step.sequence,
          step,
        })),
      );
    }

    await tx.insert(recommendations).values({
      id: `rec_${randomUUID().slice(0, 12)}`,
      tenantId,
      caseId,
      runId,
      payload: output.recommendation,
      rejectedClaimCount: output.rejectedClaimCount,
    });

    await tx
      .update(cases)
      .set({
        riskLevel: output.riskLevel,
        riskScore: output.riskScore,
        tags: [...new Set([...caseRow.tags, ...output.tags])],
        lastScreenedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId)));

    await applyCaseTransition(
      tx,
      tenantId,
      caseId,
      {
        type: 'investigation_completed',
        allChecksPassed: output.allChecksPassed,
        riskLevel: output.riskLevel,
        possibleMatchCount: output.screeningMatches.length,
        confirmedSanctionsCount: 0,
      },
      { kind: 'worker' },
    );

    console.info(
      JSON.stringify(
        sanitizeLogContext({
          event: 'worker.investigation_completed',
          tenantId,
          caseId,
          runId,
          riskLevel: output.riskLevel,
          matchCount: output.screeningMatches.length,
        }),
      ),
    );
  });
}

async function executeWebhookDelivery(
  runtime: DbRuntime,
  tenantId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const webhookId = String(payload['webhookId'] ?? '');
  const eventName = String(payload['event'] ?? 'case.state_changed');
  const bodyObj = (payload['body'] ?? {}) as Record<string, unknown>;
  if (!webhookId) return;

  let deliveryFailureMessage: string | null = null;

  await withTenant(runtime.db, tenantId, async (tx) => {
    const [wh] = await tx
      .select()
      .from(webhooks)
      .where(and(eq(webhooks.id, webhookId), eq(webhooks.tenantId, tenantId), eq(webhooks.active, true)))
      .limit(1);
    if (!wh) return;

    const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
    const secret = runtime.crypto.decryptString(dek, tenantId, wh.encryptedSecret);
    const rawBody = JSON.stringify(bodyObj);
    const timestampSec = Math.floor(Date.now() / 1000);
    const sigHeader = signWebhookPayload(secret, timestampSec, rawBody);

    let status = 'failed';
    let httpStatus: number | null = null;
    let preview = '';

    try {
      const res = await safeFetch(wh.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-OpenKYC-Event': eventName,
          'X-OpenKYC-Signature': sigHeader,
        },
        body: rawBody,
        timeoutMs: 8_000,
      });
      httpStatus = res.status;
      status = res.ok ? 'delivered' : 'failed';
      preview = res.text.slice(0, 300);
    } catch (err) {
      preview = err instanceof Error ? err.message.slice(0, 300) : 'Delivery error';
    }

    await tx.insert(webhookDeliveries).values({
      id: `whd_${randomUUID().slice(0, 12)}`,
      tenantId,
      webhookId: wh.id,
      event: eventName,
      payload: bodyObj,
      status,
      httpStatus,
      attempts: 1,
      responsePreview: preview,
      deliveredAt: status === 'delivered' ? new Date() : null,
    });

    if (status !== 'delivered') {
      deliveryFailureMessage = `Webhook delivery failed with status ${httpStatus ?? 'network_error'}`;
    }
  });

  if (deliveryFailureMessage) {
    throw new Error(deliveryFailureMessage);
  }
}

async function executeRetentionPurge(runtime: DbRuntime, tenantId: string): Promise<void> {
  await withTenant(runtime.db, tenantId, async (tx) => {
    const expired = await tx
      .select({ id: evidence.id, caseId: evidence.caseId })
      .from(evidence)
      .where(and(eq(evidence.tenantId, tenantId), lt(evidence.expiresAt, new Date())));

    if (expired.length === 0) return;
    await tx
      .update(evidence)
      .set({
        encryptedPayload: null,
        storageKey: null,
        metadata: { purged: true, purgedAt: new Date().toISOString() },
      })
      .where(and(eq(evidence.tenantId, tenantId), lt(evidence.expiresAt, new Date())));

    await appendAuditEvent(tx, {
      tenantId,
      action: 'retention.purge_completed',
      actorKind: 'scheduler',
      reason: `Purged ${expired.length} expired evidence item(s) per tenant retention policy.`,
      metadata: { count: expired.length },
    });
  });
}
