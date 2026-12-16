import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { CaseInvestigationOutput } from '@openkyc/agents';
import { isOpenScreeningStatus } from '@openkyc/core';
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

/** A screening match as one run finds it again: the same name against the same list entry. */
const matchKey = (m: { subjectName: string; listName: string; matchedName: string }) =>
  [m.subjectName, m.listName, m.matchedName].map((part) => part.trim().toLowerCase()).join('\u0000');

/** The case's screening matches once a run is written: those still open, and those confirmed. */
export interface PersistedMatches {
  open: number;
  confirmed: number;
}

/**
 * Writes an investigation's findings for a case, replacing the checks and ownership of earlier runs.
 * What checks found and what evidence says about the person are sealed before they are stored.
 * Screening matches nobody has reviewed are replaced too; one a person confirmed, dismissed or
 * escalated stays, and is not added again when this run finds it. Each run's evidence names the
 * run, so a page can show the latest run's sources and keep the earlier ones on record.
 */
export async function persistInvestigation(
  tx: TenantTx,
  scope: { tenantId: string; caseId: string; tags: string[] },
  output: CaseInvestigationOutput,
  seal: Seal,
): Promise<PersistedMatches> {
  const { tenantId, caseId } = scope;
  const runId = `run_${randomUUID().slice(0, 12)}`;
  if (output.evidence.length > 0) {
    // Numbered on from the case's highest, read here: an upload or another run may have added some.
    const [last] = await tx
      .select({ n: sql<number>`coalesce(max(${evidence.citationNumber}), 0)` })
      .from(evidence)
      .where(and(eq(evidence.caseId, caseId), eq(evidence.tenantId, tenantId)));
    const after = Number(last?.n ?? 0);
    await tx.insert(evidence).values(
      output.evidence.map((ev, idx) => ({
        id: ev.id,
        tenantId,
        caseId,
        citationNumber: after + idx + 1,
        kind: ev.kind,
        title: ev.title,
        source: ev.source,
        metadata: { runId },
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

  const ofCase = and(eq(screeningMatches.caseId, caseId), eq(screeningMatches.tenantId, tenantId));
  await tx.delete(screeningMatches).where(and(ofCase, eq(screeningMatches.status, 'pending')));
  const reviewed = await tx
    .select({
      status: screeningMatches.status,
      subjectName: screeningMatches.subjectName,
      listName: screeningMatches.listName,
      matchedName: screeningMatches.matchedName,
    })
    .from(screeningMatches)
    .where(ofCase);
  const known = new Set(reviewed.map(matchKey));
  const fresh = output.screeningMatches.filter((m) => !known.has(matchKey(m)));
  if (fresh.length > 0) {
    await tx.insert(screeningMatches).values(
      fresh.map((m) => ({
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

  return {
    open: fresh.length + reviewed.filter((m) => isOpenScreeningStatus(m.status)).length,
    confirmed: reviewed.filter((m) => m.status === 'confirmed_match').length,
  };
}
