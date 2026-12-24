import { AlertCircle, CheckCircle2, FileImage, Info, Loader2, Timer, Trash2, UserRound } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { isAdminRole, type RetentionSummary } from '@openkyc/core/browser';
import type { MePayload } from '../components/AppShell.tsx';
import { plural } from '../lib/text.ts';
import { LoadError } from '../components/States.tsx';
import { ApiError, apiFetch } from '../lib/api.ts';

type Load = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; summary: RetentionSummary };

/** Removal asked for by hand: queued, then watched until the counts say what went. */
type Removal =
  | { step: 'idle' }
  | { step: 'queueing' }
  | { step: 'watching' }
  | { step: 'done'; files: number; cases: number }
  // Queued, but the counts could not be read to say what went.
  | { step: 'unseen' }
  | { step: 'failed'; message: string };

// The worker picks a job up within seconds unless its queue is busy. The counts are read every few
// seconds: half a minute without a fall means nothing was due, and a fall is followed until it stops.
const WATCH_EVERY_MS = 5_000;
const WATCH_READS = 12;
const QUIET_READS = 6;

/** "1,825 days, about 5 years": the number a policy holds, and what it means. */
export function periodText(days: number): string {
  const years = Math.round(days / 365);
  const about = days >= 365 ? `, about ${years} year${years === 1 ? '' : 's'}` : '';
  return `${days.toLocaleString('en')} day${days === 1 ? '' : 's'}${about}`;
}

function removedText(files: number, cases: number): string {
  const data = `the personal data of ${plural(cases, 'closed case', 'closed cases')}`;
  if (files > 0 && cases > 0) return `Removed ${plural(files, 'file', 'files')} and ${data}.`;
  if (files > 0) return `Removed ${plural(files, 'file', 'files')}.`;
  if (cases > 0) return `Removed ${data}.`;
  return 'Nothing was due, so nothing was removed.';
}

