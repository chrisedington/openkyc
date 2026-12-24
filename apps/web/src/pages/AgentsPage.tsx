import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  FlaskConical,
  Loader2,
  Lock,
  Play,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { isAdminRole, labelFromKey } from '@openkyc/core/browser';
import type { MePayload } from '../components/AppShell.tsx';
import { EmptyState, LoadError, SkeletonList } from '../components/States.tsx';
import { StatusChip, type ChipTone } from '../components/StatusChip.tsx';
import { ApiError, apiFetch } from '../lib/api.ts';
import { plural } from '../lib/text.ts';
import { formatMoment, timeAgo } from '../lib/time.ts';
import { useFetched } from '../lib/use-fetched.ts';

/** One run of the agent on a case, as GET /api/v1/agents sends it. */
interface AgentRun {
  id: string;
  caseId: string;
  status: string;
  modelId: string;
  decisionModelId: string;
  toolCallCount: number;
  durationMs: number;
  errorMessage: string | null;
  startedAt: string;
}

interface EvalReport {
  passedCount: number;
  totalCount: number;
  results: Array<{ name: string; passed: boolean; details: string }>;
}

/** The most runs the server sends. */
const NEWEST_SENT = 50;

/** "4.2 s", "1 min 12 s": how long a run took. */
function durationText(ms: number): string {
  if (ms < 1000) return 'under a second';
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} s`;
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)} min ${whole % 60} s`;
}

function RunStatus({ status }: { status: string }) {
  const known: Record<string, { label: string; tone: ChipTone; icon: React.ReactNode }> = {
    running: {
      label: 'Running',
      tone: 'agent',
      icon: <Loader2 size={11} className="animate-spin" aria-hidden />,
    },
    completed: { label: 'Finished', tone: 'approved', icon: <CheckCircle2 size={11} aria-hidden /> },
    failed: { label: 'Failed', tone: 'declined', icon: <XCircle size={11} aria-hidden /> },
  };
  const shown = known[status] ?? {
    label: labelFromKey(status),
    tone: 'neutral' as const,
    icon: <CircleDashed size={11} aria-hidden />,
  };
  return (
    <StatusChip tone={shown.tone} size="xs" icon={shown.icon}>
      {shown.label}
    </StatusChip>
  );
}

function RunRow({ run }: { run: AgentRun }) {
  const running = run.status === 'running';
  return (
    <li>
      <Link
        to={`/cases/${run.caseId}`}
        data-testid={`agent-run-${run.id}`}
        data-status={run.status}
        className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5 px-4 py-3 transition-colors hover:bg-ink-50"
      >
        <div className="min-w-0 flex-1 basis-64">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-medium text-ink-950">
            <span>
              Case <span className="font-mono text-[12.5px]">{run.caseId}</span>
            </span>
            <RunStatus status={run.status} />
          </p>
          <p className="mt-0.5 text-[12px] leading-relaxed text-ink-500">
            Judged by{' '}
            <code className="font-mono text-[11.5px] break-words text-ink-700">{run.decisionModelId}</code>
            <span aria-hidden> · </span>
            summary by <code className="font-mono text-[11.5px] break-words text-ink-700">{run.modelId}</code>
          </p>
          {run.errorMessage && (
            <p className="mt-1 flex items-start gap-1.5 text-[12.5px] break-words text-declined">
              <AlertCircle size={13} className="mt-[3px] shrink-0" aria-hidden />
              {run.errorMessage}
            </p>
          )}
        </div>
        <div className="text-[12px] text-ink-500 tabular sm:text-right">
          <p>
            <time dateTime={run.startedAt} title={formatMoment(run.startedAt)}>
              Started {timeAgo(run.startedAt)}
            </time>
          </p>
          <p>
            {plural(run.toolCallCount, 'tool call', 'tool calls')}
            {!running && ` · took ${durationText(run.durationMs)}`}
          </p>
        </div>
      </Link>
    </li>
  );
}

