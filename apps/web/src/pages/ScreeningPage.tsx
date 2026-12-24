import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ArrowRight, ShieldAlert, ShieldCheck } from 'lucide-react';
import type {
  SanctionsListsResponse,
  ScreeningQueueItem,
  ScreeningQueuePage,
  ScreeningView,
} from '@openkyc/core/browser';
import {
  LikelyNotAMatch,
  listCategoryLabel,
  MatchStatusChip,
  subjectRoleLabel,
} from '../components/screening/match-status.tsx';
import { EmptyState, LoadError } from '../components/States.tsx';
import { apiFetch } from '../lib/api.ts';
import { plural } from '../lib/text.ts';
import { formatMoment, timeAgo } from '../lib/time.ts';
import { usePagedList, type Page } from '../lib/use-paged-list.ts';

const VIEWS: Record<ScreeningView, { tab: string; emptyTitle: string; emptyAbout: string }> = {
  open: {
    tab: 'Ready to resolve',
    emptyTitle: 'No matches ready to resolve',
    emptyAbout:
      'This view shows possible matches while a case is ready for review or under review. Other unresolved matches remain on their case pages.',
  },
  resolved: {
    tab: 'Resolved',
    emptyTitle: 'Nothing resolved yet',
    emptyAbout: 'A match moves here once someone marks it as not a match or confirms it, with their reason.',
  },
};

function MatchRow({ match }: { match: ScreeningQueueItem }) {
  const when = match.resolvedAt ?? match.createdAt;
  return (
    <Link
      to={`/cases/${match.caseId}#section-screening`}
      data-testid={`screening-match-${match.id}`}
      className="group flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3.5 transition-colors hover:bg-ink-50/70 focus-visible:bg-ink-50/70 sm:flex-nowrap sm:items-center"
    >
      <div className="min-w-0 flex-1 basis-full sm:basis-auto">
        <p className="flex flex-wrap items-baseline gap-x-2 text-[13.5px]">
          <span className="min-w-0 font-medium break-words text-ink-950">{match.subjectName}</span>
          {match.subjectRole && (
            <span className="text-[12px] text-ink-500">{subjectRoleLabel(match.subjectRole)}</span>
          )}
        </p>
        <p className="mt-0.5 text-[12.5px] break-words text-ink-600">
          close to <span className="text-ink-900">{match.matchedName}</span> on {match.listName} ·{' '}
          {listCategoryLabel(match.listCategory)}
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-ink-500">
          <span className="font-mono text-brand">{match.caseReference}</span>
          <span aria-hidden>·</span>
          <span className="font-mono tabular">name match {Math.round(match.matchScore * 100)}%</span>
          {match.likelyNotAMatch !== null && <LikelyNotAMatch probability={match.likelyNotAMatch} />}
        </p>
      </div>
      <div className="flex items-center gap-3 sm:flex-col sm:items-end sm:gap-1">
        <MatchStatusChip status={match.status} />
        <time className="text-[11.5px] text-ink-500 tabular" dateTime={when} title={formatMoment(when)}>
          {match.resolvedAt ? 'resolved ' : 'found '}
          {timeAgo(when)}
        </time>
      </div>
      <ArrowRight
        size={15}
        aria-hidden
        className="hidden shrink-0 text-ink-500 transition-transform group-hover:translate-x-0.5 group-hover:text-ink-800 sm:block"
      />
    </Link>
  );
}

function SkeletonMatches() {
  return (
    <div aria-hidden className="divide-y divide-border">
      {Array.from({ length: 5 }, (_, i) => `skeleton-${i}`).map((key) => (
        <div key={key} className="flex items-center gap-4 px-4 py-4">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="h-3 w-40 max-w-full animate-pulse rounded bg-ink-100" />
            <div className="h-2.5 w-64 max-w-full animate-pulse rounded bg-ink-100/70" />
          </div>
          <div className="h-5 w-24 animate-pulse rounded-full bg-ink-100" />
        </div>
      ))}
    </div>
  );
}

