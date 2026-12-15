import type { CaseListPage } from '@openkyc/core';
import { ArrowRight, Inbox, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { apiFetch } from '../../lib/api.ts';

type Next =
  | { status: 'loading' }
  | { status: 'clear' }
  | { status: 'found'; id: string; name: string; reference: string };

/**
 * Where to go once this case needs nothing more from the reviewer: the case at the top of the
 * review queue, so a run of reviews never goes back through the list.
 */
export function NextCase({ currentId }: { currentId: string }) {
  const [next, setNext] = useState<Next>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    apiFetch<CaseListPage>('/api/v1/cases?queue=needs_review&limit=5').then(
      (page) => {
        if (!active) return;
        const item = page.cases.find((c) => c.id !== currentId);
        setNext(
          item
            ? { status: 'found', id: item.id, name: item.subject.displayName, reference: item.referenceCode }
            : { status: 'clear' },
        );
      },
      () => {
        if (active) setNext({ status: 'clear' });
      },
    );
    return () => {
      active = false;
    };
  }, [currentId]);

  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="next-case">
      {next.status === 'loading' ? (
        <span className="inline-flex items-center gap-1.5 text-ink-500">
          <Loader2 size={13} className="animate-spin" /> Finding the next case…
        </span>
      ) : next.status === 'found' ? (
        <Link
          to={`/cases/${next.id}`}
          data-testid="next-case-button"
          className="btn-press group inline-flex max-w-full items-center gap-2 rounded-lg bg-ink-950 px-3 py-1.5 font-medium text-white transition-colors hover:bg-ink-800"
        >
          <span className="truncate">
            Next: {next.name} <span className="font-mono text-[11.5px] text-white/60">{next.reference}</span>
          </span>
          <ArrowRight size={14} className="shrink-0 transition-transform group-hover:translate-x-0.5" />
        </Link>
      ) : (
        <span className="inline-flex items-center gap-1.5 text-ink-600" data-testid="queue-clear">
          <Inbox size={14} className="text-approved" /> Nothing else waits for review.
        </span>
      )}
      <Link to="/cases" className="font-medium text-brand hover:underline" data-testid="back-to-queue">
        Back to the queue
      </Link>
    </div>
  );
}
