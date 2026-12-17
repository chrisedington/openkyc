import { ChevronRight, Loader2, Scale, Sparkles } from 'lucide-react';
import { RiskBadge } from '../StatusChip.tsx';
import { CheckIcon } from './CheckStatus.tsx';
import { Section, scrollToSection } from './Section.tsx';
import { isClosed, type CaseDetailPayload } from './types.ts';

/** The section that shows a check in full, for the summary's rows to link to. */
export const SECTION_FOR_CHECK: Record<string, string> = {
  id_document: 'identity',
  liveness_face: 'identity',
  proof_of_address: 'identity',
  identity_records: 'identity',
  company_registry: 'company',
  ownership_ubo: 'company',
  corporate_documents: 'company',
  business_activity: 'company',
  directors: 'company',
  sanctions_pep: 'screening',
  adverse_media: 'screening',
  device_ip: 'device',
  questionnaire: 'questionnaire',
};

export function SummarySection({
  data,
  investigating,
  onCite,
}: {
  data: CaseDetailPayload;
  investigating: boolean;
  onCite: (evidenceId: string) => void;
}) {
  const { recommendation, checks } = data;
  const numberOf = new Map(data.evidence.map((e) => [e.id, e.citationNumber]));
  const passed = checks.filter((c) => c.status === 'passed').length;

  return (
    <Section id="summary" title="Summary">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="surface-card border border-agent/20 p-5" data-testid="agent-recommendation-card">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex size-6 items-center justify-center rounded-md bg-agent-soft text-agent">
              <Sparkles size={14} />
            </span>
            <span className="font-medium text-ink-950">Recommendation</span>
            {data.agentRun && (
              <span className="ml-auto font-mono text-[11px] text-ink-500 tabular">
                {(data.agentRun.durationMs / 1000).toFixed(1)}s · {data.agentRun.toolCallCount} tool calls
              </span>
            )}
          </div>
          {recommendation ? (
            <>
              <p className="mt-3 text-[15px] font-semibold text-ink-950">{recommendation.headline}</p>
              <ul className="mt-2.5 space-y-2 leading-relaxed text-ink-600">
                {recommendation.claims.map((claim) => (
                  <li key={`${claim.text}-${claim.evidenceIds.join(',')}`} className="flex gap-2">
                    <span className="text-ink-500">–</span>
                    <span>
                      {claim.text}{' '}
                      {claim.evidenceIds.map((evId) => (
                        <button
                          key={evId}
                          type="button"
                          data-testid={`citation-${numberOf.get(evId) ?? evId}`}
                          onClick={() => onCite(evId)}
                          title="Show this source"
                          className="ml-0.5 rounded px-0.5 align-super font-mono text-[10.5px] font-semibold text-brand hover:bg-brand-soft"
                        >
                          [{numberOf.get(evId) ?? '?'}]
                        </button>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-3 text-[12px] text-ink-500">
                <Scale size={13} />
                <span>Risk</span>
                <RiskBadge level={recommendation.riskLevel} score={recommendation.riskScore} />
                {recommendation.policyNotes[0] && (
                  <span className="min-w-0 basis-full text-ink-500 sm:basis-auto">
                    {recommendation.policyNotes[0]}
                  </span>
                )}
              </div>
              <p className="mt-3 text-[11.5px] text-ink-500">
                The agent recommends. A person decides; every claim links to its source.
              </p>
            </>
          ) : investigating ? (
            <p className="mt-3 flex items-center gap-2 text-ink-500" data-testid="recommendation-pending">
              <Loader2 size={14} className="animate-spin text-agent" />
              Checking the case now. Findings appear here as soon as it finishes.
            </p>
          ) : (
            <p className="mt-3 text-ink-500" data-testid="recommendation-missing">
              {data.case.dataRemovedAt
                ? 'The recommendation was removed with the case’s personal data. The checks’ results remain.'
                : isClosed(data.case.state)
                  ? checks.length > 0
                    ? 'No recommendation is kept for this case.'
                    : 'The case closed before it was investigated.'
                  : 'No recommendation yet. The agent investigates once the applicant has sent everything.'}
            </p>
          )}
        </div>

        <div className="surface-card overflow-hidden" data-testid="checks-list">
          <p className="flex items-center justify-between border-b border-border px-4 py-2.5 text-[12px] text-ink-500">
            <span className="font-medium text-ink-800">Checks</span>
            {checks.length > 0 && (
              <span className="tabular">
                {passed} of {checks.length} passed
              </span>
            )}
          </p>
          {checks.length === 0 ? (
            <p className="p-4 text-ink-500">
              {investigating
                ? 'Checks are running.'
                : isClosed(data.case.state)
                  ? 'No checks ran before the case closed.'
                  : 'No checks have run yet.'}
            </p>
          ) : (
            checks.map((chk) => {
              const target = SECTION_FOR_CHECK[chk.kind];
              return (
                <button
                  key={chk.id}
                  type="button"
                  disabled={!target}
                  onClick={() => target && scrollToSection(target)}
                  data-testid={`check-row-${chk.kind}`}
                  className="group flex w-full items-start gap-3 border-b border-border px-4 py-2.5 text-left transition-colors last:border-0 enabled:hover:bg-ink-50"
                >
                  <span className="mt-0.5">
                    <CheckIcon status={chk.status} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-ink-900">{chk.label}</span>
                    <span className="line-clamp-2 block text-[12px] text-ink-500">{chk.detail}</span>
                  </span>
                  {target && (
                    <ChevronRight
                      size={14}
                      className="mt-1 shrink-0 text-ink-500 transition-transform group-hover:translate-x-0.5 group-hover:text-ink-800"
                    />
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </Section>
  );
}
