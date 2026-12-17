import { Database } from 'lucide-react';
import { z } from 'zod';
import { countryCode, providerName } from '@openkyc/core/browser';
import { StatusChip, type ChipTone } from '../StatusChip.tsx';
import { CheckHeading } from './CheckStatus.tsx';
import type { CheckRow } from './types.ts';

const ResultSchema = z.object({
  provider: z.string(),
  serviceId: z.string(),
  name: z.string(),
  country: z.string(),
  outcome: z.string(),
  fields: z.record(z.string(), z.string()).default({}),
  from: z.record(z.string(), z.string()).default({}),
  missing: z.array(z.string()).default([]),
  problem: z.string().optional(),
});
const DataSchema = z.object({ results: z.array(ResultSchema) });

const OUTCOME: Record<string, { label: string; tone: ChipTone }> = {
  match: { label: 'Matches', tone: 'approved' },
  partial_match: { label: 'Partly matches', tone: 'review' },
  no_match: { label: 'No matching record', tone: 'declined' },
  inconclusive: { label: 'Could not say', tone: 'review' },
  unavailable: { label: 'Did not answer', tone: 'review' },
  refused: { label: 'Refused the details', tone: 'review' },
  not_asked: { label: 'Not asked', tone: 'neutral' },
};

/** How a detail compared, in the order a reviewer reads a person's details. */
const FIELD_LABELS: Array<[string, string]> = [
  ['full_name', 'Name'],
  ['first_name', 'First name'],
  ['last_name', 'Last name'],
  ['date_of_birth', 'Date of birth'],
  ['identification_number', 'ID number'],
  ['address', 'Address'],
  ['phone', 'Phone'],
  ['email', 'Email'],
];
/** The details as a reviewer names them. */
const FIELD_WORDS: Record<string, string> = {
  first_name: 'name',
  last_name: 'name',
  full_name: 'name',
  date_of_birth: 'date of birth',
  national_id: 'ID number',
  personal_number: 'ID number',
  document_number: 'ID number',
  tax_number: 'tax number',
};
const MATCH_TONE: Record<string, string> = {
  full_match: 'bg-approved/10 text-approved',
  partial_match: 'bg-review/10 text-review',
  no_match: 'bg-declined/10 text-declined',
};
const MATCH_WORD: Record<string, string> = {
  full_match: 'matches',
  partial_match: 'partly',
  no_match: 'differs',
};

const countryName = (alpha3: string): string => {
  const code = countryCode(alpha3);
  try {
    return (code && new Intl.DisplayNames(['en-GB'], { type: 'region' }).of(code)) || alpha3;
  } catch {
    return alpha3;
  }
};

/** The record check: each source asked, what it said, how each detail compared and where it came from. */
export function RecordCheckCard({ check }: { check: CheckRow }) {
  const parsed = DataSchema.safeParse(check.data);
  const results = parsed.success ? parsed.data.results : [];
  return (
    <div className="surface-card p-5" data-testid="identity-records">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-ink-50 text-ink-600">
          <Database size={15} aria-hidden />
        </span>
        <div className="min-w-0 flex-1 space-y-3.5">
          {/* Each source's finding is in the rows below, so the heading does not repeat them. */}
          <CheckHeading check={results.length > 0 ? { ...check, warnings: [] } : check} />
          {results.length > 0 && (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {results.map((r) => {
                const outcome = OUTCOME[r.outcome] ?? { label: r.outcome, tone: 'neutral' as const };
                const compared = FIELD_LABELS.filter(([field]) => r.fields[field]);
                const typed = [
                  ...new Set(
                    Object.entries(r.from)
                      .filter(([, from]) => from === 'application')
                      .map(([field]) => FIELD_WORDS[field] ?? field.replaceAll('_', ' ')),
                  ),
                ];
                return (
                  <li key={r.serviceId} className="px-3.5 py-3" data-testid={`record-result-${r.serviceId}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[13px] font-medium text-ink-900">
                        {countryName(r.country)} · {r.name}
                        <span className="font-normal text-ink-500"> via {providerName(r.provider)}</span>
                      </p>
                      <StatusChip tone={outcome.tone} size="xs">
                        {outcome.label}
                      </StatusChip>
                    </div>
                    {compared.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {compared.map(([field, label]) => {
                          const match = r.fields[field] ?? '';
                          return (
                            <span
                              key={field}
                              className={`rounded-md px-1.5 py-0.5 text-[11.5px] font-medium ${MATCH_TONE[match] ?? 'bg-ink-50 text-ink-600'}`}
                            >
                              {label} {MATCH_WORD[match] ?? match}
                            </span>
                          );
                        })}
                      </div>
                    )}
                    {r.missing.length > 0 && (
                      <p className="mt-1.5 text-[12px] text-ink-500">
                        Not asked: the case has no {r.missing.join(', ').replaceAll('_', ' ')}.
                      </p>
                    )}
                    {r.problem && <p className="mt-1.5 text-[12px] text-ink-500">{r.problem}</p>}
                    {r.outcome !== 'not_asked' && (
                      <p className="mt-1.5 text-[11.5px] text-ink-500">
                        {typed.length === 0
                          ? 'Every detail was sent as read from the document.'
                          : `Sent as typed in the application, not read from the document: ${typed.join(', ')}.`}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-[11.5px] text-ink-500">
            A match shows the details belong to a real person. It does not show the applicant is that person.
          </p>
        </div>
      </div>
    </div>
  );
}
