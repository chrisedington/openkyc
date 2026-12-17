import { createHash, randomUUID } from 'node:crypto';
import {
  countryCode,
  parseZaIdNumber,
  providerName,
  recordCountries,
  recordFields,
  serviceApplies,
  type CheckReasonCode,
  type CheckResult,
  type DocumentIdentity,
  type RecommendationClaim,
  type RecordField,
  type RecordFieldSource,
} from '@openkyc/core';
import type { RecordCheckAnswer, RecordCheckOutcome } from '@openkyc/adapters';
import { z } from 'zod';
import type { EvidenceLedger } from './ledger.ts';
import type { CaseInvestigationInput, RecordSource } from './types.ts';

const MrzDataSchema = z.object({
  source: z.literal('mrz'),
  mrz: z.object({
    checkDigitsValid: z.boolean(),
    documentCode: z.string().nullable(),
    issuingState: z.string().nullable(),
    firstName: z.string().nullable(),
    lastName: z.string().nullable(),
    birthDate: z.string().nullable(),
    sex: z.string().nullable(),
    nationality: z.string().nullable(),
    documentNumber: z.string().nullable(),
    expirationDate: z.string().nullable(),
    optionalData: z.array(z.string()).default([]),
  }),
});
const ZaBarcodeDataSchema = z.object({ source: z.literal('za_id_barcode'), idNumber: z.string() });

const SEX: Record<string, 'M' | 'F'> = { male: 'M', female: 'F', m: 'M', f: 'F' };
const orUndefined = (value: string | null): string | undefined => value ?? undefined;

/** What the document check read and trusted, from its stored result. Nothing when it read nothing it trusts. */
export function documentIdentity(check: CheckResult | undefined, now: Date): DocumentIdentity | undefined {
  const mrz = MrzDataSchema.safeParse(check?.data);
  if (mrz.success && mrz.data.mrz.checkDigitsValid) {
    const m = mrz.data.mrz;
    // A South African passport carries the holder's ID number in its optional data.
    const nationalNumber = m.optionalData.find((value) => parseZaIdNumber(value, now).valid);
    return {
      country: orUndefined(m.issuingState),
      passport: (m.documentCode ?? '').startsWith('P'),
      firstName: orUndefined(m.firstName),
      lastName: orUndefined(m.lastName),
      dateOfBirth: orUndefined(m.birthDate),
      sex: m.sex ? SEX[m.sex.toLowerCase()] : undefined,
      nationality: orUndefined(m.nationality),
      documentNumber: orUndefined(m.documentNumber),
      expiryDate: orUndefined(m.expirationDate),
      ...(m.issuingState === 'ZAF' && nationalNumber ? { nationalNumber } : {}),
    };
  }
  const za = ZaBarcodeDataSchema.safeParse(check?.data);
  if (za.success) {
    const parsed = parseZaIdNumber(za.data.idNumber, now);
    if (!parsed.valid) return undefined;
    return {
      country: 'ZAF',
      passport: false,
      dateOfBirth: parsed.dateOfBirth ?? undefined,
      sex: parsed.sex ?? undefined,
      nationalNumber: za.data.idNumber,
    };
  }
  return undefined;
}

type Outcome = RecordCheckOutcome | 'not_asked';

interface ServiceResult {
  provider: string;
  serviceId: string;
  name: string;
  country: string;
  outcome: Outcome;
  fields: RecordCheckAnswer['fields'];
  from: Partial<Record<RecordField, RecordFieldSource>>;
  missing: RecordField[];
  reference?: string;
  problem?: string;
  evidenceId?: string;
}

