import { useState } from 'react';
import { ArrowRight, ClipboardList } from 'lucide-react';
import { auditActionLabel, auditActorLabel } from '../../lib/audit-labels.ts';
import { plural } from '../../lib/text.ts';
import { formatMoment } from '../../lib/time.ts';
import { AuditCheckButton, AuditCheckResult, useAuditCheck } from '../AuditVerify.tsx';
import { caseStateLabel } from '../StatusChip.tsx';
import { answerText, NOT_ANSWERED } from './answers.ts';
import { Section } from './Section.tsx';
import { isClosed, type CaseDetailPayload } from './types.ts';
import type { NameOf } from './use-team.ts';

/** Reasons the system writes that only repeat what the entry's own label says. */
const REDUNDANT_REASON =
  /^(SLA alert triggered|Applicant timeout reached|Investigation timed out|Reviewer claim lease expired|Second approval (confirmed|disagreed)\b)/;

/** The reason on an entry, and whether a person wrote it: only a person's words are shown as a quote. */
function entryReason(ev: AuditEntry): { text: string; quoted: boolean } | null {
  if (!ev.reason || REDUNDANT_REASON.test(ev.reason)) return null;
  return { text: ev.reason, quoted: ev.actorKind !== 'worker' && ev.actorKind !== 'scheduler' };
}

