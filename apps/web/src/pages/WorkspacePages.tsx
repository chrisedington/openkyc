import { CheckCircle2, Play, Sparkles, Timer, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { AuditCheckButton, AuditCheckResult, useAuditCheck } from '../components/AuditVerify.tsx';
import { StatusChip } from '../components/StatusChip.tsx';
import { apiFetch } from '../lib/api.ts';

export function AgentsPage() {
  const [runs, setRuns] = useState<
    Array<{
      id: string;
      caseId: string;
      status: string;
      modelId: string;
      decisionModelId: string;
      toolCallCount: number;
      durationMs: number;
      startedAt: string;
    }>
  >([]);
  const [evalReport, setEvalReport] = useState<{
    passedCount: number;
    totalCount: number;
    results: Array<{ name: string; passed: boolean; details: string }>;
  } | null>(null);
  const [runningEval, setRunningEval] = useState(false);

  useEffect(() => {
    apiFetch<{ runs: typeof runs }>('/api/v1/agents')
      .then((r) => setRuns(r.runs))
      .catch(() => {});
  }, []);

  const runEval = async () => {
    setRunningEval(true);
    try {
      const report = await apiFetch<NonNullable<typeof evalReport>>('/api/v1/agents/eval', {
        method: 'POST',
      });
      setEvalReport(report);
    } finally {
      setRunningEval(false);
    }
  };

  return (
    <div className="p-6 space-y-6" data-testid="agents-page">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">Agents & evaluations</h1>
          <p className="mt-0.5 text-[13px] text-ink-500">
            Every agent run pins its LLM, System One decision model, and prompt version with code-validated
            citations.
          </p>
        </div>
        <button
          type="button"
          disabled={runningEval}
          onClick={runEval}
          data-testid="run-eval-suite-button"
          className="btn-press flex items-center gap-1.5 rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white hover:bg-ink-800"
        >
          <Play size={13} /> {runningEval ? 'Running offline evals…' : 'Run public eval suite'}
        </button>
      </div>

      {evalReport && (
        <div className="surface-card border border-agent/25 p-5" data-testid="eval-suite-results">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 font-semibold text-ink-950">
              <Sparkles size={15} className="text-agent" /> Synthetic evaluation report
            </span>
            <StatusChip tone={evalReport.passedCount === evalReport.totalCount ? 'approved' : 'review'}>
              {evalReport.passedCount} / {evalReport.totalCount} passed
            </StatusChip>
          </div>
          <div className="mt-3 divide-y divide-border">
            {evalReport.results.map((r) => (
              <div key={r.name} className="flex items-center justify-between gap-3 py-2.5 text-[13px]">
                <div>
                  <p className="font-medium text-ink-900">{r.name}</p>
                  <p className="font-mono text-[11.5px] text-ink-400">{r.details}</p>
                </div>
                <StatusChip tone={r.passed ? 'approved' : 'declined'} size="xs">
                  {r.passed ? 'Pass' : 'Fail'}
                </StatusChip>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="surface-card overflow-hidden">
        <p className="border-b border-border px-4 py-2.5 font-mono text-[10.5px] text-ink-400 uppercase">
          Recent agent runs ({runs.length})
        </p>
        {runs.length === 0 ? (
          <p className="p-8 text-center text-ink-400">No agent runs recorded yet.</p>
        ) : (
          <div className="divide-y divide-border">
            {runs.map((run) => (
              <Link
                key={run.id}
                to={`/cases/${run.caseId}`}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-ink-50"
              >
                <div>
                  <p className="font-mono text-[12.5px] font-medium text-ink-950">
                    {run.modelId} + {run.decisionModelId}
                  </p>
                  <p className="text-[12px] text-ink-400">
                    {run.toolCallCount} tool calls · {(run.durationMs / 1000).toFixed(2)}s
                  </p>
                </div>
                <StatusChip tone="approved" size="xs" icon={<CheckCircle2 size={11} />}>
                  {run.status}
                </StatusChip>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function AuditLogPage() {
  const [events, setEvents] = useState<
    Array<{
      id: string;
      caseId: string | null;
      action: string;
      actorKind: string;
      reason: string | null;
      entryHash: string;
      createdAt: string;
    }>
  >([]);
  const check = useAuditCheck();

  useEffect(() => {
    apiFetch<{ events: typeof events }>('/api/v1/audit')
      .then((r) => setEvents(r.events))
      .catch(() => {});
  }, []);

  return (
    <div className="p-6" data-testid="audit-log-page">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">Append-only audit log</h1>
          <p className="mt-0.5 text-[13px] text-ink-500">
            Protected by PostgreSQL immutability triggers and a SHA-256 hash chain.
          </p>
        </div>
        <AuditCheckButton
          check={check}
          testId="verify-global-audit-button"
          className="rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white"
        />
      </div>

      <AuditCheckResult check={check} testId="audit-verify-banner" className="mt-4" />

      <div className="surface-card mt-5 overflow-hidden">
        <div className="divide-y divide-border">
          {events.map((ev) => (
            <div
              key={ev.id}
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-[12.5px]"
            >
              <div>
                <span className="font-mono font-medium text-ink-950">{ev.action}</span>
                <span className="ml-2 text-ink-400">by {ev.actorKind}</span>
                {ev.reason && <p className="mt-0.5 text-ink-600">{ev.reason}</p>}
              </div>
              <div className="text-right font-mono text-[11px] text-ink-400 tabular">
                <p>{ev.entryHash.slice(0, 16)}…</p>
                <p>{new Date(ev.createdAt).toLocaleString()}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function RetentionPage() {
  const [info, setInfo] = useState<{
    policies: Array<{
      id: string;
      name: string;
      slug: string;
      version: number;
      retention: { documentImagesDays: number; extractedDataDays: number; caseRecordDays: number };
    }>;
    storedEvidenceCount: number;
    expiringSoonCount: number;
  } | null>(null);
  const [purgedMsg, setPurgedMsg] = useState('');

  useEffect(() => {
    apiFetch<NonNullable<typeof info>>('/api/v1/retention')
      .then(setInfo)
      .catch(() => {});
  }, []);

  const triggerPurge = async () => {
    await apiFetch('/api/v1/retention/purge', { method: 'POST' });
    setPurgedMsg('Retention purge job queued in PostgreSQL.');
  };

  return (
    <div className="p-6 space-y-5" data-testid="retention-page">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">Data retention</h1>
          <p className="mt-0.5 text-[13px] text-ink-500">
            Keep less, for less time. Policies govern image expiry while preserving immutable audit decisions.
          </p>
        </div>
        <button
          type="button"
          onClick={triggerPurge}
          data-testid="run-retention-purge-button"
          className="btn-press flex items-center gap-1.5 rounded-xl border border-border bg-white px-4 py-2 text-[13px] font-medium text-ink-800 hover:bg-ink-50"
        >
          <Trash2 size={14} /> Run scheduled purge now
        </button>
      </div>

      {purgedMsg && (
        <div className="rounded-xl bg-brand-soft px-4 py-2.5 text-[13px] text-brand-strong">{purgedMsg}</div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="surface-card p-5">
          <p className="font-mono text-[10.5px] text-ink-400 uppercase">Encrypted evidence stored</p>
          <p className="mt-1 font-mono text-[24px] font-semibold text-ink-950 tabular">
            {info?.storedEvidenceCount ?? 0}
          </p>
        </div>
        <div className="surface-card p-5">
          <p className="font-mono text-[10.5px] text-ink-400 uppercase">Expiring within 7 days</p>
          <p className="mt-1 font-mono text-[24px] font-semibold text-ink-950 tabular">
            {info?.expiringSoonCount ?? 0}
          </p>
        </div>
      </div>

      <div className="surface-card overflow-hidden">
        <p className="flex items-center gap-2 border-b border-border px-4 py-3 font-mono text-[10.5px] text-ink-400 uppercase">
          <Timer size={13} /> Policy retention schedules
        </p>
        <div className="divide-y divide-border">
          {info?.policies.map((p) => (
            <div
              key={p.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[13px]"
            >
              <div>
                <p className="font-medium text-ink-950">{p.name}</p>
                <p className="font-mono text-[11.5px] text-ink-400">
                  {p.slug} v{p.version}
                </p>
              </div>
              <div className="flex gap-4 font-mono text-[12px] text-ink-600 tabular">
                <span>Images: {p.retention.documentImagesDays}d</span>
                <span>Extracted: {p.retention.extractedDataDays}d</span>
                <span>Case record: {p.retention.caseRecordDays}d</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
