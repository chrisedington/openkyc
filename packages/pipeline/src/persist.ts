import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { CaseInvestigationOutput } from '@openkyc/agents';
import {
  agentRuns,
  agentTraces,
  cases,
  checks,
  evidence,
  ownershipNodes,
  recommendations,
  screeningMatches,
  type TenantTx,
} from '@openkyc/db';

/** Seals a value with the tenant's key, for anything that may hold personal data. */
export type Seal = (value: unknown) => string;

const sealIfAny = (seal: Seal, value: Record<string, unknown>) =>
  Object.keys(value).length > 0 ? seal(value) : null;

/**
 * Writes an investigation's findings for a case, replacing the checks and ownership of earlier runs.
 * What checks found and what evidence says about the person are sealed before they are stored.
 */
export async function persistInvestigation(
  tx: TenantTx,
  scope: { tenantId: string; caseId: string; evidenceCount: number; tags: string[] },
  output: CaseInvestigationOutput,
  seal: Seal,
): Promise<void> {
  const { tenantId, caseId } = scope;
  if (output.evidence.length > 0) {
    await tx.insert(evidence).values(
      output.evidence.map((ev, idx) => ({
        id: ev.id,
        tenantId,
        caseId,
        citationNumber: scope.evidenceCount + idx + 1,
        kind: ev.kind,
        title: ev.title,
        source: ev.source,
        encryptedPayload: sealIfAny(seal, ev.metadata),
        fetchedAt: new Date(ev.fetchedAt),
      })),
    );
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
        reasonCodes: c.reasonCodes,
        encryptedData: sealIfAny(seal, c.data),
      })),
    );
  }

  await tx
    .delete(ownershipNodes)
    .where(and(eq(ownershipNodes.caseId, caseId), eq(ownershipNodes.tenantId, tenantId)));
  if (output.ownershipNodes.length > 0) {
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

  const runId = `run_${randomUUID().slice(0, 12)}`;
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
    await tx
      .insert(agentTraces)
      .values(
        output.trace.map((step) => ({ id: step.id, tenantId, caseId, runId, sequence: step.sequence, step })),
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
      tags: [...new Set([...scope.tags, ...output.tags])],
      // Replaced, not merged: a rule that no longer applies after the applicant's answers change stops applying.
      secondApprovalReasons: output.secondApprovalReasons,
      lastScreenedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId)));
}
