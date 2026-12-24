import { Fragment, useCallback, useState, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { Link, useNavigate } from 'react-router';
import { Building2, CheckCircle2, SearchX, UserRound } from 'lucide-react';
import {
  isAdminRole,
  type EraseSubjectResponse,
  type SubjectListItem,
  type SubjectListPage,
  type SubjectType,
} from '@openkyc/core/browser';
import { hasPassword, type MePayload } from '../components/AppShell.tsx';
import { EraseSubjectForm } from '../components/EraseSubject.tsx';
import { SearchField } from '../components/SearchField.tsx';
import { EmptyState, LoadError } from '../components/States.tsx';
import { apiFetch } from '../lib/api.ts';
import { plural } from '../lib/text.ts';
import { formatLocalDay, formatMoment } from '../lib/time.ts';
import { usePagedList, type Page } from '../lib/use-paged-list.ts';
import { useUrlSearch } from '../lib/use-url-search.ts';

const COPY = {
  person: {
    title: 'People',
    noun: 'people',
    one: 'person',
    Icon: UserRound,
    search: 'Name, country code or your reference',
  },
  business: {
    title: 'Businesses',
    noun: 'businesses',
    one: 'business',
    Icon: Building2,
    search: 'Name, company number or LEI',
  },
} as const;

export function SubjectsDirectoryPage({ kind, me }: { kind: SubjectType; me: MePayload }) {
  const copy = COPY[kind];
  // The search lives in the address, so a reload, a link and Back keep it.
  const { text: query, search, setText: setQuery } = useUrlSearch();
  const navigate = useNavigate();
  const [erasingId, setErasingId] = useState<string | null>(null);
  const [lastErased, setLastErased] = useState<(EraseSubjectResponse & { name: string }) | null>(null);
  const [identityConfirmed, setIdentityConfirmed] = useState(me.security.stepUpActive);
  const canErase = isAdminRole(me.user.role);
  const withPassword = hasPassword(me);

  const fetchPage = useCallback(
    (cursor?: string) => {
      const qs = new URLSearchParams({ kind });
      if (search) qs.set('q', search);
      if (cursor) qs.set('cursor', cursor);
      return apiFetch<SubjectListPage>(`/api/v1/subjects?${qs.toString()}`).then(
        (page): Page<SubjectListItem> => ({ items: page.subjects, nextCursor: page.nextCursor }),
      );
    },
    [kind, search],
  );
  // The route keys the page by kind, so People and Businesses never share a list.
  const list = usePagedList(search, fetchPage);
  const { current, shown, refreshing } = list;
  const failed = current?.ok === false;
  // A list with no rows that is being read again is not known to be empty.
  const unknown = !shown || (refreshing && shown.items.length === 0);

  /** Closes the erase form and puts the focus where the form's row can be acted on again. */
  const closeErase = (focusTestId: string) => {
    flushSync(() => setErasingId(null));
    document.querySelector<HTMLElement>(`[data-testid="${focusTestId}"]`)?.focus();
  };

  // The whole row opens the cases; the name is the link keyboards reach.
  const openCases = (event: MouseEvent, href: string) => {
    if ((event.target as HTMLElement).closest('a, button') || window.getSelection()?.toString()) return;
    if (event.metaKey || event.ctrlKey) window.open(href, '_blank', 'noopener');
    else void navigate(href);
  };

  /** Marks a row erased where it stands, so whoever is paging keeps their place. */
  const markErased = (id: string) =>
    list.update((rows) =>
      rows.map((r) => (r.id === id ? { ...r, erasedAt: new Date().toISOString(), openCaseCount: 0 } : r)),
    );

  const columns = canErase ? 5 : 4;

  return (
    <div className="p-4 sm:p-6" data-testid={`directory-${kind}`}>
      <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">{copy.title}</h1>
      <p className="mt-0.5 text-[13px] text-ink-500">
        {kind === 'person' ? 'Everyone' : 'Every business'} a case has been opened for in this workspace,
        newest first.
      </p>

      {lastErased && (
        <div
          className="fade-in mt-4 flex items-center gap-2 rounded-xl bg-approved-soft px-4 py-2.5 text-[13px] text-approved"
          role="status"
          tabIndex={-1}
          data-testid="erase-success"
        >
          <CheckCircle2 size={15} className="shrink-0" aria-hidden />
          <span>
            Erased {lastErased.name}’s data from {plural(lastErased.caseCount, 'case', 'cases')}
            {lastErased.fileCount > 0 && `, including ${plural(lastErased.fileCount, 'file', 'files')}`}. The
            audit log records it.
          </span>
        </div>
      )}

      <div className="mt-5 flex">
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder={copy.search}
          label={`Search ${copy.noun}`}
          testIdPrefix="directory"
        />
      </div>

      <div
        className={`surface-card mt-3 overflow-x-auto transition-opacity ${refreshing && !unknown ? 'opacity-60' : ''}`}
        aria-busy={refreshing || !current}
        data-testid="directory-list"
      >
        {!failed && unknown && (
          <div className="divide-y divide-border" data-testid="directory-loading">
            <span className="sr-only">Loading {copy.noun}</span>
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-center gap-4 px-4 py-3.5" aria-hidden>
                <div className="h-3.5 w-40 max-w-[50%] animate-pulse rounded bg-ink-100" />
                <div className="h-3.5 w-16 animate-pulse rounded bg-ink-100/70" />
                <div className="ml-auto h-3.5 w-20 animate-pulse rounded bg-ink-100/70" />
              </div>
            ))}
          </div>
        )}

        {failed && <LoadError what={`The ${copy.noun}`} onRetry={list.reload} testId="directory-error" />}

        {!failed && !unknown && shown.items.length === 0 && search !== '' && (
          <EmptyState
            icon={SearchX}
            title={`No ${copy.noun} match “${search}”`}
            testId="directory-no-match"
            action={
              <button
                type="button"
                onClick={() => setQuery('')}
                data-testid="directory-clear-search-empty"
                className="btn-press rounded-xl border border-border bg-white px-4 py-2 text-[13px] font-medium text-ink-900 hover:bg-ink-50"
              >
                Clear the search
              </button>
            }
          >
            The search looks at names, {kind === 'business' ? 'company numbers, LEIs' : 'country codes'} and
            your own references.
          </EmptyState>
        )}

        {!failed && !unknown && shown.items.length === 0 && search === '' && (
          <EmptyState
            icon={copy.Icon}
            title={`No ${copy.noun} yet`}
            testId="directory-empty"
            action={
              <Link
                to="/cases"
                data-testid="directory-go-to-cases"
                className="btn-press rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white hover:bg-ink-800"
              >
                Go to cases
              </Link>
            }
          >
            A {copy.one} appears here when a case is opened for them, from the API or from Cases. From here
            you open their cases{canErase ? ' or erase their data' : ''}.
          </EmptyState>
        )}

        {!failed && !unknown && shown.items.length > 0 && (
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-border bg-ink-50/60 font-mono text-[10.5px] tracking-wider text-ink-500 uppercase">
                <th className="px-4 py-2.5 font-medium">Name</th>
                <th className="hidden px-4 py-2.5 font-medium sm:table-cell">
                  {kind === 'business' ? 'Company no. or LEI' : 'Country'}
                </th>
                <th className="px-4 py-2.5 font-medium">Cases</th>
                <th className="hidden px-4 py-2.5 text-right font-medium sm:table-cell">Added</th>
                {canErase && (
                  <th className="px-4 py-2.5">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {shown.items.map((s) => {
                const casesHref = `/cases?subject=${encodeURIComponent(s.id)}`;
                return (
                  <Fragment key={s.id}>
                    <tr
                      onClick={(e) => openCases(e, casesHref)}
                      className="group cursor-pointer transition-colors focus-within:bg-ink-50 hover:bg-ink-50/70"
                      data-testid={`subject-row-${s.id}`}
                    >
                      <td className="px-4 py-3">
                        <span className="flex items-start gap-2.5">
                          <copy.Icon size={15} className="mt-0.5 shrink-0 text-ink-500" aria-hidden />
                          <Link
                            to={casesHref}
                            data-testid={`subject-cases-${s.id}`}
                            title={`See ${s.caseCount === 1 ? 'the case' : `the ${s.caseCount} cases`}`}
                            className="line-clamp-3 min-w-0 rounded-sm break-words underline-offset-4 group-hover:underline focus-visible:underline"
                          >
                            {s.erasedAt ? (
                              <span className="text-ink-500 italic" data-testid="subject-erased">
                                Erased {formatLocalDay(s.erasedAt)}
                              </span>
                            ) : (
                              <span className="font-medium text-ink-950">{s.displayName}</span>
                            )}
                          </Link>
                        </span>
                      </td>
                      <td className="hidden px-4 py-3 font-mono text-[12px] text-ink-600 sm:table-cell">
                        {(kind === 'business' ? (s.registrationNumber ?? s.lei) : s.jurisdiction) ?? '—'}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-ink-700 tabular">
                        {s.openCaseCount === 0 ? (
                          s.caseCount
                        ) : (
                          <>
                            {s.openCaseCount < s.caseCount && `${s.caseCount} · `}
                            <span className="text-review">{s.openCaseCount} open</span>
                          </>
                        )}
                      </td>
                      <td
                        className="hidden px-4 py-3 text-right text-[12px] whitespace-nowrap text-ink-500 tabular sm:table-cell"
                        title={formatMoment(s.createdAt)}
                      >
                        {formatLocalDay(s.createdAt)}
                      </td>
                      {canErase && (
                        <td className="px-4 py-3 text-right">
                          {!s.erasedAt && erasingId !== s.id && (
                            <button
                              type="button"
                              onClick={() => setErasingId(s.id)}
                              data-testid={`erase-subject-${s.id}`}
                              aria-label={`Erase data for ${s.displayName}`}
                              className="btn-press rounded-lg px-2.5 py-1 text-[12px] font-medium whitespace-nowrap text-ink-600 transition-colors hover:bg-declined-soft hover:text-declined"
                            >
                              Erase data
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                    {erasingId === s.id && (
                      <tr>
                        <td colSpan={columns} className="bg-declined-soft/40 px-4 py-4">
                          <EraseSubjectForm
                            subject={s}
                            identityConfirmed={identityConfirmed}
                            hasPassword={withPassword}
                            onIdentityChange={setIdentityConfirmed}
                            onCancel={() => closeErase(`erase-subject-${s.id}`)}
                            onErased={(erased) => {
                              flushSync(() => {
                                setLastErased({ ...erased, name: s.displayName });
                                markErased(s.id);
                              });
                              closeErase('erase-success');
                            }}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
        {!failed && !unknown && shown.items.length > 0 && (
          <div className="flex items-center justify-center border-t border-border px-4 py-2.5">
            {shown.nextCursor ? (
              <button
                type="button"
                onClick={() => void list.loadMore()}
                disabled={list.more === 'loading' || refreshing}
                data-testid="directory-load-more"
                className="btn-press rounded-xl px-4 py-1.5 text-[13px] font-medium text-ink-700 transition-colors hover:bg-ink-50 disabled:opacity-60"
              >
                {list.more === 'loading'
                  ? 'Loading…'
                  : list.more === 'failed'
                    ? `Couldn’t load more ${copy.noun}. Try again`
                    : `Show more ${copy.noun}`}
              </button>
            ) : (
              <p className="text-[11.5px] text-ink-500" data-testid="directory-count">
                {plural(shown.items.length, copy.one, copy.noun)}
                {search && ` matching “${search}”`}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
