import type { CaseListItem, CaseListPage } from '@openkyc/core';
import { AlertCircle, Plus, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { isAdminRole } from '@openkyc/core/browser';
import type { MePayload } from '../components/AppShell.tsx';
import { NewCaseModal } from '../components/NewCaseModal.tsx';
import { SearchField } from '../components/SearchField.tsx';
import { SetupCard } from '../components/setup/SetupCard.tsx';
import { CaseRow, QUEUE_COLUMNS, SkeletonRows } from '../components/queue/CaseRow.tsx';
import { apiFetch } from '../lib/api.ts';
import { plural } from '../lib/text.ts';
import { useDebouncedValue } from '../lib/use-debounced-value.ts';
import { useLiveRefresh } from '../lib/use-live-refresh.ts';
import { usePagedList, type Page } from '../lib/use-paged-list.ts';
import { useReadiness } from '../lib/use-readiness.ts';

type SubjectFilter = '' | 'person' | 'business';

const QUEUES: Record<string, { title: string; about: string; emptyTitle: string; emptyAbout: string }> = {
  needs_review: {
    title: 'Needs review',
    about: 'Checks have finished on these cases. Each waits for a person to decide.',
    emptyTitle: 'Nothing needs review',
    emptyAbout:
      'A case lands here when its checks finish and a person has to decide. New verifications wait on the applicant first.',
  },
  assigned: {
    title: 'Assigned to me',
    about: 'Cases you have started deciding.',
    emptyTitle: 'Nothing is assigned to you',
    emptyAbout: 'A case becomes yours when you start a decision or a request for information on it.',
  },
  waiting: {
    title: 'Waiting on applicant',
    about: 'The applicant has not finished the hosted flow, or is redoing a step you asked for.',
    emptyTitle: 'No one to wait on',
    emptyAbout: 'Cases wait here while the applicant finishes the hosted flow or redoes a step.',
  },
  high_risk: {
    title: 'High risk',
    about: 'Open cases the checks scored high risk, whatever stage they are at.',
    emptyTitle: 'No open high-risk cases',
    emptyAbout: 'A case shows here while it is open, if its checks scored it high risk.',
  },
};

const ALL = {
  title: 'Verification cases',
  about: 'Every case in this workspace, the most recently changed first.',
  emptyTitle: 'No verifications yet',
  emptyAbout: 'Start a KYC or KYB verification to get a link for the applicant.',
};

export function CasesPage({ me }: { me: MePayload }) {
  const [params, setParams] = useSearchParams();
  const readiness = useReadiness();
  const canManage = isAdminRole(me.user.role);
  const queue = params.get('queue') ?? '';
  // One person's or business's cases, opened from the directory. The URL carries the id, never the name.
  const subjectId = params.get('subject') ?? '';
  const copy = QUEUES[queue] ?? ALL;
  const [query, setQuery] = useState(params.get('q') ?? '');
  const search = useDebouncedValue(query.trim(), 250);
  const [typeFilter, setTypeFilter] = useState<SubjectFilter>('');
  const [modalOpen, setModalOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const fetchPage = useCallback(
    (cursor?: string) => {
      const qs = new URLSearchParams();
      if (queue) qs.set('queue', queue);
      if (typeFilter) qs.set('subjectType', typeFilter);
      if (subjectId) qs.set('subjectId', subjectId);
      if (search) qs.set('q', search);
      if (cursor) qs.set('cursor', cursor);
      return apiFetch<CaseListPage>(`/api/v1/cases?${qs.toString()}`).then((page): Page<CaseListItem> => ({
        items: page.cases,
        nextCursor: page.nextCursor,
      }));
    },
    [queue, typeFilter, search, subjectId],
  );

  const list = usePagedList(`${queue}|${typeFilter}|${search}|${subjectId}`, fetchPage);
  const { current, shown, refreshing, refreshFirstPage } = list;

  // J and K move between cases, Enter opens one, / jumps to the search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modalOpen || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return;
      if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (e.key !== 'j' && e.key !== 'k') return;
      const rows = [...document.querySelectorAll<HTMLAnchorElement>('[data-queue-row]')];
      if (rows.length === 0) return;
      e.preventDefault();
      const at = rows.findIndex((row) => row === document.activeElement);
      const to = at === -1 ? 0 : e.key === 'j' ? Math.min(at + 1, rows.length - 1) : Math.max(at - 1, 0);
      rows[to]?.focus();
      rows[to]?.closest('tr')?.scrollIntoView({ block: 'nearest' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modalOpen]);

  const checking = shown?.items.some((c) => c.state === 'investigating') ?? false;
  const live = shown !== null && shown.pages === 1 && !refreshing;

  // The first page stays current by itself, so a case that finishes its checks shows up without a
  // reload. Once the reviewer has loaded more pages, the list holds still under them.
  useLiveRefresh(refreshFirstPage, { busy: checking, enabled: live });
  const filtered = Boolean(search) || typeFilter !== '' || subjectId !== '';
  const subjectName = shown?.items.find((c) => c.subject.id === subjectId)?.subject.displayName;
  const showEverySubject = () =>
    setParams((p) => {
      p.delete('subject');
      return p;
    });

  return (
    <div className="p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="heading-balance text-[20px] font-semibold tracking-tight text-ink-950">
            {copy.title}
          </h1>
          <p className="mt-0.5 text-[13px] text-ink-500">{copy.about}</p>
        </div>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          data-testid="new-case-button"
          className="btn-press flex items-center gap-1.5 rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white hover:bg-ink-800"
        >
          <Plus size={15} strokeWidth={2} /> New verification
        </button>
      </div>

      {readiness && <SetupCard checks={readiness} canManage={canManage} />}

      <div className="mt-5 flex flex-wrap items-center gap-2.5">
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="Name, reference or company number"
          label="Search cases"
          testIdPrefix="cases"
          inputRef={searchRef}
          shortcutHint
        />
        <div className="flex rounded-xl border border-border bg-white p-0.5 text-[12.5px]">
          {(['', 'person', 'business'] as const).map((t) => (
            <button
              key={t || 'all'}
              type="button"
              data-testid={`filter-type-${t || 'all'}`}
              aria-pressed={typeFilter === t}
              onClick={() => setTypeFilter(t)}
              className={`rounded-lg px-3 py-1 font-medium transition-colors ${
                typeFilter === t ? 'bg-ink-950 text-white' : 'text-ink-600 hover:text-ink-950'
              }`}
            >
              {t === '' ? 'All' : t === 'person' ? 'KYC' : 'KYB'}
            </button>
          ))}
        </div>
        {subjectId && (
          <span
            className="fade-in flex items-center gap-1 rounded-xl border border-ink-950/15 bg-ink-50 py-1 pr-1 pl-3 text-[12.5px] text-ink-700"
            data-testid="cases-subject-filter"
          >
            {subjectName ? (
              <>
                Cases for <span className="font-medium text-ink-950">{subjectName}</span>
              </>
            ) : (
              'One person or business'
            )}
            <button
              type="button"
              onClick={showEverySubject}
              aria-label="Show every case"
              title="Show every case"
              data-testid="cases-clear-subject"
              className="rounded-lg p-1 text-ink-500 transition-colors hover:bg-ink-100 hover:text-ink-800"
            >
              <X size={13} />
            </button>
          </span>
        )}
      </div>

      <div
        className="surface-card mt-5 overflow-hidden"
        data-testid="cases-table"
        aria-busy={refreshing || !current}
      >
        {current && !current.ok ? (
          <div className="p-12 text-center" data-testid="cases-load-error">
            <AlertCircle size={20} className="mx-auto text-declined" />
            <p className="mt-2 font-medium text-ink-900">The cases did not load</p>
            <p className="mt-1 text-[13px] text-ink-500">Check the connection and try again.</p>
            <button
              type="button"
              onClick={list.reload}
              data-testid="cases-retry"
              className="btn-press mt-4 rounded-xl border border-border px-4 py-2 text-[13px] font-medium text-ink-800 hover:bg-ink-50"
            >
              Try again
            </button>
          </div>
        ) : shown && shown.items.length === 0 && !refreshing ? (
          <div className="p-12 text-center" data-testid="cases-empty">
            {filtered ? (
              <>
                <p className="font-medium text-ink-900">
                  No cases match{search ? ` “${search}”` : ' this filter'}
                </p>
                <p className="mt-1 text-[13px] text-ink-500">
                  Search looks at names, references, company numbers and countries.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setTypeFilter('');
                    showEverySubject();
                  }}
                  data-testid="cases-reset-filters"
                  className="btn-press mt-4 rounded-xl border border-border px-4 py-2 text-[13px] font-medium text-ink-800 hover:bg-ink-50"
                >
                  Clear the search
                </button>
              </>
            ) : (
              <>
                <p className="font-medium text-ink-900">{copy.emptyTitle}</p>
                <p className="mx-auto mt-1 max-w-md text-[13px] text-ink-500">{copy.emptyAbout}</p>
                <button
                  type="button"
                  onClick={() => setModalOpen(true)}
                  data-testid="empty-new-case-button"
                  className="btn-press mt-4 inline-flex items-center gap-1.5 rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white hover:bg-ink-800"
                >
                  <Plus size={14} /> New verification
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="hidden sm:table-header-group">
                <tr className="border-b border-border bg-ink-50/60 font-mono text-[10.5px] tracking-wider text-ink-500 uppercase">
                  {QUEUE_COLUMNS.map((column) => (
                    <th key={column.label} className={`px-4 py-2.5 font-medium ${column.className}`}>
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody
                className={`divide-y divide-border transition-opacity duration-150 ${refreshing ? 'opacity-50' : ''}`}
              >
                {shown ? shown.items.map((item) => <CaseRow key={item.id} item={item} />) : <SkeletonRows />}
              </tbody>
            </table>
            {shown && (
              <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-2.5">
                <p className="hidden text-[11.5px] text-ink-500 lg:block">
                  <kbd className="font-mono">J</kbd> <kbd className="font-mono">K</kbd> to move,{' '}
                  <kbd className="font-mono">Enter</kbd> to open
                </p>
                {shown.nextCursor ? (
                  <button
                    type="button"
                    onClick={() => void list.loadMore()}
                    disabled={list.more === 'loading' || refreshing}
                    data-testid="cases-load-more"
                    className="btn-press mx-auto rounded-xl px-4 py-1.5 text-[13px] font-medium text-ink-700 transition-colors hover:bg-ink-50 disabled:opacity-60 lg:mx-0"
                  >
                    {list.more === 'loading'
                      ? 'Loading…'
                      : list.more === 'failed'
                        ? 'Couldn’t load more cases. Try again'
                        : 'Show more cases'}
                  </button>
                ) : (
                  <p className="mx-auto text-[11.5px] text-ink-500 lg:mx-0">
                    {plural(shown.items.length, 'case', 'cases')}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {modalOpen && (
        <NewCaseModal
          onClose={() => setModalOpen(false)}
          onCreated={list.reload}
          readiness={readiness}
          canManage={canManage}
        />
      )}
    </div>
  );
}
