import type { CaseListItem, CaseListPage } from '@openkyc/core';
import { Inbox, Plus, SearchX, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { isAdminRole } from '@openkyc/core/browser';
import type { MePayload } from '../components/AppShell.tsx';
import { NewCaseModal } from '../components/NewCaseModal.tsx';
import { SearchField } from '../components/SearchField.tsx';
import { SetupCard } from '../components/setup/SetupCard.tsx';
import { EmptyState, LoadError } from '../components/States.tsx';
import { CaseRow, QUEUE_COLUMNS, SkeletonRows } from '../components/queue/CaseRow.tsx';
import { ALL, filteredEmptyCopy, QUEUES } from '../components/queue/queue-copy.ts';
import { apiFetch } from '../lib/api.ts';
import { plural } from '../lib/text.ts';
import { useLiveRefresh } from '../lib/use-live-refresh.ts';
import { usePagedList, type Page } from '../lib/use-paged-list.ts';
import { useReadiness } from '../lib/use-readiness.ts';
import { useUrlSearch } from '../lib/use-url-search.ts';

const SUBJECT_FILTERS = [
  { value: '', label: 'All', name: 'every case' },
  { value: 'person', label: 'KYC', name: 'people' },
  { value: 'business', label: 'KYB', name: 'businesses' },
] as const;
type SubjectFilter = (typeof SUBJECT_FILTERS)[number]['value'];

const PRIMARY_BUTTON =
  'btn-press inline-flex items-center gap-1.5 rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white hover:bg-ink-800';
const QUIET_BUTTON =
  'btn-press rounded-xl border border-border bg-white px-4 py-2 text-[13px] font-medium text-ink-800 hover:bg-ink-50';

export function CasesPage({ me }: { me: MePayload }) {
  const [params, setParams] = useSearchParams();
  const { checks: readiness, refresh: refreshReadiness } = useReadiness();
  const canManage = isAdminRole(me.user.role);
  const queue = params.get('queue') ?? '';
  // One person's or business's cases, opened from the directory. The URL carries the id, never the name.
  const subjectId = params.get('subject') ?? '';
  const copy = QUEUES[queue] ?? ALL;
  // The search and the KYC/KYB choice live in the address, so a reload, a link and Back keep them.
  const { text: query, search, setText: setQuery } = useUrlSearch();
  const typeFilter: SubjectFilter =
    SUBJECT_FILTERS.find((f) => f.value !== '' && f.value === params.get('type'))?.value ?? '';
  const narrow = (change: (next: URLSearchParams) => void, replace = true) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        change(next);
        return next;
      },
      { replace },
    );
  const setTypeFilter = (type: SubjectFilter) =>
    narrow((next) => (type ? next.set('type', type) : next.delete('type')));
  const [modalOpen, setModalOpen] = useState(false);
  // The dialog warns from the workspace's setup as it is now, not as it was when the page opened.
  const openNewCase = () => {
    refreshReadiness();
    setModalOpen(true);
  };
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
  const live = shown !== null && shown.pages === 1 && !refreshing && list.more !== 'loading';
  // A list with no rows that is being read again is not known to be empty.
  const unknown = !shown || (refreshing && shown.items.length === 0);

  // The first page stays current by itself, so a case that finishes its checks shows up without a
  // reload. Once the reviewer has loaded more pages, the list holds still under them.
  useLiveRefresh(refreshFirstPage, { busy: checking, enabled: live });
  const filtered = Boolean(search) || typeFilter !== '' || subjectId !== '';
  const subjectName = shown?.items.find((c) => c.subject.id === subjectId)?.subject.displayName;
  // Leaving one person's cases is a step Back can undo; narrowing a list is not.
  const showEverySubject = () => narrow((next) => next.delete('subject'), false);
  const clearFilters = () => narrow((next) => ['q', 'type', 'subject'].forEach((name) => next.delete(name)));
  const nothingMatches = filteredEmptyCopy({
    search,
    type: typeFilter,
    oneSubject: subjectId !== '',
    queue: queue ? copy.title : undefined,
  });

  return (
    // Whether the setup has been read, so a test can tell no card from a card not yet decided.
    <div className="p-4 sm:p-6" data-testid="cases-page" data-readiness={readiness ? 'read' : 'reading'}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="heading-balance text-[20px] font-semibold tracking-tight text-ink-950">
            {copy.title}
          </h1>
          <p className="mt-0.5 text-[13px] text-ink-500">{copy.about}</p>
        </div>
        <button type="button" onClick={openNewCase} data-testid="new-case-button" className={PRIMARY_BUTTON}>
          <Plus size={15} strokeWidth={2} aria-hidden /> New verification
        </button>
      </div>

      {readiness && shown && (
        <SetupCard
          checks={readiness}
          canManage={canManage}
          startFolded={shown.items.length > 0 || filtered}
        />
      )}

      <div className="mt-5 flex flex-wrap items-center gap-2.5">
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="Name, case reference or company number"
          label="Search cases"
          testIdPrefix="cases"
          inputRef={searchRef}
          shortcutHint
        />
        <div
          className="flex rounded-xl border border-border bg-white p-0.5 text-[12.5px]"
          role="group"
          aria-label="Show cases for"
        >
          {SUBJECT_FILTERS.map((f) => (
            <button
              key={f.value || 'all'}
              type="button"
              data-testid={`filter-type-${f.value || 'all'}`}
              aria-pressed={typeFilter === f.value}
              title={`Show ${f.name}`}
              onClick={() => setTypeFilter(f.value)}
              className={`btn-press rounded-lg px-3 py-1.5 font-medium transition-colors ${
                typeFilter === f.value
                  ? 'bg-ink-950 text-white'
                  : 'text-ink-600 hover:bg-ink-50 hover:text-ink-950'
              }`}
            >
              {f.label}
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
              <X size={13} aria-hidden />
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
          <LoadError what="The cases" onRetry={list.reload} testId="cases-load-error" />
        ) : shown && shown.items.length === 0 && !refreshing ? (
          filtered ? (
            <EmptyState
              icon={SearchX}
              title={nothingMatches.title}
              testId="cases-empty"
              action={
                <button
                  type="button"
                  onClick={clearFilters}
                  data-testid="cases-reset-filters"
                  className={QUIET_BUTTON}
                >
                  {nothingMatches.clear}
                </button>
              }
            >
              {nothingMatches.about}
            </EmptyState>
          ) : (
            <EmptyState
              icon={Inbox}
              title={copy.emptyTitle}
              testId="cases-empty"
              action={
                queue ? (
                  <Link to="/cases" data-testid="empty-all-cases-link" className={QUIET_BUTTON}>
                    See every case
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={openNewCase}
                    data-testid="empty-new-case-button"
                    className={PRIMARY_BUTTON}
                  >
                    <Plus size={14} aria-hidden /> New verification
                  </button>
                )
              }
            >
              {copy.emptyAbout}
            </EmptyState>
          )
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
                className={`divide-y divide-border transition-opacity duration-150 ${refreshing && !unknown ? 'opacity-50' : ''}`}
              >
                {unknown ? (
                  <SkeletonRows />
                ) : (
                  shown.items.map((item) => <CaseRow key={item.id} item={item} />)
                )}
              </tbody>
            </table>
            {shown && !unknown && (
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
                  <p className="mx-auto text-[11.5px] text-ink-500 lg:mx-0" data-testid="cases-count">
                    {plural(shown.items.length, 'case', 'cases')}
                    {search ? ` matching “${search}”` : ''}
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
