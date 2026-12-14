import { useState } from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';
import type { AuditVerification } from '@openkyc/core/browser';
import { apiFetch } from '../lib/api.ts';

type CheckState =
  { kind: 'idle' } | { kind: 'checking' } | { kind: 'done'; result: AuditVerification } | { kind: 'failed' };

export interface AuditCheck {
  checking: boolean;
  run: () => Promise<void>;
  outcome: { good: boolean; message: string } | null;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function describe(state: CheckState, wholeWorkspace: boolean): AuditCheck['outcome'] {
  if (state.kind === 'failed')
    return { good: false, message: 'The check could not run. Try again in a moment.' };
  if (state.kind !== 'done') return null;
  const { result } = state;
  if (!result.valid) {
    return {
      good: false,
      message: `Entry ${result.brokenAtId ?? ''} does not follow from the one before it. Tell whoever runs this OpenKYC instance.`,
    };
  }
  if (result.checkedCount === 0) return { good: true, message: 'Nothing has been recorded yet.' };
  const entries = count(result.checkedCount, 'entry', 'entries');
  const chains = wholeWorkspace ? ` in ${count(result.chainCount, 'chain', 'chains')}` : '';
  return { good: true, message: `All ${entries}${chains} match their hashes.` };
}

/** Checks the hash chains of one case, or of every case and the workspace when no case is given. */
export function useAuditCheck(caseId?: string): AuditCheck {
  const [state, setState] = useState<CheckState>({ kind: 'idle' });
  const run = async () => {
    setState({ kind: 'checking' });
    try {
      const query = caseId ? `?caseId=${encodeURIComponent(caseId)}` : '';
      setState({ kind: 'done', result: await apiFetch<AuditVerification>(`/api/v1/audit/verify${query}`) });
    } catch {
      setState({ kind: 'failed' });
    }
  };
  return { checking: state.kind === 'checking', run, outcome: describe(state, !caseId) };
}

export function AuditCheckButton({
  check,
  className,
  testId,
}: {
  check: AuditCheck;
  className: string;
  testId: string;
}) {
  return (
    <button
      type="button"
      onClick={check.run}
      disabled={check.checking}
      data-testid={testId}
      aria-busy={check.checking}
      className={`btn-press flex items-center gap-1.5 disabled:opacity-60 ${className}`}
    >
      {check.checking ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
      {check.checking ? 'Checking…' : 'Verify hash chain'}
    </button>
  );
}

export function AuditCheckResult({
  check,
  className = '',
  testId,
}: {
  check: AuditCheck;
  className?: string;
  testId: string;
}) {
  if (!check.outcome) return null;
  return (
    <p
      role="status"
      data-testid={testId}
      className={`rounded-lg px-3 py-2 text-[12.5px] font-medium ${
        check.outcome.good ? 'bg-approved-soft text-approved' : 'bg-declined-soft text-declined'
      } ${className}`}
    >
      {check.outcome.message}
    </p>
  );
}
