import { AlertCircle, CheckCircle2, FileImage, RotateCw, Timer, Trash2, UserRound } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { isAdminRole, type RetentionSummary } from '@openkyc/core/browser';
import type { MePayload } from '../components/AppShell.tsx';
import { ApiError, apiFetch } from '../lib/api.ts';

type Load = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; summary: RetentionSummary };

/** "1,825 days, about 5 years": the number a policy holds, and what it means. */
export function periodText(days: number): string {
  const years = Math.round(days / 365);
  const about = days >= 365 ? `, about ${years} year${years === 1 ? '' : 's'}` : '';
  return `${days.toLocaleString('en')} day${days === 1 ? '' : 's'}${about}`;
}

function Stat(props: { label: string; value: number; note: string; testId: string }) {
  return (
    <div className="surface-card p-5" data-testid={props.testId}>
      <p className="font-mono text-[10.5px] text-ink-500 uppercase">{props.label}</p>
      <p className="mt-1 font-mono text-[24px] font-semibold text-ink-950 tabular">
        {props.value.toLocaleString('en')}
      </p>
      <p className="mt-0.5 text-[12px] text-ink-500">{props.note}</p>
    </div>
  );
}

export function RetentionPage({ me }: { me: MePayload }) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [queued, setQueued] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const fetchSummary = useCallback(
    () =>
      apiFetch<RetentionSummary>('/api/v1/retention')
        .then((summary) => setLoad({ status: 'ready', summary }))
        .catch(() => setLoad({ status: 'failed' })),
    [],
  );
  useEffect(() => {
    void fetchSummary();
  }, [fetchSummary]);
  const retry = () => {
    setLoad({ status: 'loading' });
    void fetchSummary();
  };

  const removeDueNow = async () => {
    setBusy(true);
    setQueued(null);
    try {
      await apiFetch('/api/v1/retention/purge', { method: 'POST' });
      setQueued({ ok: true, text: 'Queued. Anything past its date is removed within a minute.' });
    } catch (e) {
      setQueued({ ok: false, text: e instanceof ApiError ? e.message : 'Could not queue it. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  const summary = load.status === 'ready' ? load.summary : null;

  return (
    <div className="p-6 space-y-5" data-testid="retention-page">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">Data retention</h1>
          <p className="mt-0.5 text-[13px] text-ink-500">
            What OpenKYC keeps about the people and businesses you check, and when it goes. Removal runs on
            its own every hour.
          </p>
        </div>
        {isAdminRole(me.user.role) && (
          <button
            type="button"
            onClick={removeDueNow}
            disabled={busy}
            data-testid="run-retention-purge-button"
            className="btn-press flex items-center gap-1.5 rounded-xl border border-border bg-white px-4 py-2 text-[13px] font-medium text-ink-800 hover:bg-ink-50 disabled:opacity-60"
          >
            <Trash2 size={14} /> {busy ? 'Queueing…' : 'Remove what is due now'}
          </button>
        )}
      </div>

      {queued && (
        <p
          role={queued.ok ? 'status' : 'alert'}
          data-testid={queued.ok ? 'retention-purge-queued' : 'retention-purge-error'}
          className={`fade-in flex items-center gap-2 rounded-xl px-4 py-2.5 text-[13px] ${
            queued.ok ? 'bg-approved-soft text-approved' : 'bg-declined-soft text-declined'
          }`}
        >
          {queued.ok ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />} {queued.text}
        </p>
      )}

      {load.status === 'failed' && (
        <div
          role="alert"
          data-testid="retention-load-error"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-declined-soft px-4 py-3 text-[13px] text-declined"
        >
          <span className="flex items-center gap-2">
            <AlertCircle size={14} /> Retention could not be loaded.
          </span>
          <button
            type="button"
            onClick={retry}
            data-testid="retention-retry"
            className="btn-press flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-[12.5px] font-medium text-ink-800"
          >
            <RotateCw size={13} /> Try again
          </button>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2" aria-busy={load.status === 'loading'}>
        {summary ? (
          <>
            <Stat
              testId="retention-files"
              label="Photos and files from applicants"
              value={summary.filesStored}
              note={
                summary.filesDueThisWeek > 0
                  ? `${summary.filesDueThisWeek.toLocaleString('en')} reach their date this week.`
                  : 'None reach their date this week.'
              }
            />
            <Stat
              testId="retention-closed-cases"
              label="Closed cases holding personal data"
              value={summary.closedCasesHoldingData}
              note={
                summary.closedCasesDueThisMonth > 0
                  ? `${summary.closedCasesDueThisMonth.toLocaleString('en')} reach their date in the next 30 days.`
                  : 'None reach their date in the next 30 days.'
              }
            />
          </>
        ) : (
          ['files', 'cases'].map((k) => (
            <div key={k} aria-hidden className="surface-card space-y-2 p-5">
              <div className="h-2.5 w-40 animate-pulse rounded bg-ink-100" />
              <div className="h-6 w-14 animate-pulse rounded bg-ink-100" />
              <div className="h-2.5 w-52 animate-pulse rounded bg-ink-100/70" />
            </div>
          ))
        )}
      </div>

      <div className="surface-card overflow-hidden">
        <p className="flex items-center gap-2 border-b border-border px-4 py-3 font-mono text-[10.5px] text-ink-500 uppercase">
          <Timer size={13} /> How long each policy keeps it
        </p>
        <div className="divide-y divide-border">
          {summary?.policies.map((p) => (
            <div
              key={p.id}
              data-testid={`retention-policy-${p.slug}`}
              className="grid gap-2 px-4 py-3.5 text-[13px] sm:grid-cols-[220px_1fr]"
            >
              <div>
                <p className="font-medium text-ink-950">{p.name}</p>
                <p className="font-mono text-[11.5px] text-ink-500">
                  {p.slug} v{p.version}
                </p>
              </div>
              <ul className="space-y-1 text-ink-700">
                <li className="flex items-start gap-2">
                  <FileImage size={14} className="mt-[3px] shrink-0 text-ink-500" />
                  <span>
                    Photos and files the applicant sends: <strong>{periodText(p.documentImagesDays)}</strong>{' '}
                    after they are sent.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <UserRound size={14} className="mt-[3px] shrink-0 text-ink-500" />
                  <span>
                    Everything else a case holds about the{' '}
                    {p.subjectType === 'business' ? 'business' : 'person'}:{' '}
                    <strong>{periodText(p.extractedDataDays)}</strong> after the case closes.
                  </span>
                </li>
              </ul>
            </div>
          ))}
        </div>
        <p className="border-t border-border bg-ink-50/60 px-4 py-3 text-[12.5px] text-ink-500">
          Each case keeps the periods of the policy it was opened under, and everything but its photos and
          files stays while it is open. Its outcome, the checks’ results, decisions, notes and the audit log
          stay after its personal data goes. To remove someone sooner, erase them from{' '}
          <Link
            to="/people"
            className="text-brand underline decoration-brand/40 underline-offset-2 hover:decoration-brand"
            data-testid="retention-people-link"
          >
            People
          </Link>{' '}
          or{' '}
          <Link
            to="/businesses"
            className="text-brand underline decoration-brand/40 underline-offset-2 hover:decoration-brand"
            data-testid="retention-businesses-link"
          >
            Businesses
          </Link>
          . Change the periods in{' '}
          <Link
            to="/policies"
            className="text-brand underline decoration-brand/40 underline-offset-2 hover:decoration-brand"
            data-testid="retention-policies-link"
          >
            Policies
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
