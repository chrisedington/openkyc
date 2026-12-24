import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { AlertTriangle, CheckCircle2, Info, Loader2, RotateCw, ShieldAlert } from 'lucide-react';
import { isAdminRole, type SanctionsListsResponse } from '@openkyc/core/browser';
import type { MePayload } from '../components/AppShell.tsx';
import { ImportListForm, type ImportListHandle } from '../components/lists/ImportListForm.tsx';
import { ListRow } from '../components/lists/ListRow.tsx';
import { plural } from '../lib/text.ts';
import { EmptyState, LoadError, SkeletonList } from '../components/States.tsx';
import { apiFetch } from '../lib/api.ts';

type Load =
  | { status: 'loading' }
  | { status: 'error' }
  // `stale`: a later read failed, so the rows are the last ones read and may be out of date.
  | { status: 'ready'; data: SanctionsListsResponse; stale: boolean };

export function ListsPage({ me }: { me: MePayload }) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [rereading, setRereading] = useState(false);
  // Counted, so removing a second list of the same name moves the keyboard to the notice again.
  const [removed, setRemoved] = useState<{ name: string; count: number } | null>(null);
  const form = useRef<ImportListHandle>(null);
  const removedNotice = useRef<HTMLParagraphElement>(null);
  const canManage = isAdminRole(me.user.role);

  // Each read takes the next number and only the latest may land, so a slow read started before an
  // import or a removal never puts back what that changed.
  const latest = useRef(0);
  const refresh = useCallback(() => {
    const request = ++latest.current;
    return apiFetch<SanctionsListsResponse>('/api/v1/sanctions/lists').then(
      (data) => {
        if (request === latest.current) setLoad({ status: 'ready', data, stale: false });
      },
      () => {
        if (request !== latest.current) return;
        // A read that fails after the lists were shown keeps them: the change that led to it went through.
        setLoad((was) => (was.status === 'ready' ? { ...was, stale: true } : { status: 'error' }));
      },
    );
  }, []);
  useEffect(() => {
    void refresh();
    return () => {
      latest.current += 1;
    };
  }, [refresh]);

  // The row that held the keyboard is gone, so it goes to what says so.
  const removedCount = removed?.count;
  useEffect(() => {
    if (removedCount !== undefined) removedNotice.current?.focus();
  }, [removedCount]);

  const lists = load.status === 'ready' ? load.data.lists : [];
  const screensWithLists = load.status === 'ready' && load.data.screenedWith === 'lists';
  const entries = lists.reduce((sum, list) => sum + list.people + list.businesses, 0);

  const readAgain = async () => {
    setRereading(true);
    await refresh();
    setRereading(false);
  };

  const onRemoved = (name: string) => {
    setLoad((was) =>
      was.status === 'ready'
        ? { ...was, data: { ...was.data, lists: was.data.lists.filter((l) => l.name !== name) } }
        : was,
    );
    setRemoved((was) => ({ name, count: (was?.count ?? 0) + 1 }));
    form.current?.forget(name);
    void refresh();
  };

  return (
    <div className="max-w-4xl space-y-4 p-4 sm:p-6" data-testid="lists-page">
      <div>
        <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">Screening lists</h1>
        <p className="mt-0.5 text-[13px] text-ink-500">
          The sanctions, PEP and watch lists every case is screened against. Each workspace has its own.
        </p>
      </div>

      {load.status === 'ready' && load.data.screenedWith === 'opensanctions' && (
        <p
          className="flex items-start gap-2 rounded-xl bg-brand/5 px-4 py-2.5 text-[12.5px] leading-relaxed text-ink-700"
          data-testid="lists-opensanctions-note"
        >
          <Info size={14} className="mt-0.5 shrink-0 text-brand" aria-hidden />
          <span>
            Screening uses OpenSanctions, turned on in{' '}
            <Link
              to="/providers"
              data-testid="lists-providers-link"
              className="rounded font-medium text-brand underline-offset-4 hover:underline"
            >
              Providers
            </Link>
            . The lists here are kept, and used again if it is turned off.
          </span>
        </p>
      )}

      {removed && (
        <p
          ref={removedNotice}
          tabIndex={-1}
          role="status"
          data-testid="list-removed-notice"
          className="fade-in flex items-start gap-2 rounded-xl bg-approved-soft px-4 py-2.5 text-[12.5px] leading-relaxed text-approved"
        >
          <CheckCircle2 size={14} className="mt-0.5 shrink-0" aria-hidden />
          <span>
            Removed {removed.name}. Screening no longer checks names against it.
            {screensWithLists && lists.length === 0 && ' No list is left, so screening waits for a person.'}
          </span>
        </p>
      )}

      {load.status === 'ready' && load.stale && (
        <div
          role="alert"
          data-testid="lists-stale"
          className="fade-in flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl bg-review-soft px-4 py-2.5 text-[12.5px] leading-relaxed text-review"
        >
          <span className="flex min-w-0 flex-1 basis-64 items-start gap-2">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
            The lists could not be read again, so what is shown below may be out of date.
          </span>
          <button
            type="button"
            onClick={() => void readAgain()}
            disabled={rereading}
            aria-busy={rereading}
            data-testid="lists-read-again"
            className="btn-press inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 font-medium text-ink-800 transition-colors enabled:hover:bg-ink-50 disabled:opacity-60"
          >
            {rereading ? (
              <Loader2 size={13} className="animate-spin" aria-hidden />
            ) : (
              <RotateCw size={13} aria-hidden />
            )}
            {rereading ? 'Reading…' : 'Read again'}
          </button>
        </div>
      )}

      <div className="surface-card overflow-hidden" aria-busy={load.status === 'loading'}>
        {load.status === 'loading' && (
          <>
            <p role="status" className="sr-only">
              Loading the lists…
            </p>
            <SkeletonList rows={2} testId="lists-loading" />
          </>
        )}
        {load.status === 'error' && (
          <LoadError
            what="The lists"
            testId="lists-load-error"
            onRetry={() => {
              setLoad({ status: 'loading' });
              void refresh();
            }}
          />
        )}
        {load.status === 'ready' && lists.length === 0 && (
          <EmptyState icon={ShieldAlert} title="No lists yet" testId="lists-empty">
            {screensWithLists
              ? 'Until there is one, screening cannot run, and every case’s sanctions check waits for a person. '
              : 'The workspace’s own lists go here, each from a CSV file. '}
            {canManage
              ? 'Export each list you screen against to CSV and import it below.'
              : 'An admin of this workspace imports them.'}
          </EmptyState>
        )}
        {load.status === 'ready' && lists.length > 0 && (
          <>
            <p
              className="border-b border-border px-4 py-2.5 font-mono text-[10.5px] text-ink-500 uppercase tabular"
              data-testid="lists-total"
            >
              {plural(lists.length, 'list', 'lists')} · {plural(entries, 'entry', 'entries')}
            </p>
            <ul className="divide-y divide-border">
              {lists.map((list) => (
                <ListRow
                  key={list.name}
                  list={list}
                  canManage={canManage}
                  onlyListInUse={screensWithLists && lists.length === 1}
                  onRemoved={() => onRemoved(list.name)}
                  onReplace={() => form.current?.replace(list.name)}
                />
              ))}
            </ul>
          </>
        )}
      </div>

      {canManage ? (
        <ImportListForm
          ref={form}
          lists={lists}
          onImported={() => {
            setRemoved(null);
            void refresh();
          }}
        />
      ) : (
        <p className="text-[12.5px] text-ink-500">Admins of this workspace import and remove lists.</p>
      )}
    </div>
  );
}
