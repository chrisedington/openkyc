import { and, asc, desc, eq } from 'drizzle-orm';
import type { CaseInvestigationInput, SubmittedDocumentInput } from '@openkyc/agents';
import type { BusinessProfile, PersonProfile } from '@openkyc/core';
import {
  cases,
  deviceIpReports,
  evidence,
  getOrCreateTenantDek,
  livenessSessions,
  questionnaireResponses,
  subjects,
  type DbRuntime,
  type TenantTx,
} from '@openkyc/db';
import type { FaceInputs } from './face-verification.ts';
import { parseReading } from './read-document.ts';

export interface LoadedCase {
  input: CaseInvestigationInput;
  evidenceCount: number;
  tags: string[];
  /** Present when the applicant took the liveness challenge; compared outside the transaction. */
  faceInputs?: FaceInputs;
  dek: Buffer;
}

type EvidenceRow = typeof evidence.$inferSelect;

/**
 * The files the agents see: the newest upload for each slot (ID front, ID back, proof of
 * address), so a retake replaces the photo it retakes. Corporate documents are all kept.
 */
function latestDocuments(rows: EvidenceRow[]): SubmittedDocumentInput[] {
  const bySlot = new Map<string, SubmittedDocumentInput>();
  const corporate: SubmittedDocumentInput[] = [];
  for (const row of rows) {
    const reading = parseReading(row.metadata['reading']);
    if (row.kind === 'document') {
      bySlot.set(`id_${reading?.side ?? 'front'}`, {
        id: row.id,
        kind: 'id_document',
        filename: row.title,
        reading,
      });
    } else if (row.kind === 'proof_of_address') {
      bySlot.set('poa', { id: row.id, kind: 'proof_of_address', filename: row.title, reading });
    } else if (row.kind === 'corporate_document') {
      corporate.push({ id: row.id, kind: 'corporate_document', filename: row.title, reading });
    }
  }
  return [...bySlot.values(), ...corporate];
}

async function loadFaceInputs(
  tx: TenantTx,
  tenantId: string,
  caseId: string,
  rows: EvidenceRow[],
  documents: SubmittedDocumentInput[],
): Promise<FaceInputs | undefined> {
  const [session] = await tx
    .select()
    .from(livenessSessions)
    .where(and(eq(livenessSessions.caseId, caseId), eq(livenessSessions.tenantId, tenantId)))
    .orderBy(desc(livenessSessions.createdAt))
    .limit(1);
  if (!session) return undefined;

  const stored = (id: string | undefined) => {
    const row = rows.find((r) => r.id === id);
    return row?.storageKey ? { evidenceId: row.id, storageKey: row.storageKey } : null;
  };
  const center = session.keptFrames.find((f) => f.pose === 'center');
  const withPortrait = documents
    .filter((d) => d.kind === 'id_document' && d.reading?.portraitFound)
    .toSorted((a, b) => Number(b.reading?.side === 'front') - Number(a.reading?.side === 'front'));
  const detail =
    session.state === 'passed'
      ? 'Looked at the camera and turned to both sides as asked, in one unbroken run.'
      : session.state === 'failed'
        ? (session.progress.failureReason ?? 'The challenge failed.')
        : 'The applicant did not finish the challenge.';
  return {
    portrait: stored(withPortrait[0]?.id),
    selfie: stored(center?.evidenceId),
    liveness: {
      status: session.state === 'passed' ? 'passed' : session.state === 'failed' ? 'failed' : 'not_run',
      method: 'builtin_head_turn',
      detail,
    },
    frameEvidenceIds: session.keptFrames.map((f) => f.evidenceId),
  };
}

/**
 * Reads everything the agents need for a case that is waiting on its investigation, or null when
 * the case has moved on (another worker finished it, or a person withdrew it).
 */
export async function loadInvestigationInput(
  runtime: DbRuntime,
  tx: TenantTx,
  tenantId: string,
  caseId: string,
): Promise<LoadedCase | null> {
  const [caseRow] = await tx
    .select()
    .from(cases)
    .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId)))
    .limit(1);
  if (!caseRow || caseRow.state !== 'investigating') return null;

  const [subjectRow] = await tx
    .select()
    .from(subjects)
    .where(and(eq(subjects.id, caseRow.subjectId), eq(subjects.tenantId, tenantId)))
    .limit(1);
  if (!subjectRow) return null;

  const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
  const profile = runtime.crypto.decryptJson<PersonProfile | BusinessProfile>(
    dek,
    tenantId,
    subjectRow.encryptedProfile,
  );

  const caseEvidence = await tx
    .select()
    .from(evidence)
    .where(and(eq(evidence.caseId, caseId), eq(evidence.tenantId, tenantId)))
    .orderBy(asc(evidence.createdAt), asc(evidence.citationNumber));

  const uploads = latestDocuments(caseEvidence);
  const faceInputs = await loadFaceInputs(tx, tenantId, caseId, caseEvidence, uploads);
  const documents: SubmittedDocumentInput[] = faceInputs?.selfie
    ? [...uploads, { id: faceInputs.selfie.evidenceId, kind: 'selfie', filename: 'Liveness selfie' }]
    : uploads;

  const [questionnaire] = await tx
    .select()
    .from(questionnaireResponses)
    .where(and(eq(questionnaireResponses.caseId, caseId), eq(questionnaireResponses.tenantId, tenantId)))
    .limit(1);

  const [device] = await tx
    .select()
    .from(deviceIpReports)
    .where(and(eq(deviceIpReports.caseId, caseId), eq(deviceIpReports.tenantId, tenantId)))
    .limit(1);

  const isPerson = caseRow.subjectType === 'person';
  return {
    dek,
    faceInputs,
    evidenceCount: caseEvidence.length,
    tags: caseRow.tags,
    input: {
      caseId,
      tenantId,
      subjectType: isPerson ? 'person' : 'business',
      person: isPerson ? (profile as PersonProfile) : undefined,
      business: isPerson ? undefined : (profile as BusinessProfile),
      documents,
      questionnaire: questionnaire
        ? { template: questionnaire.templateSnapshot, answers: questionnaire.answers }
        : undefined,
      deviceIpInput: device
        ? {
            ipAddress: device.ipAddress,
            userAgent: device.report.userAgent,
            fingerprintHash: device.fingerprintHash ?? undefined,
            timezone: device.report.timezone,
            language: device.report.language,
          }
        : undefined,
      policy: caseRow.policySnapshot,
      workflow: caseRow.workflowSnapshot,
    },
  };
}
