import { useEffect, useRef, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import type { SanctionsListView } from '@openkyc/core/browser';
import { ApiError, apiFetch } from '../../lib/api.ts';
import { formatMoment, timeAgo } from '../../lib/time.ts';
import { plural } from '../../lib/text.ts';

/**
 * One list the workspace screens against: what it holds and when it last changed. An admin replaces
 * it from a new file or removes it; removing asks first, in the row, with the keyboard on the safe
 * answer.
 */
export function ListRow(props: {
  list: SanctionsListView;
  canManage: boolean;
  /** Screening uses these lists and this is the only one, so removing it leaves nothing to check against. */
  onlyListInUse: boolean;
  onReplace: () => void;
  onRemoved: () => void;
}) {
  const { list } = props;
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const removeButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);

  // The buttons and the question take each other's place, so the keyboard follows the swap both ways.
  useEffect(() => {
    if (confirming) keepButton.current?.focus();
    else if (wasConfirming.current) removeButton.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);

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
    <li className="px-4 py-3 transition-colors hover:bg-ink-50/50" data-testid={`list-row-${list.name}`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <div className="min-w-0 flex-1 basis-56">
          <p className="font-medium break-words text-ink-950">{list.name}</p>
          <p className="text-[12px] text-ink-500 tabular">
            {plural(list.people, 'person', 'people')} · {plural(list.businesses, 'business', 'businesses')} ·
            updated{' '}
            <time dateTime={list.updatedAt} title={formatMoment(list.updatedAt)}>
              {timeAgo(list.updatedAt)}
            </time>
          </p>
        </div>
        {props.canManage && !confirming && (
          <div className="-ml-2.5 flex items-center gap-1 sm:ml-0">
            <button
              type="button"
              onClick={props.onReplace}
              aria-label={`Replace ${list.name}`}
              data-testid={`list-replace-${list.name}`}
              className="btn-press rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-ink-700 transition-colors hover:bg-ink-100 hover:text-ink-950"
            >
              Replace
            </button>
            <button
              ref={removeButton}
              type="button"
              onClick={() => setConfirming(true)}
              aria-label={`Remove ${list.name}`}
              data-testid={`list-remove-${list.name}`}
              className="btn-press rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-declined transition-colors hover:bg-declined-soft"
            >
              Remove
            </button>
          </div>
        )}
      </div>
      {confirming && (
        <div
          role="group"
          aria-label={`Remove ${list.name}`}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !pending) {
              event.stopPropagation();
              setConfirming(false);
            }
          }}
          className="fade-in mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-declined-soft/50 px-3 py-2 text-[12.5px]"
        >
          <span
            className="min-w-0 flex-1 basis-64 text-ink-800"
            data-testid={`list-remove-question-${list.name}`}
          >
            Stop screening against {list.name}? Matches already found on cases stay as they are.
            {props.onlyListInUse &&
              ' It is the only list, so screening will have nothing to check names against, and every case’s screening will wait for a person.'}
          </span>
          <button
            type="button"
            onClick={() => void remove()}
            disabled={pending}
            aria-busy={pending}
            data-testid={`list-remove-confirm-${list.name}`}
            className="btn-press rounded-lg bg-declined px-3 py-1.5 font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-default disabled:opacity-60"
          >
            {pending ? 'Removing…' : 'Remove list'}
          </button>
          <button
            ref={keepButton}
            type="button"
            onClick={() => setConfirming(false)}
            disabled={pending}
            data-testid={`list-remove-cancel-${list.name}`}
            className="btn-press rounded-lg px-3 py-1.5 font-medium text-ink-700 transition-colors hover:bg-white disabled:cursor-default disabled:opacity-60"
          >
            Keep it
          </button>
          {error && (
            <span
              role="alert"
              className="flex w-full items-start gap-1.5 text-declined"
              data-testid={`list-remove-error-${list.name}`}
            >
              <AlertCircle size={13} className="mt-0.5 shrink-0" aria-hidden />
              {error}
            </span>
          )}
        </div>
      )}
    </li>
  );
}
