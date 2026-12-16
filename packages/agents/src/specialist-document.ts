import { randomUUID } from 'node:crypto';
import {
  crossCheckMrzAgainstProfile,
  JUDGMENT_LINES,
  parseZaIdNumber,
  validateMrz,
  type CheckReasonCode,
  type MrzValidationResult,
  type CheckResult,
  type MrzProfileField,
  type RecommendationClaim,
  type FieldComparison,
} from '@openkyc/core';
import { identityImages } from './identity-images.ts';
import { judge, judgmentUnavailableWarning } from './judge.ts';
import type { EvidenceLedger } from './ledger.ts';
import { proofOfAddressCheck } from './specialist-address.ts';
import { livenessFaceCheck } from './specialist-face.ts';
import type {
  AgentAdapters,
  CaseInvestigationInput,
  DocumentReading,
  SubmittedDocumentInput,
} from './types.ts';

type Outcome = Pick<CheckResult, 'status' | 'detail' | 'warnings' | 'riskPoints' | 'reasonCodes' | 'data'>;

const review = (
  reasonCodes: CheckReasonCode[],
  detail: string,
  warnings: string[],
  data: Record<string, unknown>,
  riskPoints = 15,
): Outcome => ({
  status: 'review',
  detail,
  warnings,
  riskPoints,
  reasonCodes,
  data,
});

