import { Building2, Check, Download, FileText, UserRound, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { AgentTracePanel } from '../components/case/AgentTracePanel.tsx';
import {
  CaseIdentityTab,
  CaseNotesAndAuditTab,
  CaseQuestionnaireTab,
  CaseScreeningTab,
} from '../components/case/CaseExtraTabs.tsx';
import { CaseOverviewTab } from '../components/case/CaseOverviewTab.tsx';
import { DeviceIpPanel } from '../components/case/DeviceIpPanel.tsx';
import { OwnershipTreePanel } from '../components/case/OwnershipTreePanel.tsx';
import type { CaseDetailPayload, EvidenceRow } from '../components/case/types.ts';
import { CaseStateChip, SubjectBadge } from '../components/StatusChip.tsx';
import { apiFetch, ApiError } from '../lib/api.ts';

type DetailTab =
  'overview' | 'identity' | 'ownership' | 'screening' | 'questionnaire' | 'device' | 'trace' | 'audit';

export function CaseDetailPage({ onCrumbs }: { onCrumbs?: (crumbs: string[]) => void }) {
  const { id } = useParams();
  const [data, setData] = useState<CaseDetailPayload | null>(null);
  const [tab, setTab] = useState<DetailTab>('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  const [actionModal, setActionModal] = useState<null | 'approve' | 'decline' | 'rfi'>(null);
  const [reason, setReason] = useState('');
  const [rfiSteps, setRfiSteps] = useState<string[]>(['proof_of_address']);
  const [selectedEvidence, setSelectedEvidence] = useState<(EvidenceRow & { payload?: unknown }) | null>(
    null,
  );

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<CaseDetailPayload>(`/api/v1/cases/${id}`);
      setData(res);
      onCrumbs?.(['Cases', res.case.referenceCode]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load case.');
    } finally {
      setLoading(false);
    }
  }, [id, onCrumbs]);

  useEffect(() => {
    if (!id) return;
    let active = true;
    apiFetch<CaseDetailPayload>(`/api/v1/cases/${id}`)
      .then((res) => {
        if (!active) return;
        setData(res);
        setError('');
        onCrumbs?.(['Cases', res.case.referenceCode]);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiError ? err.message : 'Unable to load case.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, onCrumbs]);

  const openEvidence = async (evId: string) => {
    if (!id) return;
    try {
      const res = await apiFetch<{ evidence: EvidenceRow & { payload?: unknown } }>(
        `/api/v1/cases/${id}/evidence/${evId}`,
      );
      setSelectedEvidence(res.evidence);
    } catch {
      const fallback = data?.evidence.find((e) => e.id === evId);
      if (fallback) setSelectedEvidence(fallback);
    }
  };

  const handleResolveMatch = async (
    matchId: string,
    status: 'false_positive' | 'confirmed_match' | 'escalated',
  ) => {
    if (!id) return;
    setBusyAction(true);
    try {
      await apiFetch(`/api/v1/cases/${id}/screening/${matchId}/resolve`, {
        method: 'POST',
        body: JSON.stringify({
          status,
          reason:
            status === 'false_positive'
              ? 'Reviewer confirmed biographical mismatch (birth year / nationality differ).'
              : status === 'confirmed_match'
                ? 'Reviewer confirmed identity match against watchlist entry.'
                : 'Escalated to senior compliance reviewer.',
        }),
      });
      await load();
    } finally {
      setBusyAction(false);
    }
  };

  const submitActionModal = async () => {
    if (!id || !actionModal || reason.trim().length < 3) return;
    setBusyAction(true);
    setError('');
    try {
      if (actionModal === 'rfi') {
        await apiFetch(`/api/v1/cases/${id}/request-info`, {
          method: 'POST',
          body: JSON.stringify({ reason: reason.trim(), requestedSteps: rfiSteps }),
        });
      } else {
        await apiFetch(`/api/v1/cases/${id}/decide`, {
          method: 'POST',
          body: JSON.stringify({
            outcome: actionModal === 'approve' ? 'approved' : 'declined',
            reason: reason.trim(),
          }),
        });
      }
      setActionModal(null);
      setReason('');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Action failed.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSecondApproval = async (action: 'confirmed' | 'disagreed') => {
    if (!id) return;
    setBusyAction(true);
    try {
      await apiFetch(`/api/v1/cases/${id}/second-approval`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          reason:
            action === 'confirmed'
              ? 'Second approver confirmed decision.'
              : 'Returned for further evidence check.',
        }),
      });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Second approval failed.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleExport = async () => {
    if (!id) return;
    const bundle = await apiFetch<Record<string, unknown>>(`/api/v1/cases/${id}/export`);
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${data?.case.referenceCode ?? id}-export.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading && !data) return <div className="p-8 text-ink-400">Loading case file…</div>;
  if (!data || !id) return <div className="p-8 text-declined">{error || 'Case not found.'}</div>;

  const { case: cRow, subject, screeningMatches } = data;
  const isFinal = ['approved', 'declined', 'expired', 'withdrawn'].includes(cRow.state);
  const pendingCount = screeningMatches.filter(
    (m) => m.status === 'pending' || m.status === 'escalated',
  ).length;

  const tabs: Array<{ id: DetailTab; label: string; badge?: number }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'identity', label: cRow.subjectType === 'person' ? 'Identity & PoA' : 'Documents' },
    ...(cRow.subjectType === 'business'
      ? [{ id: 'ownership' as const, label: 'Ownership', badge: data.ownershipNodes.length }]
      : []),
    { id: 'screening', label: 'Screening', badge: pendingCount > 0 ? pendingCount : undefined },
    { id: 'questionnaire', label: 'Questionnaire' },
    { id: 'device', label: 'Device & IP' },
    { id: 'trace', label: 'Agent trace', badge: data.agentTraces.length || undefined },
    { id: 'audit', label: 'Notes & Audit', badge: data.auditEvents.length },
  ];

  return (
    <div className="flex flex-col" data-testid="case-detail-page">
      <div className="border-b border-border bg-white px-6 pt-5 pb-4">
        {error && (
          <div className="mb-3 rounded-lg bg-declined-soft px-3.5 py-2 text-[13px] text-declined">
            {error}
          </div>
        )}
        {subject?.erasedAt && (
          <div
            className="mb-3 rounded-lg bg-ink-50 px-3.5 py-2 text-[13px] text-ink-600"
            data-testid="case-subject-erased"
          >
            This {cRow.subjectType === 'business' ? 'business' : 'person'}’s data was erased on{' '}
            {new Date(subject.erasedAt).toLocaleDateString()}. The outcome, the checks’ results, decisions,
            notes and the audit log remain.
          </div>
        )}

        <div className="flex flex-wrap items-start gap-4">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-ink-100 text-ink-700">
            {cRow.subjectType === 'business' ? <Building2 size={20} /> : <UserRound size={20} />}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1
                className="text-[18px] font-semibold tracking-tight text-ink-950"
                data-testid="case-subject-name"
              >
                {subject?.displayName ?? cRow.referenceCode}
              </h1>
              <SubjectBadge type={cRow.subjectType} />
              <CaseStateChip state={cRow.state} />
            </div>
            <p className="mt-1 text-[12.5px] text-ink-500">
              {subject?.registrationNumber ? (
                <>
                  Company no. <span className="tabular font-mono">{subject.registrationNumber}</span> ·{' '}
                </>
              ) : null}
              {subject?.jurisdiction ? `${subject.jurisdiction} · ` : ''}
              <span className="font-mono">{cRow.referenceCode}</span> ·{' '}
              <span className="font-mono text-[12px]">
                {cRow.policySnapshot.slug} v{cRow.policySnapshot.version}
              </span>
            </p>
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExport}
              data-testid="export-case-button"
              className="btn-press flex items-center gap-1.5 rounded-xl border border-border bg-white px-3 py-1.5 text-[12.5px] font-medium text-ink-600 hover:bg-ink-50"
            >
              <Download size={13} /> Export
            </button>

            {!isFinal && cRow.state !== 'awaiting_second_approval' && (
              <>
                <button
                  type="button"
                  onClick={() => setActionModal('rfi')}
                  data-testid="request-info-button"
                  className="btn-press rounded-xl border border-border bg-white px-3 py-1.5 text-[13px] font-medium text-ink-700 hover:bg-ink-50"
                >
                  Request info
                </button>
                <button
                  type="button"
                  onClick={() => setActionModal('decline')}
                  data-testid="decline-case-button"
                  className="btn-press rounded-xl border border-border bg-white px-3 py-1.5 text-[13px] font-medium text-declined hover:bg-declined-soft/60"
                >
                  Decline
                </button>
                <button
                  type="button"
                  onClick={() => setActionModal('approve')}
                  data-testid="approve-case-button"
                  className="btn-press flex items-center gap-1.5 rounded-xl bg-ink-950 px-3.5 py-1.5 text-[13px] font-medium text-white hover:bg-ink-800"
                >
                  <Check size={14} strokeWidth={2.25} /> Approve
                </button>
              </>
            )}
          </div>
        </div>

        {cRow.state === 'awaiting_second_approval' && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-review/30 bg-review-soft/60 px-4 py-3">
            <p className="text-[13px] font-medium text-review">
              Awaiting second approval for proposed outcome:{' '}
              <span className="uppercase">{cRow.pendingOutcome}</span>. A different senior reviewer must
              confirm.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => handleSecondApproval('disagreed')}
                data-testid="second-approval-disagree"
                className="btn-press rounded-lg border border-border bg-white px-3 py-1.5 text-[12.5px] font-medium text-ink-700"
              >
                Disagree & return
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => handleSecondApproval('confirmed')}
                data-testid="second-approval-confirm"
                className="btn-press rounded-lg bg-ink-950 px-3 py-1.5 text-[12.5px] font-medium text-white"
              >
                Confirm decision
              </button>
            </div>
          </div>
        )}

        <div className="mt-4 flex gap-1 overflow-x-auto border-t border-border pt-3" role="tablist">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              data-testid={`case-tab-${t.id}`}
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-medium whitespace-nowrap ${
                tab === t.id ? 'bg-ink-950 text-white' : 'text-ink-600 hover:bg-ink-100/70'
              }`}
            >
              {t.label}
              {t.badge !== undefined && (
                <span
                  className={`rounded-full px-1.5 font-mono text-[10.5px] tabular ${
                    tab === t.id ? 'bg-white/20 text-white' : 'bg-ink-100 text-ink-600'
                  }`}
                >
                  {t.badge}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="p-4 sm:p-6">
        {tab === 'overview' && (
          <CaseOverviewTab
            data={data}
            busyAction={busyAction}
            onOpenEvidence={openEvidence}
            onResolveMatch={handleResolveMatch}
          />
        )}
        {tab === 'identity' && <CaseIdentityTab data={data} />}
        {tab === 'ownership' && (
          <OwnershipTreePanel
            nodes={data.ownershipNodes}
            thresholdPercent={cRow.policySnapshot.uboThresholdPercent}
          />
        )}
        {tab === 'screening' && <CaseScreeningTab data={data} />}
        {tab === 'questionnaire' && <CaseQuestionnaireTab data={data} />}
        {tab === 'device' && <DeviceIpPanel report={data.deviceIpReport} />}
        {tab === 'trace' && <AgentTracePanel run={data.agentRun} traces={data.agentTraces} />}
        {tab === 'audit' && <CaseNotesAndAuditTab caseId={id} data={data} onReload={load} />}
      </div>

      {actionModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/35 p-4"
          data-testid="decision-modal"
        >
          <div className="surface-float w-full max-w-md p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-[16px] font-semibold text-ink-950">
                {actionModal === 'approve'
                  ? 'Approve verification case'
                  : actionModal === 'decline'
                    ? 'Decline verification case'
                    : 'Request more information'}
              </h2>
              <button
                type="button"
                onClick={() => setActionModal(null)}
                className="text-ink-400 hover:text-ink-700"
              >
                <X size={16} />
              </button>
            </div>
            <p className="mt-1 text-[13px] text-ink-500">
              Your written reason is recorded permanently in the append-only audit log.
            </p>

            {actionModal === 'rfi' && (
              <div className="mt-4 space-y-1.5">
                <p className="text-[12px] font-medium text-ink-700">
                  Steps to resubmit (applicant skips everything else)
                </p>
                {(
                  [
                    'id_document',
                    'liveness_selfie',
                    'proof_of_address',
                    'corporate_documents',
                    'questionnaire',
                  ] as const
                ).map((step) => (
                  <label key={step} className="flex items-center gap-2 text-[13px] text-ink-700">
                    <input
                      type="checkbox"
                      checked={rfiSteps.includes(step)}
                      onChange={(e) =>
                        setRfiSteps((prev) =>
                          e.target.checked ? [...prev, step] : prev.filter((s) => s !== step),
                        )
                      }
                    />
                    {step.replace(/_/g, ' ')}
                  </label>
                ))}
              </div>
            )}

            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Write your clear compliance reason…"
              data-testid="decision-reason-input"
              className="mt-4 w-full rounded-xl border border-border p-3 text-[13px] text-ink-950"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActionModal(null)}
                className="rounded-xl border border-border px-4 py-2 text-[13px] font-medium text-ink-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction || reason.trim().length < 3}
                onClick={submitActionModal}
                data-testid="confirm-decision-button"
                className={`btn-press rounded-xl px-4 py-2 text-[13px] font-medium text-white disabled:opacity-50 ${
                  actionModal === 'decline' ? 'bg-declined' : 'bg-ink-950'
                }`}
              >
                {busyAction ? 'Saving…' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedEvidence && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-ink-950/25"
          onClick={() => setSelectedEvidence(null)}
          data-testid="evidence-drawer"
        >
          <div
            className="flex h-full w-full max-w-md flex-col bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <span className="flex size-6 items-center justify-center rounded bg-brand-soft font-mono text-[11px] font-semibold text-brand">
                  {selectedEvidence.citationNumber}
                </span>
                <h3 className="font-semibold text-ink-950">{selectedEvidence.title}</h3>
              </div>
              <button type="button" onClick={() => setSelectedEvidence(null)} className="text-ink-400">
                <X size={16} />
              </button>
            </div>
            <p className="mt-2 flex items-center gap-1.5 text-[12px] text-ink-500">
              <FileText size={13} /> {selectedEvidence.source} · Viewed event recorded in audit log
            </p>
            <pre className="mt-4 flex-1 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-ink-50 p-4 font-mono text-[11.5px] text-ink-700">
              {JSON.stringify(selectedEvidence.payload ?? selectedEvidence.metadata, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
