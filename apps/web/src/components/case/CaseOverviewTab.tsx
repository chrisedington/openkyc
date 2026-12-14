import { AlertTriangle, CheckCircle2, Eye, Scale, Sparkles, XCircle } from 'lucide-react';
import { RiskBadge, StatusChip } from '../StatusChip.tsx';
import type { CaseDetailPayload } from './types.ts';

export function CaseOverviewTab({
  data,
  busyAction,
  onOpenEvidence,
  onResolveMatch,
}: {
  data: CaseDetailPayload;
  busyAction: boolean;
  onOpenEvidence: (id: string) => void;
  onResolveMatch: (matchId: string, status: 'false_positive' | 'confirmed_match' | 'escalated') => void;
}) {
  const { evidence, checks, screeningMatches, recommendation } = data;
  const evNumById = new Map(evidence.map((e) => [e.id, e.citationNumber]));
  const pendingMatches = screeningMatches.filter((m) => m.status === 'pending' || m.status === 'escalated');
  const passedChecksCount = checks.filter((c) => c.status === 'passed').length;

  return (
    <div className="grid gap-5 lg:grid-cols-[1.35fr_1fr]">
      <div className="space-y-5">
        <div className="surface-card border border-agent/25 p-5" data-testid="agent-recommendation-card">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex size-6 items-center justify-center rounded-md bg-agent-soft text-agent">
              <Sparkles size={14} />
            </span>
            <span className="font-medium text-ink-950">Agent recommendation</span>
            <span className="ml-auto font-mono text-[11.5px] text-ink-400 tabular">
              {data.agentRun
                ? `Case agent · ${(data.agentRun.durationMs / 1000).toFixed(1)}s · ${data.agentRun.toolCallCount} tool calls`
                : 'Waiting for investigation'}
            </span>
          </div>

          {recommendation ? (
            <>
              <p className="mt-3 text-[15.5px] font-semibold text-ink-950">{recommendation.headline}</p>
              <ul className="mt-3 space-y-2 leading-relaxed text-ink-600">
                {recommendation.claims.map((claim) => (
                  <li key={`${claim.text}-${claim.evidenceIds.join(',')}`} className="flex gap-2">
                    <span className="text-ink-300">–</span>
                    <span>
                      {claim.text}{' '}
                      {claim.evidenceIds.map((evId) => {
                        const n = evNumById.get(evId);
                        return (
                          <button
                            key={evId}
                            type="button"
                            data-testid={`citation-${n ?? evId}`}
                            onClick={() => onOpenEvidence(evId)}
                            className="ml-0.5 align-super font-mono text-[10.5px] font-semibold text-brand hover:underline"
                          >
                            [{n ?? '?'}]
                          </button>
                        );
                      })}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-3 text-[12px] text-ink-500">
                <Scale size={13} />
                <span>Risk</span>
                <RiskBadge level={recommendation.riskLevel} score={recommendation.riskScore} />
                {recommendation.policyNotes[0] && (
                  <>
                    <span className="text-ink-300">·</span>
                    <span>{recommendation.policyNotes[0]}</span>
                  </>
                )}
              </div>
            </>
          ) : (
            <p className="mt-3 text-[13px] text-ink-500">
              The case agent has not investigated this case yet. Once the applicant submits or you run an
              investigation, cited findings appear here.
            </p>
          )}
        </div>

        <div className="surface-card overflow-hidden" data-testid="checks-list">
          <p className="border-b border-border px-4 py-2.5 font-mono text-[10.5px] tracking-wider text-ink-400 uppercase tabular">
            Checks · {passedChecksCount} of {checks.length} passed
          </p>
          {checks.length === 0 ? (
            <p className="p-4 text-ink-400">No checks completed yet.</p>
          ) : (
            checks.map((chk) => (
              <div
                key={chk.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-2.5 last:border-0 sm:flex-nowrap"
              >
                {chk.status === 'passed' ? (
                  <CheckCircle2 size={16} className="shrink-0 text-approved" />
                ) : chk.status === 'failed' ? (
                  <XCircle size={16} className="shrink-0 text-declined" />
                ) : (
                  <Eye size={16} className="shrink-0 text-review" />
                )}
                <span className="shrink-0 font-medium text-ink-900 sm:w-36">{chk.label}</span>
                <span className="min-w-0 flex-1 truncate text-ink-500">{chk.detail}</span>
                <span className="ml-auto flex shrink-0 gap-0.5 font-mono text-[11px] font-medium text-brand">
                  {chk.evidenceIds.map((evId) => (
                    <button
                      key={evId}
                      type="button"
                      onClick={() => onOpenEvidence(evId)}
                      className="hover:underline"
                    >
                      [{evNumById.get(evId) ?? '?'}]
                    </button>
                  ))}
                </span>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="space-y-5">
        {pendingMatches.map((m) => (
          <div
            key={m.id}
            data-testid={`possible-match-${m.id}`}
            className="surface-card border border-review/30 p-4"
          >
            <div className="flex flex-wrap items-center gap-2">
              <StatusChip tone="review" icon={<AlertTriangle size={12} />}>
                Possible match
              </StatusChip>
              <span className="text-[12px] text-ink-400 tabular">
                {m.listName} · score {m.matchScore.toFixed(2)}
              </span>
              {m.jevFalsePositiveProb !== null && (
                <span className="ml-auto rounded-md bg-agent-soft px-2 py-0.5 font-mono text-[11px] text-agent tabular">
                  Jev FP {Math.round(m.jevFalsePositiveProb * 100)}%
                </span>
              )}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 text-[12px]">
              <div className="rounded-lg bg-ink-50 p-2.5">
                <p className="text-ink-400">{m.subjectRole ?? 'Subject'}</p>
                <p className="mt-0.5 font-medium text-ink-900">{m.subjectName}</p>
                <p className="text-ink-500">
                  {m.subjectBirthYear ? `b. ${m.subjectBirthYear}` : 'DOB n/a'}
                  {m.subjectNationality ? ` · ${m.subjectNationality}` : ''}
                </p>
              </div>
              <div className="rounded-lg bg-ink-50 p-2.5">
                <p className="text-ink-400">List entry</p>
                <p className="mt-0.5 font-medium text-ink-900">{m.matchedName}</p>
                <p className="text-ink-500">
                  {m.matchedBirthYear ? `b. ${m.matchedBirthYear}` : 'DOB n/a'}
                  {m.matchedNationality ? ` · ${m.matchedNationality}` : ''}
                </p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busyAction}
                data-testid={`dismiss-match-${m.id}`}
                onClick={() => onResolveMatch(m.id, 'false_positive')}
                className="btn-press rounded-lg bg-ink-950 px-2.5 py-1.5 text-[12px] font-medium text-white hover:bg-ink-800"
              >
                Confirm false positive
              </button>
              <button
                type="button"
                disabled={busyAction}
                data-testid={`confirm-match-${m.id}`}
                onClick={() => onResolveMatch(m.id, 'confirmed_match')}
                className="btn-press rounded-lg border border-declined/30 px-2.5 py-1.5 text-[12px] font-medium text-declined hover:bg-declined-soft"
              >
                Confirm match
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => onResolveMatch(m.id, 'escalated')}
                className="btn-press rounded-lg border border-border px-2.5 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-50"
              >
                Escalate
              </button>
            </div>
          </div>
        ))}

        <div className="surface-card overflow-hidden" data-testid="evidence-list">
          <p className="border-b border-border px-4 py-2.5 font-mono text-[10.5px] tracking-wider text-ink-400 uppercase tabular">
            Evidence · {evidence.length} source{evidence.length === 1 ? '' : 's'}
          </p>
          {evidence.length === 0 ? (
            <p className="p-4 text-ink-400">No evidence stored yet.</p>
          ) : (
            evidence.map((ev) => (
              <button
                key={ev.id}
                type="button"
                data-testid={`evidence-item-${ev.citationNumber}`}
                onClick={() => onOpenEvidence(ev.id)}
                className="flex w-full items-start gap-3 border-b border-border px-4 py-2.5 text-left transition-colors last:border-0 hover:bg-ink-50"
              >
                <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded bg-brand-soft font-mono text-[10px] font-semibold text-brand tabular">
                  {ev.citationNumber}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-ink-900">{ev.title}</span>
                  <span className="block text-[12px] text-ink-400">{ev.source}</span>
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
