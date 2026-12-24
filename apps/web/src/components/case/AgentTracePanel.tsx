import { CheckCircle2, Eye, ListTree, Sparkles, Terminal, UserCheck } from 'lucide-react';
import type { TraceStep } from '@openkyc/core/browser';
import { plural } from '../../lib/text.ts';
import { EmptyState } from '../States.tsx';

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
  investigating,
  closed,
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
  /** The agent is at work on the case now. */
  investigating: boolean;
  closed: boolean;
}) {
  if (!run && traces.length === 0) {
    return (
      <div className="surface-card">
        <EmptyState
          icon={ListTree}
          title={
            investigating
              ? 'The agent is working on this case'
              : closed
                ? 'No agent run is kept for this case'
                : 'The agent has not run yet'
          }
          testId="agent-trace-empty"
        >
          {investigating
            ? 'Each step it takes is listed here when the run finishes: the tool it called and what came back.'
            : closed
              ? 'The case closed before the agent investigated it, or its trace was removed with the case’s data.'
              : 'It investigates once the applicant has sent everything. Each step it takes is then listed here: the tool it called and what came back.'}
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="surface-card overflow-hidden" data-testid="agent-trace-panel">
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-3.5">
        <span
          className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-agent-soft text-agent"
          aria-hidden
        >
          <Sparkles size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-ink-950">What the agent did, step by step</p>
          <p className="font-mono text-[11.5px] break-words text-ink-500">
            LLM: {run?.modelId ?? '—'} · Decision model: {run?.decisionModelId ?? '—'} · Prompt:{' '}
            {run?.promptVersion ?? '—'}
          </p>
        </div>
        {run && (
          <span className="flex items-center gap-1.5 rounded-full bg-approved-soft px-2.5 py-1 text-[12px] font-medium text-approved tabular">
            <CheckCircle2 size={13} strokeWidth={2.25} aria-hidden />
            Finished in {(run.durationMs / 1000).toFixed(1)}s ·{' '}
            {plural(run.toolCallCount, 'tool call', 'tool calls')}
          </span>
        )}
      </div>

      <ol className="relative px-5 py-4">
        <span className="absolute top-6 bottom-6 left-[2.05rem] w-px bg-border" aria-hidden="true" />
        {traces.map((step) => (
          <li key={step.id} className="relative flex gap-4 py-2.5">
            <span
              aria-hidden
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
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="min-w-0 font-medium break-words text-ink-950">{step.title}</span>
                <span className="rounded bg-ink-50 px-1.5 py-0.5 font-mono text-[10px] text-ink-500 uppercase">
                  {step.specialist}
                </span>
                <span className="ml-auto font-mono text-[11px] text-ink-500 tabular">
                  {step.durationMs}ms
                </span>
              </div>
              {step.toolCall && (
                <code className="mt-1.5 block rounded-md bg-ink-50 px-2.5 py-1.5 font-mono text-[11.5px] break-all text-ink-700">
                  {step.toolCall}
                </code>
              )}
              <p className="mt-1.5 flex items-start gap-1.5 leading-relaxed text-ink-600">
                {step.tone === 'approved' && (
                  <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-approved" aria-hidden />
                )}
                {step.tone === 'review' && (
                  <Eye
                    size={14}
                    className="mt-0.5 shrink-0 text-review"
                    aria-label="For a person to look at"
                  />
                )}
                <span className="min-w-0 break-words">{step.resultSummary}</span>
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
