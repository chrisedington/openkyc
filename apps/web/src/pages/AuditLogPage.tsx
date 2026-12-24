import { FileClock, SearchX } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { AuditEntryRow, entryText, type AuditEntry } from '../components/audit/AuditEntryRow.tsx';
import { AuditCheckButton, AuditCheckResult, useAuditCheck } from '../components/AuditVerify.tsx';
import { SearchField } from '../components/SearchField.tsx';
import { EmptyState, LoadError, SkeletonList } from '../components/States.tsx';
import { auditActorLabel } from '../lib/audit-labels.ts';
import { plural } from '../lib/text.ts';
import { dayHeading } from '../lib/time.ts';
import { useFetched } from '../lib/use-fetched.ts';

/** The most entries the server sends: at this many, older ones exist that the page does not show. */
const NEWEST_SENT = 200;
const EVERYONE = '';

interface Day {
  heading: string;
  entries: AuditEntry[];
}

/** Entries under the day they were written, in the order they came: newest first. */
function byDay(entries: readonly AuditEntry[]): Day[] {
  const days: Day[] = [];
  for (const entry of entries) {
    const heading = dayHeading(entry.createdAt);
    const last = days.at(-1);
    if (last?.heading === heading) last.entries.push(entry);
    else days.push({ heading, entries: [entry] });
  }
  return days;
}

/** Everything done in the workspace, newest first, with a check that no entry was altered. */
export function AuditLogPage() {
  const { state, retry } = useFetched<{ events: AuditEntry[] }>('/api/v1/audit');
  const check = useAuditCheck();
  const [query, setQuery] = useState('');
  const [actor, setActor] = useState(EVERYONE);

  const entries = state.status === 'ready' ? state.data.events : null;
  // Team members are stored under two kinds, so the filter goes by the word shown on the row.
  const actors = useMemo(
    () => [...new Set((entries ?? []).map((e) => auditActorLabel(e.actorKind)))].toSorted(),
    [entries],
  );
  const needle = query.trim().toLowerCase();
  const shown = useMemo(
    () =>
      (entries ?? []).filter(
        (e) =>
          (actor === EVERYONE || auditActorLabel(e.actorKind) === actor) &&
          (needle === '' || entryText(e).includes(needle)),
      ),
    [entries, actor, needle],
  );
  const filtering = needle !== '' || actor !== EVERYONE;
  const capped = entries !== null && entries.length >= NEWEST_SENT;
  const clearFilter = () => {
    setQuery('');
    setActor(EVERYONE);
  };

  return (
    <div className="p-4 sm:p-6" data-testid="audit-log-page">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">Audit log</h1>
          <p className="body-pretty mt-0.5 text-[13px] text-ink-500">
            Everything done in this workspace, by people and by the system, newest first. An entry cannot be
            changed or removed once it is written, and the check confirms that none has been.
          </p>
        </div>
        <AuditCheckButton
          check={check}
          testId="verify-global-audit-button"
          className="rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white hover:bg-ink-800"
        />
      </div>

      <AuditCheckResult check={check} testId="audit-verify-banner" className="mt-4" />

      {entries !== null && entries.length > 0 && (
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder="Search what happened, or a case ID"
            label="Search the audit log"
            testIdPrefix="audit"
          />
          <select
            value={actor}
            onChange={(e) => setActor(e.target.value)}
            aria-label="Show entries by"
            data-testid="audit-actor-filter"
            className="rounded-xl border border-border bg-white px-3 py-2 text-[13px] text-ink-900 hover:border-border-strong"
          >
            <option value={EVERYONE}>By anyone</option>
            {actors.map((label) => (
              <option key={label} value={label}>
                {label}
              </option>
            ))}
          </select>
          <p role="status" className="ml-auto text-[12.5px] text-ink-500 tabular" data-testid="audit-count">
            {filtering
              ? `${shown.length.toLocaleString()} of ${plural(entries.length, 'entry', 'entries')}`
              : capped
                ? `Showing the latest ${NEWEST_SENT} entries`
                : plural(entries.length, 'entry', 'entries')}
          </p>
        </div>
      )}

      <div
        className={`surface-card overflow-hidden ${entries !== null && entries.length > 0 ? 'mt-3' : 'mt-5'}`}
        aria-busy={state.status === 'loading'}
      >
        {state.status === 'loading' && (
          <>
            <p role="status" className="sr-only">
              Loading the audit log…
            </p>
            <SkeletonList rows={8} testId="audit-loading" />
          </>
        )}
        {state.status === 'failed' && (
          <LoadError what="The audit log" onRetry={retry} testId="audit-load-error" />
        )}
        {entries !== null && entries.length === 0 && (
          <EmptyState
            icon={FileClock}
            title="Nothing recorded yet"
            testId="audit-empty"
            action={
              <Link
                to="/cases"
                data-testid="audit-empty-cases-link"
                className="btn-press rounded-xl border border-border bg-white px-4 py-2 text-[13px] font-medium text-ink-800 hover:bg-ink-50"
              >
                Go to cases
              </Link>
            }
          >
            Each case opened, check run, decision made and setting changed is written here as it happens.
          </EmptyState>
        )}
        {entries !== null && entries.length > 0 && shown.length === 0 && (
          <EmptyState
            icon={SearchX}
            title="No entry matches"
            testId="audit-no-match"
            action={
              <button
                type="button"
                onClick={clearFilter}
                data-testid="audit-clear-filter"
                className="btn-press rounded-xl border border-border bg-white px-4 py-2 text-[13px] font-medium text-ink-800 hover:bg-ink-50"
              >
                Clear the filter
              </button>
            }
          >
            {capped
              ? `The search looks through the latest ${NEWEST_SENT} entries, the ones on this page.`
              : 'Try fewer words, or the stored action, such as case.decided.'}
          </EmptyState>
        )}
        {byDay(shown).map((day) => (
          <section
            key={day.heading}
            aria-label={day.heading}
            className="border-border [&:not(:first-child)]:border-t"
          >
            <h2 className="border-b border-border bg-ink-50/70 px-4 py-2 font-mono text-[10.5px] text-ink-500 uppercase">
              {day.heading}
            </h2>
            <ul className="divide-y divide-border">
              {day.entries.map((entry) => (
                <AuditEntryRow key={entry.id} entry={entry} />
              ))}
            </ul>
          </section>
        ))}
      </div>

      {capped && !filtering && (
        <p className="mt-3 text-[12.5px] text-ink-500" data-testid="audit-capped-note">
          Older entries are kept and are covered by the check. A case’s own entries are on its page, under
          Activity.
        </p>
      )}
    </div>
  );
}