const FINDING: Record<Exclude<Outcome, 'match'>, { code: CheckReasonCode; points: number; words: string }> = {
  no_match: { code: 'RECORD_NOT_CONFIRMED', points: 25, words: 'no matching record' },
  partial_match: { code: 'RECORD_PARTIAL_MATCH', points: 10, words: 'only some details match' },
  inconclusive: { code: 'RECORD_INCONCLUSIVE', points: 5, words: 'could not say either way' },
  unavailable: { code: 'RECORD_SOURCE_UNAVAILABLE', points: 5, words: 'did not answer' },
  refused: { code: 'RECORD_SOURCE_UNAVAILABLE', points: 5, words: 'refused the details as sent' },
  not_asked: { code: 'RECORD_DETAILS_MISSING', points: 5, words: 'not asked: details missing' },
};
// Worst first: the detail names the most serious finding.
const SEVERITY: readonly Outcome[] = [
  'no_match',
  'partial_match',
  'refused',
  'unavailable',
  'inconclusive',
  'not_asked',
];

const regionName = (alpha3: string): string => {
  const code = countryCode(alpha3);
  try {
    return (code && new Intl.DisplayNames(['en-GB'], { type: 'region' }).of(code)) || alpha3;
  } catch {
    return alpha3;
  }
};

function label(result: Pick<ServiceResult, 'country' | 'name'>, countries: Map<string, string>): string {
  return `${countries.get(result.country) ?? result.country} ${result.name.charAt(0).toLowerCase()}${result.name.slice(1)}`;
}

function notRun(
  code: CheckReasonCode,
  detail: string,
  warning: string,
  data: Record<string, unknown>,
): CheckResult {
  return {
    id: `chk_rec_${randomUUID().slice(0, 8)}`,
    kind: 'identity_records',
    label: 'Record check',
    status: 'review',
    detail,
    evidenceIds: [],
    riskPoints: 0,
    warnings: [warning],
    reasonCodes: [code],
    data,
  };
}

/**
 * Checks the person's details against every record check that is on for their country, and says
 * how each compared. A match shows that a real person holds these details; it does not show that
 * the applicant is that person, so it never stands in for the document or the selfie.
 */
