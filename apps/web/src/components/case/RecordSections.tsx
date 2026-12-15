import { useState, type FormEvent } from 'react';
import { ClipboardList, Loader2, MessageSquare } from 'lucide-react';
import { ApiError, apiFetch } from '../../lib/api.ts';
import { plural } from '../../lib/text.ts';
import { AuditCheckButton, AuditCheckResult, useAuditCheck } from '../AuditVerify.tsx';
import { humanizeKey } from './DataView.tsx';
import { Section } from './Section.tsx';
import { isClosed, type CaseDetailPayload } from './types.ts';

const ACTION_LABELS: Record<string, string> = {
  'case.created': 'Case created',
  'case.seeded': 'Case created',
  'case.applicant_submitted': 'Applicant finished',
  'case.applicant_timed_out': 'Applicant’s link expired',
  'case.investigation_completed': 'Checks finished',
  'case.claimed': 'Reviewer picked it up',
  'case.released': 'Reviewer put it back',
  'case.claim_expired': 'Review timed out',
  'case.information_requested': 'More information requested',
  'case.decided': 'Decision recorded',
  'case.api_decided': 'Decision recorded through the API',
  'case.confirmed': 'Second reviewer confirmed',
  'case.disagreed': 'Second reviewer returned it',
  'case.withdrawn': 'Withdrawn',
  'case.exported': 'Exported',
  'case.note_added': 'Note added',
  'evidence.viewed': 'Source opened',
  'evidence.file_viewed': 'File viewed',
  'applicant.consented': 'Applicant agreed to the notice',
  'applicant.document_uploaded': 'Applicant sent a document',
  'applicant.liveness_started': 'Applicant started the selfie',
  'applicant.liveness_finished': 'Applicant finished the selfie',
  'screening.false_positive': 'Match marked not a match',
  'screening.confirmed_match': 'Match confirmed',
  'screening.escalated': 'Match escalated',
  'retention.case_data_removed': 'Personal data removed at the end of its retention period',
};

const actionLabel = (action: string) => ACTION_LABELS[action] ?? humanizeKey(action.replace(/^[a-z]+\./, ''));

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
          <ClipboardList size={18} className="shrink-0 text-ink-500" />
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
                    const val = qr.answers[f.id];
                    return (
                      <div
                        key={f.id}
                        className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 px-3.5 py-2.5"
                      >
                        <dt className="text-ink-600">{f.label}</dt>
                        <dd className="font-medium text-ink-950">
                          {Array.isArray(val)
                            ? val.join(', ')
                            : typeof val === 'boolean'
                              ? val
                                ? 'Yes'
                                : 'No'
                              : String(val)}
                        </dd>
                      </div>
                    );
                  })}
              </dl>
            </div>
          ))}
          <p className="text-[11.5px] text-ink-500">Answered {new Date(qr.submittedAt).toLocaleString()}</p>
        </div>
      )}
    </Section>
  );
}

export function NotesSection({
  caseId,
  data,
  onChanged,
}: {
  caseId: string;
  data: CaseDetailPayload;
  onChanged: () => Promise<void>;
}) {
  const [body, setBody] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (!body.trim() || pending) return;
    setPending(true);
    setError('');
    try {
      await apiFetch(`/api/v1/cases/${caseId}/notes`, {
        method: 'POST',
        body: JSON.stringify({ body: body.trim() }),
      });
      setBody('');
      await onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The note was not saved. Try again.');
    } finally {
      setPending(false);
    }
  };

  return (
    <Section id="notes" title="Notes">
      <div className="surface-card p-4">
        <form onSubmit={add} className="flex gap-2">
          <input
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Add a note for other reviewers. The applicant never sees it."
            data-testid="case-note-input"
            maxLength={4000}
            className="min-w-0 flex-1 rounded-lg border border-border px-3 py-2 text-[13px]"
          />
          <button
            type="submit"
            disabled={!body.trim() || pending}
            data-testid="add-note-button"
            className="btn-press inline-flex items-center gap-1.5 rounded-lg bg-ink-950 px-3.5 py-2 text-[13px] font-medium text-white disabled:opacity-40"
          >
            {pending && <Loader2 size={13} className="animate-spin" />}
            Add
          </button>
        </form>
        {error && (
          <p role="alert" className="mt-2 text-[12.5px] text-declined">
            {error}
          </p>
        )}
        {data.notes.length === 0 ? (
          <p className="mt-3 flex items-center gap-2 text-[12.5px] text-ink-500">
            <MessageSquare size={14} /> No notes yet.
          </p>
        ) : (
          <ul className="mt-3 space-y-2">
            {data.notes.map((n) => (
              <li key={n.id} className="fade-in rounded-lg bg-ink-50 px-3 py-2.5">
                <p className="flex justify-between gap-3 text-[11.5px] text-ink-500">
                  <span className="font-medium text-ink-700">{n.authorName ?? 'Reviewer'}</span>
                  <time dateTime={n.createdAt}>{new Date(n.createdAt).toLocaleString()}</time>
                </p>
                <p className="mt-0.5 whitespace-pre-wrap text-ink-800">{n.body}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}

const VISIBLE_ROWS = 12;

type AuditEntry = CaseDetailPayload['auditEvents'][number];
type ActivityRow = { id: string; latest: AuditEntry; entries: AuditEntry[] };

const VIEW_ACTIONS = new Set(['evidence.viewed', 'evidence.file_viewed']);

/**
 * Newest first, with each run of "viewed" entries by one kind of actor folded into one row: a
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
      last.latest.actorKind === entry.actorKind
    ) {
      last.entries.push(entry);
    } else {
      rows.push({ id: entry.id, latest: entry, entries: [entry] });
    }
  }
  return rows;
}

function rowLabel(row: ActivityRow): string {
  if (!VIEW_ACTIONS.has(row.latest.action)) return actionLabel(row.latest.action);
  const files = row.entries.filter((e) => e.action === 'evidence.file_viewed').length;
  const sources = row.entries.length - files;
  const parts = [
    files ? plural(files, 'file', 'files') : '',
    sources ? plural(sources, 'source', 'sources') : '',
  ];
  return `Viewed ${parts.filter(Boolean).join(' and ')}`;
}

export function ActivitySection({ caseId, data }: { caseId: string; data: CaseDetailPayload }) {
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
            return (
              <li key={row.id} className="relative">
                <span className="absolute top-1.5 -left-[21px] size-2 rounded-full border-2 border-white bg-ink-300" />
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-medium text-ink-900">{rowLabel(row)}</span>
                  <time className="text-[11.5px] text-ink-500 tabular" dateTime={ev.createdAt}>
                    {new Date(ev.createdAt).toLocaleString()}
                  </time>
                </div>
                <p className="text-[12px] text-ink-500">
                  {humanizeKey(ev.actorKind)}
                  {ev.newState && ev.previousState !== ev.newState
                    ? ` · now ${ev.newState.replace(/_/g, ' ')}`
                    : ''}
                  <span className="ml-2 font-mono text-[10.5px] text-ink-500">
                    {ev.entryHash.slice(0, 10)}
                  </span>
                </p>
                {ev.reason && <p className="mt-0.5 text-[12.5px] text-ink-700">“{ev.reason}”</p>}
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
