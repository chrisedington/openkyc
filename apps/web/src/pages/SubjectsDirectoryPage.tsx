import { Fragment, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Building2, CheckCircle2, RotateCw, SearchX, UserRound } from 'lucide-react';
import {
  ADMIN_ROLES,
  type EraseSubjectResponse,
  type SubjectListItem,
  type SubjectListPage,
  type SubjectType,
} from '@openkyc/core/browser';
import type { MePayload } from '../components/AppShell.tsx';
import { EraseSubjectForm } from '../components/EraseSubject.tsx';
import { SearchField } from '../components/SearchField.tsx';
import { apiFetch } from '../lib/api.ts';
import { plural } from '../lib/text.ts';
import { useDebouncedValue } from '../lib/use-debounced-value.ts';

type Outcome = { ok: true; rows: SubjectListItem[]; nextCursor: string | null } | { ok: false };

const COPY = {
  person: {
    title: 'People',
    noun: 'people',
    one: 'person',
    Icon: UserRound,
    search: 'Name, country or your reference',
  },
  business: {
    title: 'Businesses',
    noun: 'businesses',
    one: 'business',
    Icon: Building2,
    search: 'Name, company number or LEI',
  },
} as const;

const isAdminRole = (role: string) => (ADMIN_ROLES as readonly string[]).includes(role);