export async function runRecordsSpecialist(
  input: CaseInvestigationInput,
  documentCheck: CheckResult | undefined,
  sources: readonly RecordSource[],
  ledger: EvidenceLedger,
): Promise<{ check: CheckResult; claim?: RecommendationClaim }> {
  const now = input.now ?? new Date();
  const subject = { document: documentIdentity(documentCheck, now), person: input.person };
  const countriesOfSubject = recordCountries(subject);

  if (sources.length === 0) {
    return {
      check: notRun(
        'PROVIDER_NOT_CONFIGURED',
        'No record check is set up, so the person was not checked against any records.',
        'Records were not checked. Turn on a record provider and its checks on the Providers page.',
        { notRun: 'provider_not_configured' },
      ),
    };
  }
  const planned = sources.flatMap((source) =>
    source.services
      .filter((service) => serviceApplies(service, subject))
      .map((service) => ({ source, service })),
  );
  if (planned.length === 0) {
    return {
      check: notRun(
        'RECORD_NOT_COVERED',
        "None of the record checks that are on covers this person's country.",
        'Records were not checked: turn on a check for this country on the Providers page, or check the person another way.',
        { notRun: 'not_covered', countries: countriesOfSubject },
      ),
    };
  }

  if (!input.recordConsent) {
    return {
      check: notRun(
        'RECORD_CONSENT_REQUIRED',
        'This case has no agreement to a notice covering record checks, so no personal details were sent.',
        'Get agreement to a notice covering record checks, or verify the person another way.',
        { notRun: 'consent_required' },
      ),
    };
  }

  const t0 = Date.now();
  const runKey = input.runId ?? randomUUID();
  const results = await Promise.all(
    planned.map(async ({ source, service }): Promise<ServiceResult> => {
      const fields = recordFields(service, subject);
      const base = {
        provider: source.adapter.descriptor.id,
        serviceId: service.id,
        name: service.name,
        country: service.country,
        from: fields.from,
        missing: fields.missing,
      };
      if (fields.missing.length > 0) return { ...base, outcome: 'not_asked', fields: {} };
      const idempotencyKey = createHash('sha256')
        .update(`${input.tenantId}:${input.caseId}:${runKey}:${service.id}`)
        .digest('hex')
        .slice(0, 48);
      const answer = await source.adapter
        .check({ service, values: fields.values, consent: true, idempotencyKey })
        .catch((): RecordCheckAnswer => ({
          serviceId: service.id,
          outcome: 'unavailable',
          fields: {},
          problem: 'The record source could not be reached.',
        }));
      return {
        ...base,
        outcome: answer.outcome,
        fields: answer.fields,
        reference: answer.reference,
        problem: answer.problem,
      };
    }),
  );

  const countries = new Map(results.map((r) => [r.country, regionName(r.country)] as const));
  for (const result of results) {
    if (result.outcome === 'not_asked') continue;
    const ev = ledger.addEvidence({
      kind: 'vendor_result',
      title: `${providerName(result.provider)} · ${label(result, countries)}`,
      source: `${providerName(result.provider)} record check ${result.serviceId}`,
      metadata: {
        serviceId: result.serviceId,
        outcome: result.outcome,
        fields: result.fields,
        detailsFrom: result.from,
        ...(result.reference ? { reference: result.reference } : {}),
        ...(result.problem ? { problem: result.problem } : {}),
      },
    });
    result.evidenceId = ev.id;
  }

  const findings = results.filter((r) => r.outcome !== 'match');
  const matched = results.filter((r) => r.outcome === 'match');
  const typed = [
    ...new Set(
      results.flatMap((r) =>
        Object.entries(r.from)
          .filter(([, from]) => from === 'application')
          .map(([field]) => field),
      ),
    ),
  ];
  const line = (r: ServiceResult): string => {
    const finding = FINDING[r.outcome as Exclude<Outcome, 'match'>];
    const missing = r.outcome === 'not_asked' ? ` (${r.missing.join(', ').replaceAll('_', ' ')})` : '';
    return `${label(r, countries)}: ${finding.words}${missing}.${r.problem ? ` ${r.problem}` : ''}`;
  };
  const lines = findings
    .toSorted((a, b) => SEVERITY.indexOf(a.outcome) - SEVERITY.indexOf(b.outcome))
    .map(line);
  const evidenceIds = results.flatMap((r) => (r.evidenceId ? [r.evidenceId] : []));
  const status: CheckResult['status'] = findings.length === 0 ? 'passed' : 'review';
  const detail =
    status === 'passed'
      ? `The person's details match ${matched.length === 1 ? 'the' : `all ${matched.length}`} record ${matched.length === 1 ? 'source' : 'sources'} checked.`
      : (lines[0] ?? 'A record check needs a person.');
  const check: CheckResult = {
    id: `chk_rec_${randomUUID().slice(0, 8)}`,
    kind: 'identity_records',
    label: 'Record check',
    status,
    detail,
    evidenceIds,
    riskPoints: findings.reduce((sum, r) => sum + FINDING[r.outcome as Exclude<Outcome, 'match'>].points, 0),
    warnings: [
      ...lines,
      ...(typed.length > 0
        ? [
            `Checked as typed in the application, not as read from the document: ${typed.join(', ').replaceAll('_', ' ')}.`,
          ]
        : []),
    ],
    reasonCodes: [...new Set(findings.map((r) => FINDING[r.outcome as Exclude<Outcome, 'match'>].code))],
    data: {
      countries: countriesOfSubject,
      results: results.map(({ evidenceId: _evidenceId, ...rest }) => rest),
    },
  };

  ledger.addTrace({
    kind: 'tool',
    specialist: 'records',
    title: `Checked the person's details against ${results.length} record ${results.length === 1 ? 'source' : 'sources'}`,
    toolCall: results.map((r) => `${r.provider}.check(${r.serviceId})`).join(', '),
    resultSummary: detail,
    tone: status === 'passed' ? 'approved' : 'review',
    durationMs: Date.now() - t0,
    evidenceIds,
  });

  const claim: RecommendationClaim | undefined =
    evidenceIds.length > 0
      ? {
          text:
            status === 'passed'
              ? `${detail} This confirms the details belong to a real person, not that the applicant is that person.`
              : `Record check needs a person: ${detail}`,
          evidenceIds,
          tone: status === 'passed' ? 'positive' : 'warning',
        }
      : undefined;
  return { check, ...(claim ? { claim } : {}) };
}