export function ScreeningPage() {
  const [params, setParams] = useSearchParams();
  const view: ScreeningView = params.get('view') === 'resolved' ? 'resolved' : 'open';
  const copy = VIEWS[view];
  const [counts, setCounts] = useState<ScreeningQueuePage['counts'] | null>(null);
  // With no list to screen against, an empty queue says nothing about anyone.
  const [nothingToScreen, setNothingToScreen] = useState(false);
  useEffect(() => {
    apiFetch<SanctionsListsResponse>('/api/v1/sanctions/lists').then(
      (r) => setNothingToScreen(r.screenedWith === 'lists' && r.lists.length === 0),
      () => undefined,
    );
  }, []);

  const fetchPage = useCallback(
    async (cursor?: string): Promise<Page<ScreeningQueueItem>> => {
      const qs = new URLSearchParams({ view });
      if (cursor) qs.set('cursor', cursor);
      const page = await apiFetch<ScreeningQueuePage>(`/api/v1/screening?${qs.toString()}`);
      setCounts(page.counts);
      return { items: page.matches, nextCursor: page.nextCursor };
    },
    [view],
  );
  const list = usePagedList(view, fetchPage);
  const { current, shown, refreshing } = list;
  const failed = current?.ok === false;
  // A view with nothing in it that is being read again is not known to be empty.
  const unknown = !shown || (refreshing && shown.items.length === 0);
  const other: ScreeningView = view === 'open' ? 'resolved' : 'open';
  const show = (next: ScreeningView) => setParams(next === 'open' ? {} : { view: next });

  return (
    <div className="p-4 sm:p-6" data-testid="screening-queue-page">
      <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">Screening matches</h1>
      <p className="mt-0.5 max-w-2xl text-[13px] text-ink-500">
        Possible sanctions, PEP and watch-list matches. Review each open match before approving its case.
      </p>

      <div
        className="mt-5 inline-flex rounded-xl border border-border bg-white p-0.5 text-[12.5px]"
        role="group"
        aria-label="Which matches"
      >
        {(['open', 'resolved'] as const).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => show(v)}
            aria-pressed={view === v}
            data-testid={`screening-view-${v}`}
            className={`btn-press flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
              view === v ? 'bg-ink-950 text-white' : 'text-ink-600 hover:bg-ink-50 hover:text-ink-950'
            }`}
          >
            {VIEWS[v].tab}
            {counts && (
              <span className={`tabular ${view === v ? 'text-white/70' : 'text-ink-500'}`}>{counts[v]}</span>
            )}
          </button>
        ))}
      </div>

      <div
        className={`surface-card mt-3 overflow-hidden transition-opacity ${refreshing && !unknown ? 'opacity-60' : ''}`}
        aria-busy={refreshing || !current}
        data-testid="screening-list"
      >
        {failed ? (
          <LoadError what="The matches" onRetry={list.reload} testId="screening-load-error" />
        ) : unknown ? (
          <SkeletonMatches />
        ) : shown.items.length === 0 ? (
          view === 'open' && nothingToScreen ? (
            <EmptyState
              icon={ShieldAlert}
              title="Nothing to screen against yet"
              testId="screening-no-lists"
              action={
                <Link
                  to="/lists"
                  data-testid="screening-import-list"
                  className="btn-press rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white hover:bg-ink-800"
                >
                  Import a list
                </Link>
              }
            >
              Screening checks every case&rsquo;s names against the sanctions, PEP and watch lists you import.
              There are none yet, so screening cannot run, and each case&rsquo;s sanctions check waits for a
              person instead of passing.
            </EmptyState>
          ) : (
            <EmptyState
              icon={ShieldCheck}
              title={copy.emptyTitle}
              testId="screening-empty"
              action={
                counts && counts[other] > 0 ? (
                  <button
                    type="button"
                    onClick={() => show(other)}
                    data-testid="screening-show-other"
                    className="btn-press rounded-xl border border-border bg-white px-4 py-2 text-[13px] font-medium text-ink-900 hover:bg-ink-50"
                  >
                    {other === 'resolved' ? 'See resolved matches' : 'See matches ready to resolve'}
                  </button>
                ) : undefined
              }
            >
              {copy.emptyAbout}
            </EmptyState>
          )
        ) : (
          <>
            <div className="divide-y divide-border">
              {shown.items.map((match) => (
                <MatchRow key={match.id} match={match} />
              ))}
            </div>
            <div className="flex items-center justify-center border-t border-border px-4 py-2.5">
              {shown.nextCursor ? (
                <button
                  type="button"
                  onClick={() => void list.loadMore()}
                  disabled={list.more === 'loading' || refreshing}
                  data-testid="screening-load-more"
                  className="btn-press rounded-xl px-4 py-1.5 text-[13px] font-medium text-ink-700 transition-colors hover:bg-ink-50 disabled:opacity-60"
                >
                  {list.more === 'loading'
                    ? 'Loading…'
                    : list.more === 'failed'
                      ? 'Couldn’t load more matches. Try again'
                      : 'Show more matches'}
                </button>
              ) : (
                <p className="text-[11.5px] text-ink-500" data-testid="screening-count">
                  {plural(shown.items.length, 'match', 'matches')}
                </p>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