/** Runs the agent on invented cases with known answers, and shows which it got right. */
function TestCases({ me }: { me?: MePayload }) {
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<EvalReport | null>(null);
  const [error, setError] = useState('');
  // Until the page is told who is looking, the button shows and the server's refusal is explained.
  const mayRun = me === undefined || isAdminRole(me.user.role);

  const run = async () => {
    setRunning(true);
    setError('');
    try {
      setReport(await apiFetch<EvalReport>('/api/v1/agents/eval', { method: 'POST' }));
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 403
          ? 'Only an owner or admin of this workspace can run the test cases.'
          : e instanceof ApiError
            ? `The test cases did not run. ${e.message}`
            : 'The test cases did not run. Check the connection and try again.',
      );
    } finally {
      setRunning(false);
    }
  };

  const allPassed = report !== null && report.passedCount === report.totalCount;
  return (
    <section className="surface-card" aria-labelledby="agent-tests-title" data-testid="agent-tests">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-4 py-4 sm:px-5">
        <div className="flex min-w-0 flex-1 basis-72 gap-3">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-agent-soft text-agent">
            <FlaskConical size={15} strokeWidth={1.75} aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 id="agent-tests-title" className="text-[14px] font-semibold text-ink-950">
              Test cases
            </h2>
            <p className="body-pretty mt-0.5 max-w-2xl text-[12.5px] leading-relaxed text-ink-500">
              Runs the agent on invented people and companies with known answers, including documents that try
              to give it instructions. It runs on this server and calls no provider.
            </p>
          </div>
        </div>
        {mayRun ? (
          <button
            type="button"
            disabled={running}
            aria-busy={running}
            onClick={() => void run()}
            data-testid="run-eval-suite-button"
            className="btn-press flex shrink-0 items-center gap-1.5 rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white enabled:hover:bg-ink-800 disabled:cursor-default disabled:bg-ink-200 disabled:text-ink-500"
          >
            {running ? (
              <Loader2 size={13} className="animate-spin" aria-hidden />
            ) : (
              <Play size={13} aria-hidden />
            )}
            {running ? 'Running the test cases…' : report ? 'Run them again' : 'Run the test cases'}
          </button>
        ) : (
          <span
            data-testid="run-eval-suite-admins-only"
            className="flex shrink-0 items-center gap-1.5 rounded-xl bg-ink-50 px-3 py-2 text-[12.5px] text-ink-600"
          >
            <Lock size={13} className="shrink-0" aria-hidden /> An owner or admin runs the test cases
          </span>
        )}
      </div>

      {error && (
        <p
          role="alert"
          data-testid="eval-suite-error"
          className="fade-in mx-4 mb-4 flex items-start gap-2 rounded-xl bg-declined-soft px-3.5 py-2 text-[13px] text-declined sm:mx-5"
        >
          <AlertCircle size={14} className="mt-[3px] shrink-0" aria-hidden />
          {error}
        </p>
      )}

      {report && (
        <div className="fade-in border-t border-border" data-testid="eval-suite-results">
          <p
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[12.5px] text-ink-700 sm:px-5"
          >
            <span>
              {allPassed
                ? 'The agent answered every test case as expected.'
                : 'The agent got some test cases wrong. Tell whoever runs this OpenKYC instance.'}
            </span>
            <StatusChip
              tone={allPassed ? 'approved' : 'review'}
              size="xs"
              testId="eval-suite-count"
              icon={
                allPassed ? <CheckCircle2 size={11} aria-hidden /> : <AlertTriangle size={11} aria-hidden />
              }
            >
              {report.passedCount} of {report.totalCount} passed
            </StatusChip>
          </p>
          <ul className="divide-y divide-border border-t border-border">
            {report.results.map((result) => (
              <li
                key={result.name}
                className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-4 py-2.5 text-[13px] sm:px-5"
              >
                <div className="min-w-0 flex-1 basis-64">
                  <p className="font-medium text-ink-900">{result.name}</p>
                  <p className="font-mono text-[11.5px] break-words text-ink-500">{result.details}</p>
                </div>
                <StatusChip
                  tone={result.passed ? 'approved' : 'declined'}
                  size="xs"
                  icon={
                    result.passed ? <CheckCircle2 size={11} aria-hidden /> : <XCircle size={11} aria-hidden />
                  }
                >
                  {result.passed ? 'Passed' : 'Failed'}
                </StatusChip>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** What the agent did on recent cases, and a way to test that it still behaves. */
export function AgentsPage({ me }: { me?: MePayload }) {
  const { state, retry } = useFetched<{ runs: AgentRun[] }>('/api/v1/agents');
  const runs = state.status === 'ready' ? state.data.runs : null;

  return (
    <div className="space-y-5 p-4 sm:p-6" data-testid="agents-page">
      <div className="max-w-2xl">
        <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">Agents</h1>
        <p className="body-pretty mt-0.5 text-[13px] text-ink-500">
          When a case’s checks run, an agent gathers the evidence and writes a recommendation with its
          sources. Here is each recent run: the case, the models it asked and how it ended. The agent
          recommends; a person decides.
        </p>
      </div>

      <TestCases me={me} />

      <section className="surface-card overflow-hidden" aria-labelledby="agent-runs-title">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-2.5">
          <h2 id="agent-runs-title" className="font-mono text-[10.5px] text-ink-500 uppercase">
            Recent runs
          </h2>
          {runs !== null && runs.length > 0 && (
            <p className="text-[12px] text-ink-500 tabular" data-testid="agent-runs-count">
              {runs.length >= NEWEST_SENT ? `The latest ${NEWEST_SENT}` : plural(runs.length, 'run', 'runs')}
            </p>
          )}
        </div>
        {state.status === 'loading' && (
          <>
            <p role="status" className="sr-only">
              Loading the agent’s runs…
            </p>
            <SkeletonList rows={5} testId="agent-runs-loading" />
          </>
        )}
        {state.status === 'failed' && (
          <LoadError what="The agent’s runs" onRetry={retry} testId="agent-runs-load-error" />
        )}
        {runs !== null && runs.length === 0 && (
          <EmptyState
            icon={Sparkles}
            title="The agent has not run yet"
            testId="agent-runs-empty"
            action={
              <Link
                to="/cases"
                data-testid="agent-runs-empty-cases-link"
                className="btn-press rounded-xl border border-border bg-white px-4 py-2 text-[13px] font-medium text-ink-800 hover:bg-ink-50"
              >
                Go to cases
              </Link>
            }
          >
            It runs once an applicant has sent everything a case asks for. Each run then shows here, with a
            link to its case.
          </EmptyState>
        )}
        {runs !== null && runs.length > 0 && (
          <ul className="divide-y divide-border" data-testid="agent-runs">
            {runs.map((run) => (
              <RunRow key={run.id} run={run} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
