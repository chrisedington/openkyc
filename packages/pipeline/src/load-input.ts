import { and, asc, desc, eq } from 'drizzle-orm';
import { identityImages, type CaseInvestigationInput, type SubmittedDocumentInput } from '@openkyc/agents';
import {
  livenessStateAt,
  placeOf,
  ScreeningMatchRecordSchema,
  type BusinessProfile,
  type LivenessState,
  type PersonProfile,
  plural,
} from '@openkyc/core';
import {
  cases,
  currentSelfieAttempts,
  deviceIpReports,
  evidence,
  getOrCreateTenantDek,
  livenessSessions,
  questionnaireResponses,
  screeningMatches,
  subjects,
  type DbRuntime,
  type TenantTx,
} from '@openkyc/db';
import type { AddressProofFile } from './address-proof.ts';
import type { FaceInputs } from './face-verification.ts';
import { isUploadSlot, parseReading, type UploadSlot } from './read-document.ts';

export interface LoadedCase {
  input: CaseInvestigationInput;
  tags: string[];
  /** Present when the applicant took the liveness challenge; compared outside the transaction. */
  faceInputs?: FaceInputs;
  /** A person's proof of address sent as a PDF; read outside the transaction. */
  addressProofFile?: AddressProofFile;
  dek: Buffer;
}

type EvidenceRow = typeof evidence.$inferSelect;

const SLOT_KINDS: Record<UploadSlot, SubmittedDocumentInput['kind']> = {
  id_front: 'id_document',
  id_back: 'id_document',
  proof_of_address: 'proof_of_address',
  corporate_document: 'corporate_document',
};

/**
 * The files the agents see: applicant uploads only, recognised by the slot the upload route
 * records (agents write evidence of the same kinds, which must never stand in for an upload).
 * The newest upload for each slot counts, so a retake replaces the photo it retakes; company
 * documents are all kept.
 */
function latestDocuments(
  rows: EvidenceRow[],
  open: (sealed: string) => { reading?: unknown },
): SubmittedDocumentInput[] {
  const bySlot = new Map<UploadSlot, SubmittedDocumentInput>();
  const corporate: SubmittedDocumentInput[] = [];
  for (const row of rows) {
    const slot = row.metadata['slot'];
    if (!isUploadSlot(slot) || !row.storageKey) continue;
    const document: SubmittedDocumentInput = {
      id: row.id,
      kind: SLOT_KINDS[slot],
      filename: row.title,
      reading: parseReading(row.encryptedPayload ? open(row.encryptedPayload).reading : undefined),
    };
    if (slot === 'corporate_document') corporate.push(document);
    else bySlot.set(slot, document);
  }
  return [...bySlot.values(), ...corporate];
}

/**
 * Whether every file the applicant sent for the checks to read is still stored: each upload, and
 * each frame kept from the selfie. Retention and an erasure remove them, and a run without them
 * would replace what was read with "nothing was sent".
 */
export async function applicantFilesStored(tx: TenantTx, tenantId: string, caseId: string): Promise<boolean> {
  const [caseRow] = await tx
    .select({ removedAt: cases.dataRemovedAt })
    .from(cases)
    .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId)));
  if (!caseRow || caseRow.removedAt) return false;
  const rows = await tx
    .select({ metadata: evidence.metadata, storageKey: evidence.storageKey })
    .from(evidence)
    .where(and(eq(evidence.caseId, caseId), eq(evidence.tenantId, tenantId)));
  const captured = (metadata: Record<string, unknown>) =>
    isUploadSlot(metadata['slot']) || typeof metadata['livenessSessionId'] === 'string';
  // Retention marks a removed file `purged`, in place of what said which upload it was.
  return rows.every(
    (row) => row.metadata['purged'] !== true && (!captured(row.metadata) || row.storageKey !== null),
  );
}