const MISMATCH_CODES: Record<MrzProfileField, CheckReasonCode> = {
  fullName: 'NAME_MISMATCH',
  dateOfBirth: 'DATE_OF_BIRTH_MISMATCH',
  nationality: 'NATIONALITY_MISMATCH',
  idCountry: 'ISSUING_COUNTRY_MISMATCH',
  idNumber: 'ID_NUMBER_MISMATCH',
};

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
    ? crossCheckMrzAgainstProfile(mrz, person)
    : {
        matched: false,
        mismatches: ['There are no application details to compare the document with.'],
        mismatchedFields: [],
        comparisons: [],
      };
  // The model is told which fields are wrong and whether a number was read, never the values.
  const holder = `${mrz.firstName ?? ''} ${mrz.lastName ?? ''}`.trim();
  const judged = await judge(adapters.decisionModel, (model) =>
    model.judgeDocumentQuality({
      documentType: mrz.format,
      mrzValid: mrz.checkDigitsValid && !mrz.isExpired,
      mrzWarnings: [
        ...mrz.failedFields.map((field) => `${field} is not valid`),
        ...(mrz.isExpired ? ['the document has expired'] : []),
        ...cross.comparisons.filter((c) => !c.matches).map((c) => `${c.field} differs from the application`),
      ],
      extractedTextSummary: [holder, mrz.documentNumber ? 'document number read' : '']
        .filter(Boolean)
        .join(' · '),
      declaredName: person?.fullName,
    }),
  );
  const data = {
    source: 'mrz',
    mrz,
    comparisons: cross.comparisons,
    corrections: reading.mrzCorrections ?? 0,
    ...(judged.ok ? { judgment: judged.judgment } : { judgmentUnavailable: judged }),
    qualityProblems,
  };
  const country = mrz.issuingState ?? undefined;
  const tampered = judged.ok && judged.judgment.tamperRiskProbability >= JUDGMENT_LINES.documentTamperRisk;
  const unjudgedBy = judged.ok ? [] : judged.failures;
  const unjudged = unjudgedBy.length > 0;
  // Every finding, whichever one sets the detail. Fields read from an MRZ whose check digits fail
  // may be misread, so mismatches against them are left out. The tamper judgment is given the
  // other MRZ findings, so it counts as its own finding only when there were none.
  const reasonCodes: CheckReasonCode[] = [];
  if (!mrz.checkDigitsValid) reasonCodes.push('MRZ_CHECK_DIGITS_INVALID');
  if (mrz.isExpired) reasonCodes.push('DOCUMENT_EXPIRED');
  if (mrz.isSpecimen) reasonCodes.push('DOCUMENT_SPECIMEN');
  if (mrz.checkDigitsValid && !person) reasonCodes.push('APPLICANT_DETAILS_MISSING');
  if (mrz.checkDigitsValid) reasonCodes.push(...cross.mismatchedFields.map((f) => MISMATCH_CODES[f]));
  if (qualityProblems.length > 0) reasonCodes.push('DOCUMENT_PHOTO_QUALITY_POOR');
  if (mrz.checkDigitsValid && !mrz.isExpired && cross.matched) {
    if (tampered) reasonCodes.push('DOCUMENT_TAMPERING_SUSPECTED');
    if (unjudged) reasonCodes.push('DECISION_MODEL_UNAVAILABLE');
  }

  if (!mrz.checkDigitsValid) {
    return {
      ...review(
        reasonCodes,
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
      reasonCodes,
      data,
      country,
    };
  }
  if (mrz.isSpecimen) {
    return {
      ...review(
        reasonCodes,
        'This is an ICAO specimen document, not a real one.',
        ['Specimen document (Utopia).', ...cross.mismatches],
        data,
        30,
      ),
      country,
    };
  }
  if (!cross.matched) {
    return { ...review(reasonCodes, cross.mismatches[0]!, cross.mismatches, data), country };
  }
  if (qualityProblems.length > 0) {
    return {
      ...review(reasonCodes, `The photo is hard to read (${qualityProblems.join(', ')}).`, [], data, 8),
      country,
    };
  }
  if (tampered) {
    return { ...review(reasonCodes, 'The document shows signs of tampering.', [], data, 25), country };
  }
  if (unjudged) {
    return {
      ...review(
        reasonCodes,
        'The decision model did not answer, so a person must check the document for signs of editing.',
        [judgmentUnavailableWarning(unjudgedBy)],
        data,
        0,
      ),
      country,
    };
  }
  return {
    status: 'passed',
    detail: `MRZ (${mrz.format}) check digits valid, in date, and matches the application`,
    warnings: [],
    riskPoints: 0,
    reasonCodes: [],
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
  const comparisons: FieldComparison[] = [];
  if (person?.dateOfBirth && za.dateOfBirth) {
    comparisons.push({
      field: 'dateOfBirth',
      inApplication: person.dateOfBirth,
      onDocument: za.dateOfBirth,
      matches: person.dateOfBirth === za.dateOfBirth,
    });
  }
  if (person?.idNumber) {
    comparisons.push({
      field: 'idNumber',
      inApplication: person.idNumber,
      onDocument: idNumber,
      matches: person.idNumber.replace(/\s/g, '') === idNumber,
    });
  }
  const findings: Array<{ code: CheckReasonCode; message: string }> = [
    ...za.problems.map((message) => ({ code: 'ID_NUMBER_INVALID' as const, message })),
    ...comparisons
      .filter((c) => !c.matches)
      .map((c) =>
        c.field === 'dateOfBirth'
          ? {
              code: 'DATE_OF_BIRTH_MISMATCH' as const,
              message: `Declared date of birth (${c.inApplication}) differs from the ID number (${c.onDocument}).`,
            }
          : { code: 'ID_NUMBER_MISMATCH' as const, message: 'Declared ID number differs from the barcode.' },
      ),
    ...(pdf417 !== null && !pdf417.includes(idNumber)
      ? [{ code: 'ID_BARCODES_DISAGREE' as const, message: 'The two barcodes carry different ID numbers.' }]
      : []),
  ];
  const data = { source: 'za_id_barcode', idNumber, za, pdf417Text: pdf417, comparisons };
  const messages = findings.map((f) => f.message);
  return findings.length > 0
    ? review([...new Set(findings.map((f) => f.code))], messages[0]!, messages, data, 20)
    : review(
        ['ID_CARD_FRONT_NOT_VERIFIED'],
        'The ID number on the back is valid and matches the application. A person must check the card front and portrait.',
        [],
        data,
        5,
      );
}

/** Neither an MRZ nor an ID barcode was read: say whether the server read the photo at all. */
function unreadDocument(readings: DocumentReading[], qualityProblems: string[]): Outcome {
  const [code, warning]: [CheckReasonCode, string] =
    readings.length === 0
      ? ['DOCUMENT_NOT_READ', 'The server has not read this document.']
      : readings.every((r) => r.notRead === 'vision_unavailable')
        ? ['DOCUMENT_READER_UNAVAILABLE', 'The document reading models are not available on this server.']
        : ['DOCUMENT_DATA_NOT_FOUND', 'No MRZ or ID barcode was found.'];
  const poorPhoto = qualityProblems.length > 0;
  return review(
    poorPhoto ? [code, 'DOCUMENT_PHOTO_QUALITY_POOR'] : [code],
    'The document could not be read automatically. A person must check it.',
    [warning, ...(poorPhoto ? [`Photo quality: ${qualityProblems.join(', ')}.`] : [])],
    { source: 'none', qualityProblems },
  );
}

/** What an identity document says about its holder, for screening them. */
export interface DocumentHolder {
  nationality?: string;
  birthYear?: number;
}

/**
 * The holder's nationality and birth year from a machine-readable zone whose check digits all hold,
 * so a misread zone never stands in for what the application left out.
 */
function holderFrom(mrz: MrzValidationResult): DocumentHolder | undefined {
  if (!mrz.checkDigitsValid) return undefined;
  const birthYear = mrz.birthDate ? Number.parseInt(mrz.birthDate.slice(0, 4), 10) : Number.NaN;
  return {
    nationality: mrz.nationality ?? undefined,
    birthYear: Number.isFinite(birthYear) ? birthYear : undefined,
  };
}

function idDocumentCheck(
  input: CaseInvestigationInput,
  adapters: AgentAdapters,
  ledger: EvidenceLedger,
  sides: SubmittedDocumentInput[],
  now: Date,
): Promise<{ check: CheckResult; claim: RecommendationClaim; country?: string; holder?: DocumentHolder }> {
  return (async () => {
    const readings = sides.flatMap((s) => (s.reading ? [s.reading] : []));
    const qualityProblems = [...new Set(readings.flatMap((r) => r.qualityProblems))];
    const mrzReading = identityImages(sides).mrz?.reading;
    const withMrz = mrzReading?.mrzLines?.length
      ? { ...mrzReading, mrzLines: mrzReading.mrzLines }
      : undefined;

    const outcome: Outcome & { country?: string } = withMrz
      ? await fromMrz(input, adapters, withMrz, qualityProblems, now)
      : (fromZaBarcode(input, readings, now) ?? unreadDocument(readings, qualityProblems));

    const ev = ledger.addEvidence({
      kind: 'document',
      title: sides.map((s) => s.filename).join(' + '),
      source: 'Applicant upload · read on the OpenKYC server',
      metadata: { result: outcome.data },
    });
    const { country, ...result } = outcome;
    return {
      country,
      holder: withMrz ? holderFrom(validateMrz(withMrz.mrzLines, now)) : undefined,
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
): Promise<{
  checks: CheckResult[];
  claims: RecommendationClaim[];
  documentCountry?: string;
  documentHolder?: DocumentHolder;
}> {
  const now = input.now ?? new Date();
  const checks: CheckResult[] = [];
  const claims: RecommendationClaim[] = [];
  let documentCountry: string | undefined;
  let documentHolder: DocumentHolder | undefined;

  const sides = input.documents.filter((d) => d.kind === 'id_document');
  if (sides.length > 0) {
    const t0 = Date.now();
    const { check, claim, country, holder } = await idDocumentCheck(input, adapters, ledger, sides, now);
    checks.push(check);
    claims.push(claim);
    documentCountry = country;
    documentHolder = holder;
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

  return { checks, claims, documentCountry, documentHolder };
}
