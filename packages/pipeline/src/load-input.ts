import { and, eq } from 'drizzle-orm';
import type { CaseInvestigationInput, SubmittedDocumentInput } from '@openkyc/agents';
import type { BusinessProfile, PersonProfile } from '@openkyc/core';
import {
  cases,
  deviceIpReports,
  evidence,
  getOrCreateTenantDek,
  questionnaireResponses,
  subjects,
  type DbRuntime,
  type TenantTx,
} from '@openkyc/db';

const DOCUMENT_KINDS: Record<string, SubmittedDocumentInput['kind']> = {
  document: 'id_document',
  selfie: 'selfie',
  proof_of_address: 'proof_of_address',
  corporate_document: 'corporate_document',
};

export interface LoadedCase {
  input: CaseInvestigationInput;
  evidenceCount: number;
  tags: string[];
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
    .where(and(eq(evidence.caseId, caseId), eq(evidence.tenantId, tenantId)));

  const documents: SubmittedDocumentInput[] = caseEvidence.flatMap((e) => {
    const kind = DOCUMENT_KINDS[e.kind];
    if (!kind) return [];
    const meta = e.metadata ?? {};
    return [
      {
        id: e.id,
        kind,
        filename: e.title,
        mrzLines: Array.isArray(meta['mrzLines']) ? (meta['mrzLines'] as string[]) : undefined,
        extractedText: typeof meta['extractedText'] === 'string' ? meta['extractedText'] : undefined,
        issueDate: typeof meta['issueDate'] === 'string' ? meta['issueDate'] : undefined,
        livenessPassed: typeof meta['livenessPassed'] === 'boolean' ? meta['livenessPassed'] : undefined,
        faceMatchScore: typeof meta['faceMatchScore'] === 'number' ? meta['faceMatchScore'] : undefined,
      },
    ];
  });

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
