import { CheckCircle2, Eye, ListTree, Sparkles, Terminal, UserCheck } from 'lucide-react';
import type { TraceStep } from '@openkyc/core/browser';

function iconFor(kind: TraceStep['kind']) {
  switch (kind) {
    case 'plan':
      return <ListTree size={13} />;
    case 'tool':
      return <Terminal size={13} />;
    case 'decision_model':
    case 'reason':
      return <Sparkles size={13} />;
    case 'handoff':
      return <UserCheck size={13} />;
  }
}

export function AgentTracePanel({
  run,
  traces,
}: {
  run: {
    id: string;
    modelId: string;
    decisionModelId: string;
    promptVersion: string;
    toolCallCount: number;
    durationMs: number;
  } | null;
  traces: TraceStep[];
}) {
  if (!run && traces.length === 0) {
    return (
      <div className="surface-card p-8 text-center text-ink-500" data-testid="agent-trace-empty">
        No agent investigation trace recorded yet. Submit applicant inputs or trigger an investigation run.
      </div>
    );
  }

  return (
    <div className="surface-card overflow-hidden" data-testid="agent-trace-panel">
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-3.5">
        <span className="flex size-7 items-center justify-center rounded-lg bg-agent-soft text-agent">
          <Sparkles size={15} />
        </span>
        <div>
          <p className="font-semibold text-ink-950">Replayable case agent trace</p>
          <p className="font-mono text-[11.5px] text-ink-400">
            LLM: {run?.modelId ?? '—'} · Decision model: {run?.decisionModelId ?? '—'} · Prompt:{' '}
            {run?.promptVersion ?? '—'}
          </p>
        </div>
        {run && (
          <span className="ml-auto flex items-center gap-1.5 rounded-full bg-approved-soft px-2.5 py-1 text-[12px] font-medium text-approved tabular">
            <CheckCircle2 size={13} strokeWidth={2.25} />
            Completed in {(run.durationMs / 1000).toFixed(2)}s · {run.toolCallCount} tool calls
          </span>
        )}
      </div>

      <ol className="relative px-5 py-4">
        <span className="absolute top-6 bottom-6 left-[2.05rem] w-px bg-border" aria-hidden="true" />
        {traces.map((step) => (
          <li key={step.id} className="relative flex gap-4 py-2.5">
            <span
              className={`relative z-10 mt-0.5 flex size-[1.65rem] shrink-0 items-center justify-center rounded-full border bg-white ${
                step.kind === 'decision_model' || step.kind === 'reason'
                  ? 'border-agent/35 text-agent'
                  : step.kind === 'handoff'
                    ? 'border-brand/35 text-brand'
                    : 'border-border text-ink-500'
              }`}
            >
              {iconFor(step.kind)}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="font-medium text-ink-950">{step.title}</span>
                <span className="rounded bg-ink-50 px-1.5 py-0.5 font-mono text-[10px] text-ink-500 uppercase">
                  {step.specialist}
                </span>
                <span className="ml-auto font-mono text-[11px] text-ink-400 tabular">
                  {step.durationMs}ms
                </span>
              </div>
              {step.toolCall && (
                <code className="mt-1.5 block truncate rounded-md bg-ink-50 px-2.5 py-1.5 font-mono text-[11.5px] text-ink-700">
                  {step.toolCall}
                </code>
              )}
              <p className="mt-1.5 flex items-start gap-1.5 leading-relaxed text-ink-600">
                {step.tone === 'approved' && (
                  <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-approved" />
                )}
                {step.tone === 'review' && <Eye size={14} className="mt-0.5 shrink-0 text-review" />}
                <span>{step.resultSummary}</span>
              </p>
              {step.decisionProbabilities && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {Object.entries(step.decisionProbabilities).map(([k, v]) => (
                    <span
                      key={k}
                      className="rounded-md bg-agent-soft/70 px-2 py-0.5 font-mono text-[11px] text-agent tabular"
                    >
                      {k}: {typeof v === 'number' ? `${Math.round(v * 100)}%` : String(v)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