async function loadFaceInputs(
  tx: TenantTx,
  tenantId: string,
  caseId: string,
  rows: EvidenceRow[],
  documents: SubmittedDocumentInput[],
): Promise<FaceInputs | undefined> {
  const sessions = await tx
    .select()
    .from(livenessSessions)
    .where(currentSelfieAttempts(tenantId, caseId))
    .orderBy(desc(livenessSessions.createdAt));
  const latest = sessions[0];
  if (!latest) return undefined;
  // The passed attempt if there is one; otherwise the newest, which is what the applicant ended on.
  const session = sessions.find((row) => row.state === 'passed') ?? latest;
  const state = livenessStateAt({ state: session.state, expiresAt: session.progress.expiresAt }, Date.now());

  const stored = (id: string | undefined) => {
    const row = rows.find((r) => r.id === id);
    return row?.storageKey ? { evidenceId: row.id, storageKey: row.storageKey } : null;
  };
  // A straight-on frame for the reviewer even when no attempt finished: the newest one kept.
  const center = [session, ...sessions].flatMap((row) => row.keptFrames).find((f) => f.pose === 'center');
  const images = identityImages(documents);
  const detail: Record<LivenessState, string> = {
    passed: 'Looked at the camera and turned to both sides as asked, in one unbroken run.',
    failed: session.progress.failureReason ?? 'The challenge failed.',
    unavailable: session.progress.failureReason ?? 'Face checks could not run on this server.',
    expired: `The applicant did not finish the challenge (${plural(sessions.length, 'attempt', 'attempts')}).`,
    active: 'The applicant did not finish the challenge.',
  };
  return {
    portrait: stored(images.portrait?.id),
    portraitOnMrzImage: images.portraitOnMrzImage,
    selfie: stored(center?.evidenceId),
    liveness: {
      status: state === 'passed' ? 'passed' : state === 'failed' ? 'failed' : 'not_run',
      method: 'builtin_head_turn',
      detail: detail[state],
    },
    frameEvidenceIds: [
      ...new Set([...session.keptFrames.map((f) => f.evidenceId), ...(center ? [center.evidenceId] : [])]),
    ],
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

  const uploads = latestDocuments(caseEvidence, (sealed) =>
    runtime.crypto.decryptJson<{ reading?: unknown }>(dek, tenantId, sealed),
  );
  const priorMatches = await tx
    .select({
      subjectName: screeningMatches.subjectName,
      status: screeningMatches.status,
      listCategory: screeningMatches.listCategory,
      evidenceId: screeningMatches.evidenceId,
    })
    .from(screeningMatches)
    .where(and(eq(screeningMatches.tenantId, tenantId), eq(screeningMatches.caseId, caseId)));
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
    .orderBy(desc(deviceIpReports.capturedAt))
    .limit(1);

  const isPerson = caseRow.subjectType === 'person';
  const poa = uploads.find((d) => d.kind === 'proof_of_address');
  const poaRow = caseEvidence.find((row) => row.id === poa?.id);
  const addressProofFile =
    isPerson && poaRow?.storageKey && poaRow.mimeType === 'application/pdf'
      ? { evidenceId: poaRow.id, storageKey: poaRow.storageKey, submittedAt: poaRow.createdAt }
      : undefined;
  return {
    dek,
    faceInputs,
    addressProofFile,
    tags: caseRow.tags,
    input: {
      caseId,
      tenantId,
      subjectType: isPerson ? 'person' : 'business',
      recordConsent:
        caseRow.applicantConsentedAt !== null &&
        caseRow.workflowSnapshot.steps.some((step) => step.enabled && step.kind === 'identity_records'),
      person: isPerson ? (profile as PersonProfile) : undefined,
      business: isPerson ? undefined : (profile as BusinessProfile),
      documents,
      priorScreeningMatches: ScreeningMatchRecordSchema.pick({
        subjectName: true,
        status: true,
        listCategory: true,
        evidenceId: true,
      })
        .array()
        .parse(priorMatches),
      questionnaire: questionnaire
        ? { template: questionnaire.templateSnapshot, answers: questionnaire.answers }
        : undefined,
      deviceIpInput: device
        ? {
            ipAddress: device.ipAddress,
            userAgent: device.report.userAgent,
            fingerprintHash: device.fingerprintHash ?? undefined,
            duplicateFingerprintCaseIds: device.report.duplicateFingerprintCaseIds,
            timezone: device.report.timezone,
            language: device.report.language,
            placed: device.report.locationStatus ? placeOf(device.report) : undefined,
          }
        : undefined,
      policy: caseRow.policySnapshot,
      workflow: caseRow.workflowSnapshot,
    },
  };
}