function Stat(props: { label: string; value: number; note: string; testId: string }) {
  return (
    <div className="surface-card p-4 sm:p-5" data-testid={props.testId}>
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
  const [removal, setRemoval] = useState<Removal>({ step: 'idle' });
  const canRemove = isAdminRole(me.user.role);

  // Each read takes the next number and only the latest may land. A read that fails once the page
  // has its numbers keeps them, so watching a removal never blanks the page.
  const latest = useRef(0);
  const readSummary = useCallback((): Promise<RetentionSummary | null> => {
    const request = ++latest.current;
    return apiFetch<RetentionSummary>('/api/v1/retention').then(
      (summary) => {
        if (request === latest.current) setLoad({ status: 'ready', summary });
        return summary;
      },
      () => {
        if (request === latest.current)
          setLoad((was) => (was.status === 'ready' ? was : { status: 'failed' }));
        return null;
      },
    );
  }, []);

  // The watch in progress, so leaving the page ends it.
  const watch = useRef<{ over: boolean; timer?: number } | null>(null);

  useEffect(() => {
    void readSummary();
    return () => {
      latest.current += 1;
      if (watch.current) {
        watch.current.over = true;
        window.clearTimeout(watch.current.timer);
      }
    };
  }, [readSummary]);

  /** Reads the counts until they stop falling, or nothing has fallen, then says what went. */
  const watchRemoval = async (before: RetentionSummary) => {
    const run: { over: boolean; timer?: number } = { over: false };
    watch.current = run;
    let last: RetentionSummary | null = null;
    let fell = false;
    for (let read = 0; read < WATCH_READS; read += 1) {
      if (!fell && read >= QUIET_READS) break;
      await new Promise<void>((resolve) => {
        run.timer = window.setTimeout(resolve, WATCH_EVERY_MS);
      });
      if (run.over) return;
      const now = await readSummary();
      if (run.over) return;
      if (!now) continue;
      const settled =
        last !== null &&
        now.filesStored === last.filesStored &&
        now.closedCasesHoldingData === last.closedCasesHoldingData;
      last = now;
      if (fell && settled) break;
      fell =
        fell ||
        now.filesStored < before.filesStored ||
        now.closedCasesHoldingData < before.closedCasesHoldingData;
    }
    watch.current = null;
    setRemoval(
      last
        ? {
            step: 'done',
            files: Math.max(0, before.filesStored - last.filesStored),
            cases: Math.max(0, before.closedCasesHoldingData - last.closedCasesHoldingData),
          }
        : { step: 'unseen' },
    );
  };

  const removeDueNow = async () => {
    setRemoval({ step: 'queueing' });
    try {
      await apiFetch('/api/v1/retention/purge', { method: 'POST' });
    } catch (e) {
      setRemoval({
        step: 'failed',
        message: e instanceof ApiError ? e.message : 'Removal could not be queued. Try again.',
      });
      return;
    }
    // Without the counts from before, there is nothing to compare the ones after with.
    const before = load.status === 'ready' ? load.summary : await readSummary();
    if (!before) return setRemoval({ step: 'unseen' });
    setRemoval({ step: 'watching' });
    void watchRemoval(before);
  };

  const summary = load.status === 'ready' ? load.summary : null;
  const running = removal.step === 'queueing' || removal.step === 'watching';

  return (
    <div className="space-y-5 p-4 sm:p-6" data-testid="retention-page">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="max-w-2xl">
          <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">Data retention</h1>
          <p className="mt-0.5 text-[13px] leading-relaxed text-ink-500">
            What OpenKYC keeps about the people and businesses you check, and when it goes. Removal runs on
            its own every hour.
          </p>
        </div>
        {canRemove ? (
          <button
            type="button"
            onClick={() => void removeDueNow()}
            disabled={running}
            aria-busy={running}
            data-testid="run-retention-purge-button"
            className="btn-press flex w-full items-center justify-center gap-1.5 rounded-xl border border-border bg-white px-4 py-2 text-[13px] font-medium text-ink-800 transition-colors enabled:hover:border-border-strong enabled:hover:bg-ink-50 disabled:cursor-default disabled:bg-ink-50 disabled:text-ink-500 sm:w-auto"
          >
            {running ? (
              <Loader2 size={14} className="animate-spin" aria-hidden />
            ) : (
              <Trash2 size={14} aria-hidden />
            )}
            {removal.step === 'queueing'
              ? 'Queueing…'
              : removal.step === 'watching'
                ? 'Removing what is due…'
                : 'Remove what is due now'}
          </button>
        ) : (
          <p
            className="flex max-w-xs items-start gap-1.5 text-[12.5px] leading-relaxed text-ink-500"
            data-testid="retention-admins-only"
          >
            <Info size={13} className="mt-0.5 shrink-0" aria-hidden />
            The hourly run needs nobody. An owner or admin can also run removal now.
          </p>
        )}
      </div>

      <RemovalNotice removal={removal} />

      {load.status === 'failed' ? (
        <div className="surface-card">
          <LoadError
            what="What this workspace keeps"
            testId="retention-load-error"
            onRetry={() => {
              setLoad({ status: 'loading' });
              void readSummary();
            }}
          />
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2" aria-busy={load.status === 'loading'}>
            {load.status === 'loading' && (
              <p role="status" className="sr-only">
                Loading what this workspace keeps…
              </p>
            )}
            {summary ? (
              <>
                <Stat
                  testId="retention-files"
                  label="Photos and files from applicants"
                  value={summary.filesStored}
                  note={
                    summary.filesDueThisWeek > 0
                      ? `${summary.filesDueThisWeek.toLocaleString('en')} ${summary.filesDueThisWeek === 1 ? 'reaches its' : 'reach their'} date this week.`
                      : 'None reach their date this week.'
                  }
                />
                <Stat
                  testId="retention-closed-cases"
                  label="Closed cases holding personal data"
                  value={summary.closedCasesHoldingData}
                  note={
                    summary.closedCasesDueThisMonth > 0
                      ? `${summary.closedCasesDueThisMonth.toLocaleString('en')} ${summary.closedCasesDueThisMonth === 1 ? 'reaches its' : 'reach their'} date in the next 30 days.`
                      : 'None reach their date in the next 30 days.'
                  }
                />
              </>
            ) : (
              ['files', 'cases'].map((k) => (
                <div key={k} aria-hidden className="surface-card space-y-2 p-4 sm:p-5">
                  <div className="h-2.5 w-40 animate-pulse rounded bg-ink-100" />
                  <div className="h-6 w-14 animate-pulse rounded bg-ink-100" />
                  <div className="h-2.5 w-52 animate-pulse rounded bg-ink-100/70" />
                </div>
              ))
            )}
          </div>

          <section className="surface-card overflow-hidden" aria-labelledby="retention-periods-title">
            <h2
              id="retention-periods-title"
              className="flex items-center gap-2 border-b border-border px-4 py-3 font-mono text-[10.5px] font-normal text-ink-500 uppercase"
            >
              <Timer size={13} aria-hidden /> How long each policy keeps it
            </h2>
            <div className="divide-y divide-border">
              {!summary &&
                ['a', 'b'].map((k) => (
                  <div key={k} aria-hidden className="grid gap-2 px-4 py-3.5 sm:grid-cols-[220px_1fr]">
                    <div className="space-y-1.5">
                      <div className="h-3 w-32 animate-pulse rounded bg-ink-100" />
                      <div className="h-2.5 w-24 animate-pulse rounded bg-ink-100/70" />
                    </div>
                    <div className="space-y-2">
                      <div className="h-3 w-full max-w-md animate-pulse rounded bg-ink-100/70" />
                      <div className="h-3 w-full max-w-sm animate-pulse rounded bg-ink-100/70" />
                    </div>
                  </div>
                ))}
              {summary?.policies.length === 0 && (
                <p
                  className="px-4 py-5 text-[13px] leading-relaxed text-ink-600"
                  data-testid="retention-no-policies"
                >
                  This workspace has no policy yet, so there are no periods to show.{' '}
                  <Link
                    to="/policies"
                    data-testid="retention-no-policies-link"
                    className="rounded font-medium text-brand underline-offset-4 hover:underline"
                  >
                    Publish a policy
                  </Link>{' '}
                  to set how long cases keep photos, files and personal data.
                </p>
              )}
              {summary?.policies.map((p) => (
                <div
                  key={p.id}
                  data-testid={`retention-policy-${p.slug}`}
                  className="grid gap-2 px-4 py-3.5 text-[13px] sm:grid-cols-[220px_1fr]"
                >
                  <div className="min-w-0">
                    <p className="font-medium break-words text-ink-950">{p.name}</p>
                    <p className="font-mono text-[11.5px] break-all text-ink-500">
                      {p.slug} v{p.version}
                    </p>
                  </div>
                  <ul className="space-y-1 leading-relaxed text-ink-700">
                    <li className="flex items-start gap-2">
                      <FileImage size={14} className="mt-[3px] shrink-0 text-ink-500" aria-hidden />
                      <span>
                        Photos and files the applicant sends:{' '}
                        <strong className="font-semibold text-ink-950">
                          {periodText(p.documentImagesDays)}
                        </strong>{' '}
                        after they are sent.
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <UserRound size={14} className="mt-[3px] shrink-0 text-ink-500" aria-hidden />
                      <span>
                        Everything else a case holds about the{' '}
                        {p.subjectType === 'business' ? 'business' : 'person'}:{' '}
                        <strong className="font-semibold text-ink-950">
                          {periodText(p.extractedDataDays)}
                        </strong>{' '}
                        after the case closes.
                      </span>
                    </li>
                  </ul>
                </div>
              ))}
            </div>
            <p className="border-t border-border bg-ink-50/60 px-4 py-3 text-[12.5px] leading-relaxed text-ink-500">
              Each case keeps the periods of the policy it was opened under, and everything but its photos and
              files stays while it is open. Its outcome, the checks’ results, decisions, notes and the audit
              log stay after its personal data goes. To remove someone sooner, erase them from{' '}
              <Link
                to="/people"
                className="rounded text-brand underline decoration-brand/40 underline-offset-2 hover:decoration-brand"
                data-testid="retention-people-link"
              >
                People
              </Link>{' '}
              or{' '}
              <Link
                to="/businesses"
                className="rounded text-brand underline decoration-brand/40 underline-offset-2 hover:decoration-brand"
                data-testid="retention-businesses-link"
              >
                Businesses
              </Link>
              . Change the periods in{' '}
              <Link
                to="/policies"
                className="rounded text-brand underline decoration-brand/40 underline-offset-2 hover:decoration-brand"
                data-testid="retention-policies-link"
              >
                Policies
              </Link>
              .
            </p>
          </section>
        </>
      )}
    </div>
  );
}

/** What became of a removal asked for by hand: that it started, then what it took away. */
function RemovalNotice({ removal }: { removal: Removal }) {
  if (removal.step === 'idle' || removal.step === 'queueing') return null;
  if (removal.step === 'failed') {
    return (
      <p
        role="alert"
        data-testid="retention-purge-error"
        className="fade-in flex items-start gap-2 rounded-xl bg-declined-soft px-4 py-2.5 text-[13px] leading-relaxed text-declined"
      >
        <AlertCircle size={14} className="mt-[3px] shrink-0" aria-hidden /> {removal.message}
      </p>
    );
  }
  if (removal.step === 'done') {
    return (
      <p
        role="status"
        data-testid="retention-purge-done"
        className="fade-in flex items-start gap-2 rounded-xl bg-approved-soft px-4 py-2.5 text-[13px] leading-relaxed text-approved"
      >
        <CheckCircle2 size={14} className="mt-[3px] shrink-0" aria-hidden />
        {removedText(removal.files, removal.cases)}
      </p>
    );
  }
  return (
    <p
      role="status"
      data-testid="retention-purge-queued"
      className="fade-in flex items-start gap-2 rounded-xl bg-brand/5 px-4 py-2.5 text-[13px] leading-relaxed text-ink-700"
    >
      {removal.step === 'watching' ? (
        <Loader2 size={14} className="mt-[3px] shrink-0 animate-spin text-brand" aria-hidden />
      ) : (
        <Info size={14} className="mt-[3px] shrink-0 text-brand" aria-hidden />
      )}
      {removal.step === 'watching'
        ? 'Queued. Anything past its date is removed within a minute, and this page then says what went.'
        : 'Queued. Anything past its date is removed within a minute. The numbers here could not be read again, so reload the page to see what went.'}
    </p>
  );
}
