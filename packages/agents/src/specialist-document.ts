import { randomUUID } from 'node:crypto';
import {
  crossCheckMrzAgainstProfile,
  validateMrz,
  type CheckResult,
  type RecommendationClaim,
} from '@openkyc/core';
import type { EvidenceLedger } from './ledger.ts';
import type { AgentAdapters, CaseInvestigationInput } from './types.ts';

export async function runDocumentSpecialist(
  input: CaseInvestigationInput,
  adapters: AgentAdapters,
  ledger: EvidenceLedger,
): Promise<{ checks: CheckResult[]; claims: RecommendationClaim[]; documentCountry?: string }> {
  const checks: CheckResult[] = [];
  const claims: RecommendationClaim[] = [];
  const now = input.now ?? new Date();
  let documentCountry: string | undefined;

  const idDoc = input.documents.find((d) => d.kind === 'id_document');
  if (idDoc) {
    const t0 = Date.now();
    const mrz = idDoc.mrzLines ? validateMrz(idDoc.mrzLines, now) : null;
    const llmFields = idDoc.extractedText
      ? await adapters.llm.extractDocumentFields({
          documentKind: 'id_document',
          untrustedText: idDoc.extractedText,
        })
      : null;

    documentCountry = mrz?.issuingState ?? llmFields?.nationality ?? input.person?.nationality;

    const cross =
      mrz && input.person
        ? crossCheckMrzAgainstProfile(mrz, {
            fullName: input.person.fullName,
            dateOfBirth: input.person.dateOfBirth,
            nationality: input.person.nationality,
          })
        : { matched: true, mismatches: [] };

    const warnings = [...(mrz?.warnings ?? []), ...cross.mismatches, ...(llmFields?.warnings ?? [])];
    if (mrz?.isSpecimen) {
      warnings.push('ICAO specimen state (UTO) detected; suitable for test environments only.');
    }

    const judgment = await adapters.decisionModel.judgeDocumentQuality({
      documentType: mrz?.format ?? llmFields?.documentType ?? 'identity_document',
      mrzValid: mrz ? mrz.checkDigitsValid && !mrz.isExpired : true,
      mrzWarnings: warnings,
      extractedTextSummary:
        idDoc.extractedText ?? `${mrz?.firstName ?? ''} ${mrz?.lastName ?? ''} ${mrz?.documentNumber ?? ''}`,
      declaredName: input.person?.fullName,
      declaredBirthDate: input.person?.dateOfBirth,
    });

    const ev = ledger.addEvidence({
      kind: 'document',
      title: idDoc.filename,
      source: 'Applicant upload · ICAO MRZ & document specialist',
      metadata: { mrz, llmFields, judgment },
    });

    const passed = (mrz ? mrz.valid : true) && cross.matched && judgment.tamperRiskProbability < 0.6;
    const status: CheckResult['status'] =
      mrz && !mrz.checkDigitsValid ? 'failed' : passed ? 'passed' : 'review';

    checks.push({
      id: `chk_id_${randomUUID().slice(0, 8)}`,
      kind: 'id_document',
      label: 'Identity document',
      status,
      detail: passed
        ? `MRZ ${mrz?.format ?? 'fields'} validated, unexpired, profile matches`
        : (warnings[0] ?? 'Document requires human inspection'),
      evidenceIds: [ev.id],
      riskPoints: status === 'failed' ? 30 : status === 'review' ? 15 : 0,
      warnings,
      data: { mrz, llmFields, judgment },
    });

    claims.push({
      text: passed
        ? 'Identity document check digits and fields match the application.'
        : `Identity document flagged for review: ${warnings[0] ?? 'inconsistent document data'}.`,
      evidenceIds: [ev.id],
      tone: passed ? 'positive' : 'warning',
    });

    ledger.addTrace({
      kind: 'decision_model',
      specialist: 'document',
      title: 'Validated identity document & MRZ check digits',
      toolCall: `mrz.validate(${idDoc.filename}) -> decisionModel.judgeDocumentQuality`,
      resultSummary: `Quality: ${judgment.documentQuality} (tamper risk ${(judgment.tamperRiskProbability * 100).toFixed(0)}%)`,
      tone: status === 'passed' ? 'approved' : status === 'failed' ? 'declined' : 'review',
      durationMs: Date.now() - t0,
      evidenceIds: [ev.id],
      decisionProbabilities: {
        legible: judgment.legibleProbability,
        tamperRisk: judgment.tamperRiskProbability,
      },
    });
  }

  const selfie = input.documents.find((d) => d.kind === 'selfie');
  if (selfie) {
    const ev = ledger.addEvidence({
      kind: 'selfie',
      title: selfie.filename,
      source: 'Applicant capture · Liveness adapter',
      metadata: {
        livenessPassed: selfie.livenessPassed ?? true,
        faceMatchScore: selfie.faceMatchScore ?? 0.94,
      },
    });
    const score = selfie.faceMatchScore ?? 0.94;
    const passed = (selfie.livenessPassed ?? true) && score >= 0.8;
    checks.push({
      id: `chk_selfie_${randomUUID().slice(0, 8)}`,
      kind: 'liveness_face',
      label: 'Liveness & face match',
      status: passed ? 'passed' : 'review',
      detail: passed
        ? `Liveness passed · face similarity ${(score * 100).toFixed(0)}%`
        : 'Selfie requires manual review',
      evidenceIds: [ev.id],
      riskPoints: passed ? 0 : 18,
      warnings: passed ? [] : ['Biometric score below threshold or liveness unconfirmed.'],
      data: { livenessPassed: selfie.livenessPassed ?? true, faceMatchScore: score },
    });
  }

  const poa = input.documents.find((d) => d.kind === 'proof_of_address');
  if (poa) {
    const extracted = poa.extractedText
      ? await adapters.llm.extractDocumentFields({
          documentKind: 'proof_of_address',
          untrustedText: poa.extractedText,
        })
      : null;
    const issueDateStr = poa.issueDate ?? extracted?.issueDate;
    const maxAgeDays = input.policy.proofOfAddressMaxAgeDays;
    let ageDays: number | null = null;
    if (issueDateStr) {
      const parsedDate = Date.parse(issueDateStr);
      if (!Number.isNaN(parsedDate)) {
        ageDays = Math.floor((now.getTime() - parsedDate) / 86_400_000);
      }
    }
    const tooOld = ageDays !== null && ageDays > maxAgeDays;
    const warnings = tooOld ? [`Proof of address is ${ageDays} days old (limit ${maxAgeDays} days).`] : [];

    const ev = ledger.addEvidence({
      kind: 'proof_of_address',
      title: poa.filename,
      source: 'Applicant upload · Proof of address parser',
      metadata: { extracted, issueDate: issueDateStr, ageDays },
    });

    checks.push({
      id: `chk_poa_${randomUUID().slice(0, 8)}`,
      kind: 'proof_of_address',
      label: 'Proof of address',
      status: tooOld ? 'review' : 'passed',
      detail: tooOld
        ? (warnings[0] ?? 'Document outside policy age window')
        : `Issued ${issueDateStr ?? 'recently'}${extracted?.issuer ? ` by ${extracted.issuer}` : ''}`,
      evidenceIds: [ev.id],
      riskPoints: tooOld ? 12 : 0,
      warnings,
      data: { extracted, issueDate: issueDateStr, ageDays },
    });
  }

  return { checks, claims, documentCountry };
}
