import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { AlertCircle, CheckCircle2, Info, ShieldAlert } from 'lucide-react';
import { ADMIN_ROLES, type SanctionsListsResponse, type SanctionsListView } from '@openkyc/core/browser';
import type { MePayload } from '../components/AppShell.tsx';
import { ImportListForm } from '../components/lists/ImportListForm.tsx';
import { ApiError, apiFetch } from '../lib/api.ts';
import { timeAgo } from '../lib/time.ts';

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: SanctionsListsResponse };

const isAdminRole = (role: string) => (ADMIN_ROLES as readonly string[]).includes(role);

function ListRow(props: {
  list: SanctionsListView;
  canManage: boolean;
  onReplace: () => void;
  onRemoved: () => void;
}) {
  const { list } = props;
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const remove = async () => {
    setPending(true);
    setError('');
    try {
      await apiFetch(`/api/v1/sanctions/lists/${encodeURIComponent(list.name)}`, { method: 'DELETE' });
      props.onRemoved();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'That did not go through. Try again.');
      setPending(false);
    }
  };

  return (
    <li className="px-4 py-3" data-testid={`list-row-${list.name}`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <div className="min-w-0 flex-1">
          <p className="font-medium break-words text-ink-950 sm:truncate">{list.name}</p>
          <p className="text-[12px] text-ink-500 tabular">
            {list.people.toLocaleString()} {list.people === 1 ? 'person' : 'people'} ·{' '}
            {list.businesses.toLocaleString()} {list.businesses === 1 ? 'business' : 'businesses'} · updated{' '}
            {timeAgo(list.updatedAt)}
          </p>
        </div>
        {props.canManage && !confirming && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={props.onReplace}
              data-testid={`list-replace-${list.name}`}
              className="rounded-lg px-2.5 py-1 text-[12.5px] font-medium text-ink-700 hover:bg-ink-100"
            >
              Replace
            </button>
            <button
              type="button"
              onClick={() => setConfirming(true)}
              data-testid={`list-remove-${list.name}`}
              className="rounded-lg px-2.5 py-1 text-[12.5px] font-medium text-declined hover:bg-declined-soft"
            >
              Remove
            </button>
          </div>
        )}
      </div>
      {confirming && (
        <div className="fade-in mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-declined-soft/50 px-3 py-2 text-[12.5px]">
          <span className="flex-1 text-ink-800">
            Stop screening against {list.name}? Matches already found on cases stay as they are.
          </span>
          <button
            type="button"
            onClick={() => void remove()}
            disabled={pending}
            data-testid={`list-remove-confirm-${list.name}`}
            className="btn-press rounded-lg bg-declined px-3 py-1 font-medium text-white hover:opacity-90 disabled:opacity-50"
          >
            {pending ? 'Removing…' : 'Remove list'}
          </button>
          <button
            type="button"
            onClick={() => setConfirming(false)}
            data-testid={`list-remove-cancel-${list.name}`}
            className="rounded-lg px-3 py-1 font-medium text-ink-700 hover:bg-white"
          >
            Keep it
          </button>
          {error && <span className="w-full text-declined">{error}</span>}
        </div>
      )}
    </li>
  );
}

export function ListsPage({ me }: { me: MePayload }) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [name, setName] = useState('');
  const [removed, setRemoved] = useState('');
  // A new key clears the form's file and its last result, which may name the list just removed.
  const [formKey, setFormKey] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const canManage = isAdminRole(me.user.role);

  const refresh = useCallback(
    () =>
      apiFetch<SanctionsListsResponse>('/api/v1/sanctions/lists').then(
        (data) => setLoad({ status: 'ready', data }),
        () => setLoad({ status: 'error' }),
      ),
    [],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const lists = load.status === 'ready' ? load.data.lists : [];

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
          className="flex items-start gap-2 rounded-xl bg-brand/5 px-4 py-2.5 text-[12.5px] text-ink-700"
          data-testid="lists-opensanctions-note"
        >
          <Info size={14} className="mt-0.5 shrink-0 text-brand" />
          <span>
            Screening uses OpenSanctions, turned on in{' '}
            <Link to="/providers" className="font-medium text-brand underline-offset-4 hover:underline">
              Providers
            </Link>
            . The lists here are kept, and used again if it is turned off.
          </span>
        </p>
      )}

      {removed && (
        <p
          role="status"
          data-testid="list-removed-notice"
          className="fade-in flex items-center gap-2 rounded-xl bg-approved-soft px-4 py-2.5 text-[12.5px] text-approved"
        >
          <CheckCircle2 size={14} className="shrink-0" />
          Removed {removed}. Screening no longer checks names against it.
        </p>
      )}

      <div className="surface-card overflow-hidden" aria-busy={load.status === 'loading'}>
        {load.status === 'loading' && (
          <div aria-hidden className="divide-y divide-border">
            {['a', 'b'].map((k) => (
              <div key={k} className="space-y-1.5 px-4 py-3.5">
                <div className="h-3 w-44 animate-pulse rounded bg-ink-100" />
                <div className="h-2.5 w-64 animate-pulse rounded bg-ink-100/70" />
              </div>
            ))}
          </div>
        )}
        {load.status === 'error' && (
          <div className="p-10 text-center" data-testid="lists-load-error">
            <AlertCircle size={20} className="mx-auto text-declined" />
            <p className="mt-2 font-medium text-ink-900">The lists did not load</p>
            <button
              type="button"
              onClick={() => {
                setLoad({ status: 'loading' });
                void refresh();
              }}
              data-testid="lists-retry"
              className="btn-press mt-3 rounded-xl border border-border px-4 py-2 text-[13px] font-medium text-ink-800 hover:bg-ink-50"
            >
              Try again
            </button>
          </div>
        )}
        {load.status === 'ready' && lists.length === 0 && (
          <div className="flex flex-col items-center px-6 py-10 text-center" data-testid="lists-empty">
            <ShieldAlert size={24} className="text-ink-300" />
            <p className="mt-3 font-medium text-ink-950">No lists yet</p>
            <p className="mt-1 max-w-md text-[13px] text-ink-500">
              Until there is one, screening cannot run, and every case&rsquo;s sanctions check waits for a
              person.{' '}
              {canManage
                ? 'Export each list you screen against to CSV and import it below.'
                : 'An admin of this workspace imports them.'}
            </p>
          </div>
        )}
        {load.status === 'ready' && lists.length > 0 && (
          <ul className="divide-y divide-border">
            {lists.map((list) => (
              <ListRow
                key={list.name}
                list={list}
                canManage={canManage}
                onRemoved={() => {
                  setRemoved(list.name);
                  if (name.trim() === list.name) setName('');
                  setFormKey((k) => k + 1);
                  void refresh();
                }}
                onReplace={() => {
                  setName(list.name);
                  fileRef.current?.closest('form')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  fileRef.current?.click();
                }}
              />
            ))}
          </ul>
        )}
      </div>

      {canManage ? (
        <ImportListForm
          key={formKey}
          lists={lists}
          name={name}
          onNameChange={setName}
          fileRef={fileRef}
          onImported={() => {
            setRemoved('');
            void refresh();
          }}
        />
      ) : (
        <p className="text-[12.5px] text-ink-500">Admins of this workspace import and remove lists.</p>
      )}
    </div>
  );
}
