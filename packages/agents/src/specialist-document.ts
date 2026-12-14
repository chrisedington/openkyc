import { randomUUID } from 'node:crypto';
import {
  crossCheckMrzAgainstProfile,
  parseZaIdNumber,
  validateMrz,
  type CheckResult,
  type RecommendationClaim,
} from '@openkyc/core';
import { identityImages } from './identity-images.ts';
import type { EvidenceLedger } from './ledger.ts';
import { proofOfAddressCheck } from './specialist-address.ts';
import { livenessFaceCheck } from './specialist-face.ts';
import type {
  AgentAdapters,
  CaseInvestigationInput,
  DocumentReading,
  SubmittedDocumentInput,
} from './types.ts';

type Outcome = Pick<CheckResult, 'status' | 'detail' | 'warnings' | 'riskPoints' | 'data'>;

const review = (
  detail: string,
  warnings: string[],
  data: Record<string, unknown>,
  riskPoints = 15,
): Outcome => ({
  status: 'review',
  detail,
  warnings,
  riskPoints,
  data,
});

/** A passport or ID card with an MRZ: passes only on valid check digits, in date, matching the application. */
async function fromMrz(
  input: CaseInvestigationInput,
  adapters: AgentAdapters,
  reading: DocumentReading & { mrzLines: string[] },
  qualityProblems: string[],
  now: Date,
): Promise<Outcome & { country?: string }> {
  const mrz = validateMrz(reading.mrzLines, now);
  const person = input.person;
  const cross = person
    ? crossCheckMrzAgainstProfile(mrz, {
        fullName: person.fullName,
        dateOfBirth: person.dateOfBirth,
        nationality: person.nationality,
      })
    : { matched: false, mismatches: ['There are no application details to compare the document with.'] };
  // The number given may be the document's own number or a national ID number in its optional data.
  const declaredNumber = person?.idNumber?.replace(/[\s-]/g, '').toUpperCase();
  if (
    declaredNumber &&
    mrz.documentNumber &&
    ![mrz.documentNumber, ...mrz.optionalData].includes(declaredNumber)
  ) {
    cross.matched = false;
    cross.mismatches.push(
      'The ID number given matches neither the document number nor any number in its MRZ.',
    );
  }
  const judgment = await adapters.decisionModel.judgeDocumentQuality({
    documentType: mrz.format,
    mrzValid: mrz.checkDigitsValid && !mrz.isExpired,
    mrzWarnings: [...mrz.warnings, ...cross.mismatches],
    extractedTextSummary: `${mrz.firstName ?? ''} ${mrz.lastName ?? ''} ${mrz.documentNumber ?? ''}`.trim(),
    declaredName: person?.fullName,
    declaredBirthDate: person?.dateOfBirth,
  });
  const data = { source: 'mrz', mrz, corrections: reading.mrzCorrections ?? 0, judgment, qualityProblems };
  const country = mrz.issuingState ?? undefined;

  if (!mrz.checkDigitsValid) {
    return {
      ...review(
        'The MRZ check digits do not add up; it may have been misread or altered.',
        mrz.warnings,
        data,
        20,
      ),
      country,
    };
  }
  if (mrz.isExpired) {
    return {
      status: 'failed',
      detail: `The document expired on ${mrz.expirationDate}.`,
      warnings: mrz.warnings,
      riskPoints: 30,
      data,
      country,
    };
  }
  if (mrz.isSpecimen) {
    return {
      ...review(
        'This is an ICAO specimen document, not a real one.',
        ['Specimen document (Utopia).', ...cross.mismatches],
        data,
        30,
      ),
      country,
    };
  }
  if (!cross.matched) return { ...review(cross.mismatches[0]!, cross.mismatches, data), country };
  if (qualityProblems.length > 0) {
    return { ...review(`The photo is hard to read (${qualityProblems.join(', ')}).`, [], data, 8), country };
  }
  if (judgment.tamperRiskProbability >= 0.6) {
    return { ...review('The document shows signs of tampering.', [], data, 25), country };
  }
  return {
    status: 'passed',
    detail: `MRZ (${mrz.format}) check digits valid, in date, and matches the application`,
    warnings: [],
    riskPoints: 0,
    data,
    country,
  };
}

/**
 * A South African ID card, from the barcodes on its back. Always goes to a person: the front and
 * back are separate photos, and nothing yet ties this barcode to the portrait on the front.
 */
