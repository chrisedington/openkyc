import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { CaseInvestigationOutput } from '@openkyc/agents';
import { hasUnscreenedNames, isOpenScreeningStatus } from '@openkyc/core';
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

interface Hit {
  subjectName: string;
  subjectBirthYear?: number | null;
  subjectNationality?: string | null;
  listName: string;
  listCategory: string;
  matchedName: string;
  matchedBirthYear?: number | null;
  matchedNationality?: string | null;
  details?: Record<string, unknown>;
}

/**
 * A screening hit as a reviewer judged it: who was screened, against which entry, and all the entry
 * said. A hit whose entry has changed since, such as a new birth year or a move from a PEP list to
 * sanctions, is a new hit for a person to review, whatever was decided about the old one.
 */
const hitKey = (m: Hit) => {
  const programs = Array.isArray(m.details?.['programs'])
    ? m.details['programs'].map(String).toSorted().join(',')
    : '';
  return [
    m.subjectName,
    m.subjectBirthYear,
    m.subjectNationality,
    m.listName,
    m.listCategory,
    m.matchedName,
    m.matchedBirthYear,
    m.matchedNationality,
    programs,
  ]
    .map((part) =>
      String(part ?? '')
        .trim()
        .toLowerCase(),
    )
    .concat(String(m.details?.['sourceEntryId'] ?? ''))
    .join('\u0000');
};

/** The case's screening matches once a run is written: those still open, and those confirmed. */
export interface PersistedMatches {
  open: number;
  confirmed: number;
}

/**
 * Writes an investigation's findings for a case, replacing the checks and ownership of earlier runs.
 * What checks found and what evidence says about the person are sealed before they are stored.
 * Screening matches nobody has reviewed are replaced too, for each name this run screened;
 * one a person confirmed, dismissed or escalated stays, and is not added again when this run finds
 * the same hit unchanged. Each run's evidence names the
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
  // Matches nobody reviewed are replaced for the names this run screened, and only those. A name
  // it could not screen, or did not find this time (a director the registry did not return), keeps
  // what the last run found for it.
  if (output.screenedNames.length > 0) {
    await tx
      .delete(screeningMatches)
      .where(
        and(
          ofCase,
          eq(screeningMatches.status, 'pending'),
          inArray(screeningMatches.subjectName, output.screenedNames),
        ),
      );
  }
  const kept = await tx
    .select({
      status: screeningMatches.status,
      subjectName: screeningMatches.subjectName,
      subjectBirthYear: screeningMatches.subjectBirthYear,
      subjectNationality: screeningMatches.subjectNationality,
      listName: screeningMatches.listName,
      listCategory: screeningMatches.listCategory,
      matchedName: screeningMatches.matchedName,
      matchedBirthYear: screeningMatches.matchedBirthYear,
      matchedNationality: screeningMatches.matchedNationality,
      details: screeningMatches.details,
    })
    .from(screeningMatches)
    .where(ofCase);
  const known = new Set(kept.map(hitKey));
  const fresh = output.screeningMatches.filter((m) => !known.has(hitKey(m)));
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

  // A full lookup still counts when the decision model could not judge a match.
  const screening = output.checks.find((c) => c.kind === 'sanctions_pep');
  const screenedAll =
    screening && output.screenedNames.length > 0 && !hasUnscreenedNames(screening.reasonCodes);
  await tx
    .update(cases)
    .set({
      riskLevel: output.riskLevel,
      riskScore: output.riskScore,
      tags: [...new Set([...scope.tags, ...output.tags])],
      // Replaced, not merged: a rule that no longer applies after the applicant's answers change stops applying.
      secondApprovalReasons: output.secondApprovalReasons,
      lastScreenedAt: screenedAll ? new Date() : undefined,
      updatedAt: new Date(),
    })
    .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId)));

  return {
    open: fresh.length + kept.filter((m) => isOpenScreeningStatus(m.status)).length,
    confirmed: kept.filter((m) => m.status === 'confirmed_match').length,
  };
}
