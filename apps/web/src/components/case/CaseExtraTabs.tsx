import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { apiFetch } from '../../lib/api.ts';
import { StatusChip } from '../StatusChip.tsx';
import type { CaseDetailPayload } from './types.ts';

export function CaseIdentityTab({ data }: { data: CaseDetailPayload }) {
  return (
    <div className="space-y-4">
      <div className="surface-card p-5">
        <h3 className="text-[15px] font-semibold text-ink-950">Submitted profile</h3>
        <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Object.entries(data.subject?.profile ?? {}).map(([k, v]) => (
            <div key={k} className="rounded-lg bg-ink-50 p-3">
              <dt className="font-mono text-[10.5px] text-ink-400 uppercase">{k}</dt>
              <dd className="mt-1 break-words text-[13px] font-medium text-ink-900">
                {typeof v === 'object' ? JSON.stringify(v) : String(v)}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="surface-card p-5">
        <h3 className="text-[15px] font-semibold text-ink-950">Document & identity checks</h3>
        <div className="mt-3 space-y-3">
          {data.checks
            .filter((c) =>
              ['id_document', 'liveness_face', 'proof_of_address', 'corporate_documents'].includes(c.kind),
            )
            .map((c) => (
              <div key={c.id} className="rounded-xl border border-border p-4">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-ink-950">{c.label}</span>
                  <StatusChip
                    tone={c.status === 'passed' ? 'approved' : c.status === 'failed' ? 'declined' : 'review'}
                    size="xs"
                  >
                    {c.status}
                  </StatusChip>
                </div>
                <p className="mt-1 text-ink-600">{c.detail}</p>
                <pre className="mt-3 overflow-x-auto rounded-lg bg-ink-50 p-3 font-mono text-[11.5px] text-ink-700">
                  {JSON.stringify(c.data, null, 2)}
                </pre>
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}

export function CaseScreeningTab({ data }: { data: CaseDetailPayload }) {
  return (
    <div className="surface-card overflow-hidden">
      <p className="border-b border-border px-4 py-3 font-mono text-[10.5px] text-ink-400 uppercase">
        Watchlist, sanctions & PEP matches ({data.screeningMatches.length})
      </p>
      {data.screeningMatches.length === 0 ? (
        <p className="p-8 text-center text-ink-500">No watchlist or PEP matches found.</p>
      ) : (
        <div className="divide-y divide-border">
          {data.screeningMatches.map((m) => (
            <div key={m.id} className="flex flex-wrap items-center justify-between gap-4 p-4">
              <div>
                <p className="font-medium text-ink-950">
                  {m.subjectName} ↔ {m.matchedName}
                </p>
                <p className="text-[12px] text-ink-500">
                  {m.listName} ({m.listCategory}) · Match {Math.round(m.matchScore * 100)}%
                  {m.resolutionReason ? ` · ${m.resolutionReason}` : ''}
                </p>
              </div>
              <StatusChip
                tone={
                  m.status === 'false_positive'
                    ? 'approved'
                    : m.status === 'confirmed_match'
                      ? 'declined'
                      : 'review'
                }
              >
                {m.status.replace(/_/g, ' ')}
              </StatusChip>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function CaseQuestionnaireTab({ data }: { data: CaseDetailPayload }) {
  const qr = data.questionnaireResponse;
  if (!qr) {
    return (
      <div className="surface-card p-8 text-center text-ink-500" data-testid="case-questionnaire-tab">
        No questionnaire submitted for this case yet.
      </div>
    );
  }

  return (
    <div className="surface-card p-5 space-y-5" data-testid="case-questionnaire-tab">
      <div className="flex items-center justify-between border-b border-border pb-3">
        <div>
          <h3 className="text-[15px] font-semibold text-ink-950">{qr.templateSnapshot.name}</h3>
          <p className="text-[12px] text-ink-400">Submitted {new Date(qr.submittedAt).toLocaleString()}</p>
        </div>
        <span className="font-mono text-[12px] text-ink-600 tabular">Risk points: +{qr.riskPoints}</span>
      </div>

      {qr.triggeredRules.length > 0 && (
        <div className="rounded-xl border border-review/30 bg-review-soft/60 p-3.5 text-[12.5px] text-review">
          <p className="font-medium">Triggered compliance rules</p>
          <ul className="mt-1 list-disc pl-5">
            {qr.triggeredRules.map((r) => (
              <li key={r.ruleId}>
                <strong>{r.name}:</strong> {r.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      {qr.templateSnapshot.sections.map((sec) => (
        <div key={sec.id}>
          <h4 className="font-mono text-[11px] tracking-wider text-ink-400 uppercase">{sec.title}</h4>
          <div className="mt-2 divide-y divide-border rounded-xl border border-border">
            {sec.fields
              .filter((f) => f.type !== 'statement')
              .map((f) => {
                const val = qr.answers[f.id];
                if (val === undefined) return null;
                return (
                  <div key={f.id} className="flex flex-wrap justify-between gap-2 px-4 py-2.5">
                    <span className="text-ink-600">{f.label}</span>
                    <span className="font-medium text-ink-950">
                      {Array.isArray(val)
                        ? val.join(', ')
                        : typeof val === 'boolean'
                          ? val
                            ? 'Yes'
                            : 'No'
                          : String(val)}
                    </span>
                  </div>
                );
              })}
          </div>
        </div>
      ))}
    </div>
  );
}

export function CaseNotesAndAuditTab({
  caseId,
  data,
  onReload,
}: {
  caseId: string;
  data: CaseDetailPayload;
  onReload: () => Promise<void>;
}) {
  const [noteBody, setNoteBody] = useState('');
  const [chainStatus, setChainStatus] = useState<{ valid: boolean; checkedCount: number } | null>(null);

  const handleAddNote = async () => {
    if (!noteBody.trim()) return;
    await apiFetch(`/api/v1/cases/${caseId}/notes`, {
      method: 'POST',
      body: JSON.stringify({ body: noteBody.trim() }),
    });
    setNoteBody('');
    await onReload();
  };

  const handleVerifyChain = async () => {
    const res = await apiFetch<{ valid: boolean; checkedCount: number }>(
      `/api/v1/audit/verify?caseId=${caseId}`,
    );
    setChainStatus(res);
  };

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="surface-card p-5">
        <h3 className="text-[15px] font-semibold text-ink-950">Reviewer notes</h3>
        <div className="mt-3 flex gap-2">
          <input
            value={noteBody}
            onChange={(e) => setNoteBody(e.target.value)}
            placeholder="Write an internal note (use @name to mention)…"
            data-testid="case-note-input"
            className="flex-1 rounded-xl border border-border px-3 py-2 text-[13px]"
          />
          <button
            type="button"
            onClick={handleAddNote}
            data-testid="add-note-button"
            className="btn-press rounded-xl bg-ink-950 px-3.5 py-2 text-[13px] font-medium text-white"
          >
            Add
          </button>
        </div>
        <div className="mt-4 space-y-2.5">
          {data.notes.length === 0 ? (
            <p className="text-[12.5px] text-ink-400">No internal notes yet.</p>
          ) : (
            data.notes.map((n) => (
              <div key={n.id} className="rounded-xl bg-ink-50 p-3">
                <div className="flex justify-between text-[11.5px] text-ink-400">
                  <span className="font-medium text-ink-700">{n.authorName ?? 'Reviewer'}</span>
                  <span>{new Date(n.createdAt).toLocaleString()}</span>
                </div>
                <p className="mt-1 text-[13px] text-ink-800">{n.body}</p>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="surface-card p-5">
        <div className="flex items-center justify-between">
          <h3 className="text-[15px] font-semibold text-ink-950">Append-only audit chain</h3>
          <button
            type="button"
            onClick={handleVerifyChain}
            data-testid="verify-case-chain-button"
            className="btn-press flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-[12px] font-medium text-brand hover:bg-brand-soft"
          >
            <ShieldCheck size={13} /> Verify hashes
          </button>
        </div>
        {chainStatus && (
          <div
            data-testid="chain-verification-result"
            className={`mt-3 rounded-lg px-3 py-2 text-[12.5px] font-medium ${
              chainStatus.valid ? 'bg-approved-soft text-approved' : 'bg-declined-soft text-declined'
            }`}
          >
            {chainStatus.valid
              ? `Cryptographic SHA-256 chain intact across ${chainStatus.checkedCount} entries.`
              : 'Audit chain integrity check failed.'}
          </div>
        )}
        <ol className="mt-4 space-y-2">
          {data.auditEvents.map((ev) => (
            <li key={ev.id} className="rounded-lg border border-border p-2.5 text-[12px]">
              <div className="flex items-center justify-between">
                <span className="font-mono font-medium text-ink-900">{ev.action}</span>
                <span className="font-mono text-[10.5px] text-ink-400">{ev.entryHash.slice(0, 12)}…</span>
              </div>
              {ev.reason && <p className="mt-0.5 text-ink-600">{ev.reason}</p>}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