function fromZaBarcode(
  input: CaseInvestigationInput,
  readings: DocumentReading[],
  now: Date,
): Outcome | null {
  const barcodes = readings.flatMap((r) => r.barcodes ?? []);
  const code39 = barcodes.find((b) => b.format === 'Code39' && /^\d{13}$/.test(b.text.trim()));
  if (!code39) return null;
  const idNumber = code39.text.trim();
  const za = parseZaIdNumber(idNumber, now);
  const pdf417 = barcodes.find((b) => b.format === 'PDF417')?.text ?? null;
  const person = input.person;
  const findings = [
    ...za.problems,
    ...(person?.dateOfBirth && za.dateOfBirth && person.dateOfBirth !== za.dateOfBirth
      ? [`Declared date of birth (${person.dateOfBirth}) differs from the ID number (${za.dateOfBirth}).`]
      : []),
    ...(person?.idNumber && person.idNumber.replace(/\s/g, '') !== idNumber
      ? ['Declared ID number differs from the barcode.']
      : []),
    ...(pdf417 !== null && !pdf417.includes(idNumber)
      ? ['The two barcodes carry different ID numbers.']
      : []),
  ];
  const data = { source: 'za_id_barcode', idNumber, za, pdf417Text: pdf417 };
  return findings.length > 0
    ? review(findings[0]!, findings, data, 20)
    : review(
        'The ID number on the back is valid and matches the application. A person must check the card front and portrait.',
        [],
        data,
        5,
      );
}

function idDocumentCheck(
  input: CaseInvestigationInput,
  adapters: AgentAdapters,
  ledger: EvidenceLedger,
  sides: SubmittedDocumentInput[],
  now: Date,
): Promise<{ check: CheckResult; claim: RecommendationClaim; country?: string }> {
  return (async () => {
    const readings = sides.flatMap((s) => (s.reading ? [s.reading] : []));
    const qualityProblems = [...new Set(readings.flatMap((r) => r.qualityProblems))];
    const mrzReading = identityImages(sides).mrz?.reading;
    const withMrz = mrzReading?.mrzLines?.length
      ? { ...mrzReading, mrzLines: mrzReading.mrzLines }
      : undefined;

    const outcome: Outcome & { country?: string } = withMrz
      ? await fromMrz(input, adapters, withMrz, qualityProblems, now)
      : (fromZaBarcode(input, readings, now) ??
        review(
          'The document could not be read automatically. A person must check it.',
          [
            readings.length === 0
              ? 'The server has not read this document.'
              : 'No MRZ or ID barcode was found.',
            ...(qualityProblems.length > 0 ? [`Photo quality: ${qualityProblems.join(', ')}.`] : []),
          ],
          { source: 'none', qualityProblems },
        ));

    const ev = ledger.addEvidence({
      kind: 'document',
      title: sides.map((s) => s.filename).join(' + '),
      source: 'Applicant upload · read on the OpenKYC server',
      metadata: { result: outcome.data },
    });
    const { country, ...result } = outcome;
    return {
      country,
      check: {
        id: `chk_id_${randomUUID().slice(0, 8)}`,
        kind: 'id_document',
        label: 'Identity document',
        ...result,
        evidenceIds: [ev.id, ...sides.map((s) => s.id)],
      },
      claim: {
        text:
          result.status === 'passed'
            ? 'The identity document was read on the server; its check digits are valid and it matches the application.'
            : `Identity document needs a person: ${result.detail}`,
        evidenceIds: [ev.id],
        tone: result.status === 'passed' ? 'positive' : 'warning',
      },
    };
  })();
}

export async function runDocumentSpecialist(
  input: CaseInvestigationInput,
  adapters: AgentAdapters,
  ledger: EvidenceLedger,
): Promise<{ checks: CheckResult[]; claims: RecommendationClaim[]; documentCountry?: string }> {
  const now = input.now ?? new Date();
  const checks: CheckResult[] = [];
  const claims: RecommendationClaim[] = [];
  let documentCountry: string | undefined;

  const sides = input.documents.filter((d) => d.kind === 'id_document');
  if (sides.length > 0) {
    const t0 = Date.now();
    const { check, claim, country } = await idDocumentCheck(input, adapters, ledger, sides, now);
    checks.push(check);
    claims.push(claim);
    documentCountry = country;
    ledger.addTrace({
      kind: 'decision_model',
      specialist: 'document',
      title: 'Checked the identity document as read on the server',
      toolCall: `document.verify(${sides.length} image(s))`,
      resultSummary: check.detail,
      tone: check.status === 'passed' ? 'approved' : check.status === 'failed' ? 'declined' : 'review',
      durationMs: Date.now() - t0,
      evidenceIds: check.evidenceIds.slice(0, 1),
    });
  }

  const face = livenessFaceCheck(input, ledger);
  if (face) checks.push(face);
  const address = proofOfAddressCheck(input, ledger);
  if (address) checks.push(address);

  return { checks, claims, documentCountry };
}
