import { useEffect, useState } from 'react';
import { ChevronDown, FileSearch, Loader2 } from 'lucide-react';
import { ApiError, apiFetch } from '../../lib/api.ts';
import { DataView } from './DataView.tsx';
import { EvidenceDownload, EvidencePhoto, isImage } from './EvidenceFile.tsx';
import { Section } from './Section.tsx';
import type { CaseDetailPayload, EvidenceRow } from './types.ts';

type Loaded =
  { state: 'loading' } | { state: 'ready'; payload: unknown } | { state: 'failed'; message: string };

/**
 * One source, opened in place. Opening it again asks for the source only: its photo is already
 * shown, and fetching that again would record another opening, in the name of whoever the browser is
 * signed in as by then.
 */
function EvidenceDetail({ caseId, evidence }: { caseId: string; evidence: EvidenceRow }) {
  const [attempt, setAttempt] = useState(0);
  return (
    <div
      className="fade-in space-y-3 border-t border-border bg-ink-50/50 px-4 py-3.5"
      data-testid={`evidence-detail-${evidence.citationNumber}`}
    >
      <p className="text-[11.5px] text-ink-500">
        {evidence.source} · fetched {new Date(evidence.fetchedAt).toLocaleString()} · opening a source is
        recorded in the audit log
      </p>
      {evidence.hasFile &&
        (isImage(evidence) ? (
          <div className="max-w-sm">
            <EvidencePhoto caseId={caseId} evidence={evidence} caption={evidence.title} />
          </div>
        ) : (
          <EvidenceDownload caseId={caseId} evidence={evidence} />
        ))}
      <EvidenceRecord
        key={attempt}
        caseId={caseId}
        evidence={evidence}
        onOpenAgain={() => setAttempt((n) => n + 1)}
      />
      {evidence.sha256 && (
        <p className="font-mono text-[10.5px] break-all text-ink-500">sha256 {evidence.sha256}</p>
      )}
    </div>
  );
}

/** The source's record, asked for once each time it is mounted. */
function EvidenceRecord({
  caseId,
  evidence,
  onOpenAgain,
}: {
  caseId: string;
  evidence: EvidenceRow;
  onOpenAgain: () => void;
}) {
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });

  useEffect(() => {
    // Opening a source is recorded in the audit log under whoever opens it, so it is sent only when
    // the reviewer opens it: never held and sent later, when the browser may be signed in as someone
    // else, and dropped if the panel closes while it is out.
    const opened = new AbortController();
    apiFetch<{ evidence: { payload: unknown } }>(`/api/v1/cases/${caseId}/evidence/${evidence.id}`, {
      signal: opened.signal,
      action: true,
    })
      .then(
        (res): Loaded => ({ state: 'ready', payload: res.evidence.payload }),
        (e: unknown): Loaded => ({
          state: 'failed',
          message: e instanceof ApiError ? e.message : 'This source could not be opened.',
        }),
      )
      .then((next) => {
        if (!opened.signal.aborted) setLoaded(next);
      });
    return () => opened.abort();
  }, [caseId, evidence.id]);

  if (loaded.state === 'loading') {
    return (
      <p className="flex items-center gap-2 text-ink-500">
        <Loader2 size={13} className="animate-spin" /> Opening…
      </p>
    );
  }
  if (loaded.state === 'failed') {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <p className="text-declined">{loaded.message}</p>
        <button
          type="button"
          data-testid={`evidence-open-again-${evidence.citationNumber}`}
          onClick={onOpenAgain}
          className="btn-press rounded-lg border border-border bg-white px-2.5 py-1 text-[12px] font-medium text-ink-700 transition-colors hover:bg-ink-50"
        >
          Open again
        </button>
      </div>
    );
  }
  const shown = loaded.payload !== null && loaded.payload !== undefined ? loaded.payload : evidence.metadata;
  return <DataView value={shown} />;
}

/** Every source the checks used, numbered as the recommendation cites them. Opens in place. */
export function EvidenceSection({
  caseId,
  data,
  openId,
  onToggle,
}: {
  caseId: string;
  data: CaseDetailPayload;
  openId: string | null;
  onToggle: (id: string) => void;
}) {
  return (
    <Section id="evidence" title="Sources">
      <div className="surface-card overflow-hidden" data-testid="evidence-list">
        {data.evidence.length === 0 ? (
          <div className="flex items-center gap-3 p-4 text-ink-500">
            <FileSearch size={18} className="shrink-0 text-ink-500" />
            Sources appear here as the checks run: registry records, list entries, the applicant’s files.
          </div>
        ) : (
          data.evidence.map((ev) => {
            const open = openId === ev.id;
            return (
              <div
                key={ev.id}
                id={`evidence-${ev.id}`}
                className={`scroll-mt-40 border-b border-border last:border-0 ${open ? 'ring-1 ring-brand/30 ring-inset' : ''}`}
              >
                <button
                  type="button"
                  aria-expanded={open}
                  data-testid={`evidence-item-${ev.citationNumber}`}
                  onClick={() => onToggle(ev.id)}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-ink-50"
                >
                  <span className="flex size-5 shrink-0 items-center justify-center rounded bg-brand-soft font-mono text-[10px] font-semibold text-brand tabular">
                    {ev.citationNumber}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-ink-900">{ev.title}</span>
                    <span className="block truncate text-[12px] text-ink-500">{ev.source}</span>
                  </span>
                  <ChevronDown
                    size={15}
                    className={`shrink-0 text-ink-500 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
                  />
                </button>
                {open && <EvidenceDetail caseId={caseId} evidence={ev} />}
              </div>
            );
          })
        )}
      </div>
    </Section>
  );
}