export function QuestionnaireSection({ data }: { data: CaseDetailPayload }) {
  const qr = data.questionnaireResponse;
  return (
    <Section
      id="questionnaire"
      title="Questionnaire"
      aside={
        qr ? (
          <span className="text-[12px] text-ink-500 tabular">
            {qr.templateSnapshot.name} · +{qr.riskPoints} risk points
          </span>
        ) : undefined
      }
    >
      {!qr ? (
        <div
          className="surface-card flex items-center gap-3 p-4 text-ink-500"
          data-testid="case-questionnaire-tab"
        >
          <ClipboardList size={18} className="shrink-0 text-ink-500" aria-hidden />
          {isClosed(data.case.state)
            ? 'No questionnaire was answered before the case closed.'
            : 'The applicant has not answered the questionnaire yet.'}
        </div>
      ) : (
        <div className="surface-card space-y-4 p-5" data-testid="case-questionnaire-tab">
          {qr.triggeredRules.length > 0 && (
            <div className="rounded-xl bg-review-soft/60 p-3.5 text-[12.5px] text-review">
              <p className="font-medium">Answers that raised the risk</p>
              <ul className="mt-1 list-disc pl-5">
                {qr.triggeredRules.map((r) => (
                  <li key={r.ruleId}>
                    <strong>{r.name}:</strong> {r.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {qr.templateSnapshot.sections.map((sec) => (
            <div key={sec.id}>
              <h3 className="text-[12px] font-medium text-ink-500">{sec.title}</h3>
              <dl className="mt-1.5 divide-y divide-border rounded-xl border border-border">
                {sec.fields
                  .filter((f) => f.type !== 'statement' && qr.answers[f.id] !== undefined)
                  .map((f) => {
                    const answer = answerText(f, qr.answers[f.id]);
                    return (
                      <div
                        key={f.id}
                        className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 px-3.5 py-2.5"
                        data-testid={`questionnaire-answer-${f.id}`}
                      >
                        <dt className="text-ink-600">{f.label}</dt>
                        <dd
                          className={`max-w-full break-words whitespace-pre-line sm:max-w-[60%] sm:text-right ${
                            answer === NOT_ANSWERED ? 'text-ink-500' : 'font-medium text-ink-950'
                          }`}
                        >
                          {answer}
                        </dd>
                      </div>
                    );
                  })}
              </dl>
            </div>
          ))}
          <p className="text-[11.5px] text-ink-500">
            Answered <time dateTime={qr.submittedAt}>{formatMoment(qr.submittedAt)}</time>
          </p>
        </div>
      )}
    </Section>
  );
}

const VISIBLE_ROWS = 12;

type AuditEntry = CaseDetailPayload['auditEvents'][number];
type ActivityRow = { id: string; latest: AuditEntry; entries: AuditEntry[] };

const VIEW_ACTIONS = new Set(['evidence.viewed', 'evidence.file_viewed']);

/**
 * Newest first, with each run of "viewed" entries by one person folded into one row: a
 * reviewer opening a case loads every photo, and each load is its own entry in the chain.
 */
function activityRows(entries: AuditEntry[]): ActivityRow[] {
  const rows: ActivityRow[] = [];
  for (const entry of entries.toReversed()) {
    const last = rows.at(-1);
    if (
      VIEW_ACTIONS.has(entry.action) &&
      last &&
      VIEW_ACTIONS.has(last.latest.action) &&
      last.latest.actorKind === entry.actorKind &&
      (last.latest.actorUserId ?? null) === (entry.actorUserId ?? null)
    ) {
      last.entries.push(entry);
    } else {
      rows.push({ id: entry.id, latest: entry, entries: [entry] });
    }
  }
  return rows;
}

function rowLabel(row: ActivityRow): string {
  if (!VIEW_ACTIONS.has(row.latest.action)) return auditActionLabel(row.latest.action);
  const files = row.entries.filter((e) => e.action === 'evidence.file_viewed').length;
  const sources = row.entries.length - files;
  const parts = [
    files ? plural(files, 'file', 'files') : '',
    sources ? plural(sources, 'source', 'sources') : '',
  ];
  return `Viewed ${parts.filter(Boolean).join(' and ')}`;
}

export function ActivitySection({
  caseId,
  data,
  nameOf,
}: {
  caseId: string;
  data: CaseDetailPayload;
  nameOf: NameOf;
}) {
  const check = useAuditCheck(caseId);
  const [all, setAll] = useState(false);
  const rows = activityRows(data.auditEvents);
  const shown = all ? rows : rows.slice(0, VISIBLE_ROWS);

  return (
    <Section
      id="activity"
      title="Activity"
      aside={
        <AuditCheckButton
          check={check}
          testId="verify-case-chain-button"
          className="btn-press rounded-lg border border-border bg-white px-2.5 py-1 text-[12px] font-medium text-brand hover:bg-brand-soft"
        />
      }
    >
      <div className="surface-card p-4">
        <AuditCheckResult check={check} testId="chain-verification-result" className="mb-3" />
        <ol className="relative space-y-3 border-l border-border pl-4" data-testid="activity-list">
          {shown.map((row) => {
            const ev = row.latest;
            const reason = entryReason(ev);
            const moved = ev.newState && ev.previousState !== ev.newState ? ev.newState : null;
            return (
              <li key={row.id} className="relative" data-testid="activity-entry">
                <span
                  className={`absolute top-1.5 -left-[21px] size-2 rounded-full border-2 border-white ${moved ? 'bg-ink-600' : 'bg-ink-300'}`}
                  aria-hidden
                />
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-medium text-ink-900">{rowLabel(row)}</span>
                  <time className="text-[11.5px] text-ink-500 tabular" dateTime={ev.createdAt}>
                    {formatMoment(ev.createdAt)}
                  </time>
                </div>
                <p className="flex flex-wrap items-center gap-x-1.5 text-[12px] text-ink-500">
                  <span>{nameOf(ev.actorUserId) ?? auditActorLabel(ev.actorKind)}</span>
                  {moved && (
                    <span className="inline-flex items-center gap-1">
                      <ArrowRight size={11} aria-hidden />
                      <span className="sr-only">moved the case to</span>
                      {caseStateLabel(moved)}
                    </span>
                  )}
                  <span
                    className="font-mono text-[10.5px] text-ink-500"
                    title="The start of this entry’s hash in the audit log"
                  >
                    {ev.entryHash.slice(0, 10)}
                  </span>
                </p>
                {reason && (
                  <p className="mt-0.5 text-[12.5px] break-words text-ink-700">
                    {reason.quoted ? `“${reason.text}”` : reason.text}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
        {rows.length > VISIBLE_ROWS && (
          <button
            type="button"
            onClick={() => setAll(!all)}
            data-testid="activity-show-all"
            className="btn-press mt-3 rounded-lg px-2.5 py-1 text-[12.5px] font-medium text-brand hover:bg-brand-soft"
          >
            {all ? 'Show the latest only' : `Show all ${data.auditEvents.length} entries`}
          </button>
        )}
      </div>
    </Section>
  );
}