export function SubjectsDirectoryPage({ kind, me }: { kind: SubjectType; me: MePayload }) {
  const copy = COPY[kind];
  const [query, setQuery] = useState('');
  const search = useDebouncedValue(query.trim(), 250);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; outcome: Outcome } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const [erasingId, setErasingId] = useState<string | null>(null);
  const [lastErased, setLastErased] = useState<(EraseSubjectResponse & { name: string }) | null>(null);
  const [identityConfirmed, setIdentityConfirmed] = useState(me.security.stepUpActive);
  const canErase = isAdminRole(me.user.role);
  const hasPassword = me.security.methods.some((m) => m.providerId === 'credential');

  const fetchPage = useCallback(
    (cursor?: string) => {
      const qs = new URLSearchParams({ kind });
      if (search) qs.set('q', search);
      if (cursor) qs.set('cursor', cursor);
      return apiFetch<SubjectListPage>(`/api/v1/subjects?${qs.toString()}`);
    },
    [kind, search],
  );

  // The page is keyed by kind, so switching between people and businesses starts it afresh.
  const key = `${search}|${attempt}`;
  useEffect(() => {
    let active = true;
    fetchPage().then(
      (page) => {
        if (active)
          setResult({ key, outcome: { ok: true, rows: page.subjects, nextCursor: page.nextCursor } });
      },
      () => {
        if (active) setResult({ key, outcome: { ok: false } });
      },
    );
    return () => {
      active = false;
    };
  }, [fetchPage, key]);

  const loadMore = async (cursor: string) => {
    setLoadingMore(true);
    setMoreFailed(false);
    try {
      const page = await fetchPage(cursor);
      setResult((prev) =>
        prev?.outcome.ok
          ? {
              key: prev.key,
              outcome: {
                ok: true,
                rows: [...prev.outcome.rows, ...page.subjects],
                nextCursor: page.nextCursor,
              },
            }
          : prev,
      );
    } catch {
      setMoreFailed(true);
    } finally {
      setLoadingMore(false);
    }
  };

  /** Marks a row erased where it stands, so whoever is paging keeps their place. */
  const markErased = (id: string) =>
    setResult((prev) =>
      prev?.outcome.ok
        ? {
            key: prev.key,
            outcome: {
              ...prev.outcome,
              rows: prev.outcome.rows.map((r) =>
                r.id === id ? { ...r, erasedAt: new Date().toISOString(), openCaseCount: 0 } : r,
              ),
            },
          }
        : prev,
    );

  // While a new search runs, the last results stay on screen, dimmed.
  const outcome = result?.outcome ?? null;
  const refreshing = result !== null && result.key !== key;
  const columns = canErase ? 5 : 4;

  return (
    <div className="p-4 sm:p-6" data-testid={`directory-${kind}`}>
      <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">{copy.title}</h1>
      <p className="mt-0.5 text-[13px] text-ink-500">
        Everyone a case has been opened for in this workspace, newest first.
      </p>

      {lastErased && (
        <div
          className="fade-in mt-4 flex items-center gap-2 rounded-xl bg-approved-soft px-4 py-2.5 text-[13px] text-approved"
          role="status"
          data-testid="erase-success"
        >
          <CheckCircle2 size={15} className="shrink-0" />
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
        className={`surface-card mt-3 overflow-x-auto transition-opacity ${refreshing ? 'opacity-60' : ''}`}
        aria-busy={refreshing}
      >
        {outcome === null && (
          <div className="divide-y divide-border" aria-busy="true" data-testid="directory-loading">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-4 px-4 py-3.5">
                <div className="h-3.5 w-40 animate-pulse rounded bg-ink-100" />
                <div className="h-3.5 w-16 animate-pulse rounded bg-ink-100" />
                <div className="ml-auto h-3.5 w-20 animate-pulse rounded bg-ink-100" />
              </div>
            ))}
          </div>
        )}

        {outcome?.ok === false && (
          <div className="flex flex-col items-center gap-3 p-10 text-center" data-testid="directory-error">
            <p className="text-ink-600">The {copy.noun} could not be loaded.</p>
            <button
              type="button"
              onClick={() => {
                setResult(null);
                setAttempt((n) => n + 1);
              }}
              data-testid="directory-retry"
              className="btn-press inline-flex items-center gap-1.5 rounded-lg bg-ink-950 px-3 py-1.5 text-[12.5px] font-medium text-white"
            >
              <RotateCw size={13} /> Try again
            </button>
          </div>
        )}

        {outcome?.ok && outcome.rows.length === 0 && search !== '' && (
          <div
            className="flex flex-col items-center gap-2 px-6 py-12 text-center"
            data-testid="directory-no-match"
          >
            <SearchX size={22} className="text-ink-300" />
            <p className="font-medium text-ink-950">
              No {copy.noun} match “{search}”
            </p>
            <p className="max-w-sm text-[13px] text-ink-500">
              The search looks at names, {kind === 'business' ? 'company numbers, LEIs' : 'countries'} and
              your own references.
            </p>
            <button
              type="button"
              onClick={() => setQuery('')}
              data-testid="directory-clear-search-empty"
              className="btn-press mt-2 rounded-lg border border-border px-3 py-1.5 text-[12.5px] font-medium text-ink-900 hover:bg-ink-50"
            >
              Clear the search
            </button>
          </div>
        )}

        {outcome?.ok && outcome.rows.length === 0 && search === '' && (
          <div
            className="flex flex-col items-center gap-2 px-6 py-12 text-center"
            data-testid="directory-empty"
          >
            <copy.Icon size={22} className="text-ink-300" />
            <p className="font-medium text-ink-950">No {copy.noun} yet</p>
            <p className="max-w-sm text-[13px] text-ink-500">
              A {copy.one} appears here when a case is opened for them, from the API or from Cases.
            </p>
            <Link
              to="/cases"
              data-testid="directory-go-to-cases"
              className="btn-press mt-2 rounded-lg bg-ink-950 px-3 py-1.5 text-[12.5px] font-medium text-white"
            >
              Go to cases
            </Link>
          </div>
        )}

        {outcome?.ok && outcome.rows.length > 0 && (
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-border bg-ink-50/60 font-mono text-[10.5px] text-ink-400 uppercase">
                <th className="px-4 py-2.5">Name</th>
                <th className="hidden px-4 py-2.5 sm:table-cell">
                  {kind === 'business' ? 'Registration' : 'Jurisdiction'}
                </th>
                <th className="px-4 py-2.5">Cases</th>
                <th className="hidden px-4 py-2.5 text-right sm:table-cell">Created</th>
                {canErase && (
                  <th className="px-4 py-2.5">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {outcome.rows.map((s) => (
                <Fragment key={s.id}>
                  <tr className="hover:bg-ink-50/60" data-testid={`subject-row-${s.id}`}>
                    <td className="px-4 py-3">
                      <span className="flex items-center gap-2.5">
                        <copy.Icon size={15} className="shrink-0 text-ink-400" />
                        {s.erasedAt ? (
                          <span className="text-ink-400 italic" data-testid="subject-erased">
                            Erased {new Date(s.erasedAt).toLocaleDateString()}
                          </span>
                        ) : (
                          <span className="font-medium text-ink-950">{s.displayName}</span>
                        )}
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
                    <td className="hidden px-4 py-3 text-right font-mono text-[11.5px] text-ink-400 tabular sm:table-cell">
                      {new Date(s.createdAt).toLocaleDateString()}
                    </td>
                    {canErase && (
                      <td className="px-4 py-3 text-right">
                        {!s.erasedAt && erasingId !== s.id && (
                          <button
                            type="button"
                            onClick={() => setErasingId(s.id)}
                            data-testid={`erase-subject-${s.id}`}
                            className="btn-press rounded-lg px-2.5 py-1 text-[12px] font-medium whitespace-nowrap text-ink-500 hover:bg-declined-soft hover:text-declined"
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
                          hasPassword={hasPassword}
                          onIdentityChange={setIdentityConfirmed}
                          onCancel={() => setErasingId(null)}
                          onErased={(erased) => {
                            setErasingId(null);
                            setLastErased({ ...erased, name: s.displayName });
                            markErased(s.id);
                          }}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
        {outcome?.ok && outcome.rows.length > 0 && (
          <div className="flex items-center justify-center border-t border-border px-4 py-2.5">
            {outcome.nextCursor ? (
              <button
                type="button"
                onClick={() => outcome.nextCursor && void loadMore(outcome.nextCursor)}
                disabled={loadingMore}
                data-testid="directory-load-more"
                className="btn-press rounded-xl px-4 py-1.5 text-[13px] font-medium text-ink-700 transition-colors hover:bg-ink-50 disabled:opacity-60"
              >
                {loadingMore
                  ? 'Loading…'
                  : moreFailed
                    ? `Couldn’t load more ${copy.noun}. Try again`
                    : `Show more ${copy.noun}`}
              </button>
            ) : (
              <p className="text-[11.5px] text-ink-500" data-testid="directory-count">
                {plural(outcome.rows.length, copy.one, copy.noun)}
                {search && ` matching “${search}”`}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
