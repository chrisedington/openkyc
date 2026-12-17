import { GitBranch, Layers, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { flushSync } from 'react-dom';
import {
  isAdminRole,
  STARTER_KYC_WORKFLOW,
  type WorkflowBranchRule,
  type WorkflowDefinition,
  type WorkflowStepKind,
} from '@openkyc/core/browser';
import { QuestionnaireBuilder } from '../components/flows/QuestionnaireBuilder.tsx';
import { focusStepUp, StepUpBanner } from '../components/settings/StepUpBanner.tsx';
import { StatusChip, SubjectBadge } from '../components/StatusChip.tsx';
import { apiFetch } from '../lib/api.ts';
import { hasPassword, type MePayload } from '../components/AppShell.tsx';
import {
  ChangedMark,
  PublishButton,
  PublishNotice,
  UnpublishedChanges,
  usePublish,
  withPublished,
} from '../components/Publishing.tsx';
import { useDrafts } from '../lib/use-drafts.ts';
import { useSavedList } from '../lib/use-saved-list.ts';
import { SavedListState } from '../components/SavedListState.tsx';
import { LeaveGuard } from '../components/LeaveGuard.tsx';

interface WorkflowRecord {
  id: string;
  slug: string;
  version: number;
  name: string;
  subjectType: 'person' | 'business';
  mode: 'simple' | 'advanced';
  definition: WorkflowDefinition;
}

const ALL_STEP_OPTIONS: Array<{
  kind: WorkflowStepKind;
  label: string;
  interactive: boolean;
  desc: string;
  /** Offered only to flows for this kind of subject. */
  only?: 'person';
}> = [
  {
    kind: 'id_document',
    label: 'Identity document (MRZ + OCR)',
    interactive: true,
    desc: 'Passport, national ID, or driver licence',
  },
  {
    kind: 'liveness_selfie',
    label: 'Quick selfie & liveness',
    interactive: true,
    desc: 'Live camera check + face similarity',
  },
  {
    kind: 'proof_of_address',
    label: 'Proof of address',
    interactive: true,
    desc: 'Utility bill or bank statement within policy window',
  },
  {
    kind: 'questionnaire',
    label: 'Custom questionnaire',
    interactive: true,
    desc: 'Source of funds, EDD, or business intake form',
  },
  {
    kind: 'company_details',
    label: 'Company details & website',
    interactive: true,
    desc: 'Legal name, reg no., jurisdiction, activity',
  },
  {
    kind: 'registry_ownership',
    label: 'Registry & UBO ownership',
    interactive: true,
    desc: 'Official registry lookup + holding company resolution',
  },
  {
    kind: 'corporate_documents',
    label: 'Corporate documents',
    interactive: true,
    desc: 'Certificate of incorporation or shareholder register',
  },
  {
    kind: 'sanctions_screening',
    label: 'Sanctions & PEP screening',
    interactive: false,
    desc: 'Automatic watchlist screening on all subjects & UBOs',
  },
  {
    kind: 'adverse_media',
    label: 'Adverse media search',
    interactive: false,
    desc: 'Global news screening with Jev relevance scoring',
  },
  {
    kind: 'device_ip',
    label: 'Device & IP intelligence',
    interactive: false,
    desc: 'VPN/Tor/datacenter, distance, and duplicate fingerprint check',
  },
  {
    kind: 'identity_records',
    label: 'Records check',
    interactive: false,
    desc: 'Name, date of birth, ID number and address against government and credit records. Billed per check by the provider',
    only: 'person',
  },
];

const pickWorkflows = (response: { workflows: WorkflowRecord[] }) => response.workflows;

export function FlowsPage({ me }: { me: MePayload }) {
  const [section, setSection] = useState<'workflows' | 'questionnaires'>('workflows');
  const [unpublishedQuestionnaires, setUnpublishedQuestionnaires] = useState<string[]>([]);
  const { list, setList, load, reload } = useSavedList('/api/v1/workflows', pickWorkflows);
  const drafts = useDrafts(list, STARTER_KYC_WORKFLOW);
  const selected = drafts.current;
  const setSelected = drafts.edit;
  const [stepUpOk, setStepUpOk] = useState(me.security.stepUpActive);
  const needStepUp = () => {
    flushSync(() => setStepUpOk(false));
    focusStepUp();
  };
  const { busy, notice, publish } = usePublish(needStepUp);
  const canPublish = isAdminRole(me.user.role);

  const toggleStep = (kind: WorkflowStepKind) => {
    const exists = selected.steps.find((s) => s.kind === kind);
    if (exists) {
      setSelected({
        ...selected,
        steps: selected.steps.map((s) => (s.kind === kind ? { ...s, enabled: !s.enabled } : s)),
      });
    } else {
      const opt = ALL_STEP_OPTIONS.find((o) => o.kind === kind)!;
      setSelected({
        ...selected,
        steps: [
          ...selected.steps,
          {
            id: `s-${kind}-${Date.now()}`,
            kind,
            label: opt.label,
            enabled: true,
            required: true,
            interactive: opt.interactive,
          },
        ],
      });
    }
  };

  const addBranch = () => {
    const newBranch: WorkflowBranchRule = {
      id: `br-${Date.now()}`,
      name: 'New conditional branch',
      sourceNodeId: selected.steps[0]?.id ?? 's-id',
      condition: { kind: 'risk_score_gte', threshold: 50 },
      action: { kind: 'route_review', reason: 'Elevated risk score requires human compliance review.' },
    };
    setSelected({ ...selected, mode: 'advanced', branches: [...selected.branches, newBranch] });
  };

  const removeBranch = (id: string) => {
    setSelected({ ...selected, branches: selected.branches.filter((b) => b.id !== id) });
  };

  const publishWorkflow = async () => {
    const row = await publish(async () => {
      const res = await apiFetch<{ workflow: WorkflowRecord }>('/api/v1/workflows', {
        method: 'POST',
        body: JSON.stringify(selected),
      });
      return res.workflow;
    });
    if (!row) return;
    setList((rows) => withPublished(rows, row));
    drafts.published(row.slug);
  };

  return (
    <div className="p-6" data-testid="flows-page">
      <LeaveGuard unpublished={[...drafts.unpublished.map((wf) => wf.name), ...unpublishedQuestionnaires]} />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="heading-balance text-[20px] font-semibold tracking-tight text-ink-950">
            Verification flows & questionnaires
          </h1>
          <p className="mt-0.5 text-[13px] text-ink-500">
            Configure modular verification journeys in Simple mode, or switch to Advanced mode for conditional
            branching.
          </p>
        </div>

        <div className="flex rounded-xl border border-border bg-white p-0.5 text-[13px]">
          <button
            type="button"
            data-testid="flows-tab-workflows"
            onClick={() => setSection('workflows')}
            className={`rounded-lg px-3.5 py-1.5 font-medium ${
              section === 'workflows' ? 'bg-ink-950 text-white' : 'text-ink-600 hover:text-ink-950'
            }`}
          >
            Workflows
          </button>
          <button
            type="button"
            data-testid="flows-tab-questionnaires"
            onClick={() => setSection('questionnaires')}
            className={`rounded-lg px-3.5 py-1.5 font-medium ${
              section === 'questionnaires' ? 'bg-ink-950 text-white' : 'text-ink-600 hover:text-ink-950'
            }`}
          >
            Questionnaires
          </button>
        </div>
      </div>

      {canPublish && (
        <div className="mt-5">
          <StepUpBanner
            keepEditorOpen
            active={stepUpOk}
            hasPassword={hasPassword(me)}
            onConfirmed={() => setStepUpOk(true)}
          />
        </div>
      )}

      {/* Both editors stay mounted, so moving between them keeps what each has not published. */}
      <div className="mt-6" hidden={section !== 'questionnaires'}>
        <QuestionnaireBuilder
          canPublish={canPublish}
          onUnpublished={setUnpublishedQuestionnaires}
          onStepUpNeeded={needStepUp}
        />
      </div>
      <div hidden={section !== 'workflows'} className="mt-6">
        <SavedListState load={load} what="Workflows" testId="workflows" onRetry={() => void reload()} />
        {load === 'ready' && (
          <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
            {/* Saved workflow list */}
            <div className="surface-card p-3 space-y-1.5 self-start">
              <p className="px-2 py-1 font-mono text-[10px] tracking-wider text-ink-500 uppercase">
                Saved workflows
              </p>
              {list.map((wf) => (
                <button
                  key={wf.id}
                  type="button"
                  data-testid={`select-workflow-${wf.slug}`}
                  aria-pressed={drafts.slug === wf.slug}
                  onClick={() => drafts.select(wf.slug)}
                  className={`w-full rounded-xl p-2.5 text-left transition-colors ${
                    drafts.slug === wf.slug ? 'bg-ink-950 text-white' : 'hover:bg-ink-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate font-medium text-[13px]">{wf.name}</span>
                      {drafts.changed(wf.slug) && <ChangedMark testId={`workflow-changed-${wf.slug}`} />}
                    </span>
                    <span className="font-mono text-[11px] opacity-75">v{wf.version}</span>
                  </div>
                  <div className="mt-1 flex items-center gap-1.5">
                    <SubjectBadge type={wf.subjectType} />
                    <span className="text-[11px] opacity-75 capitalize">{wf.mode}</span>
                  </div>
                </button>
              ))}
            </div>

            {/* Workflow Editor: read-only for anyone who cannot publish it. */}
            <fieldset
              disabled={!canPublish}
              data-testid="workflow-editor"
              className="surface-card min-w-0 p-6 space-y-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
                {/* The name keeps room to be read; the controls move under it when there is not enough. The note on
                  unpublished changes sits under the name, so it never moves Publish. */}
                <div className="min-w-0 flex-[1_1_22rem]">
                  <div className="flex items-center gap-2">
                    <input
                      value={selected.name}
                      onChange={(e) => setSelected({ ...selected, name: e.target.value })}
                      data-testid="workflow-name-input"
                      aria-label="Workflow name"
                      placeholder="Name this workflow"
                      className="w-full min-w-[12ch] max-w-lg field-sizing-content supports-[field-sizing:content]:w-auto rounded-lg border border-transparent bg-transparent text-[17px] font-semibold text-ink-950 enabled:hover:border-border focus:border-brand px-1 -ml-1"
                    />
                    <StatusChip tone="brand" size="xs">
                      v{selected.version}
                    </StatusChip>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[12.5px] text-ink-500">
                    <p>
                      Slug: <span className="font-mono">{selected.slug}</span> · Subject:{' '}
                      <span className="uppercase font-mono">{selected.subjectType}</span>
                    </p>
                    {drafts.changed(drafts.slug) && (
                      <UnpublishedChanges onDiscard={drafts.discard} testId="workflow-unpublished" />
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex rounded-xl border border-border bg-ink-50 p-0.5 text-[12px]">
                    <button
                      type="button"
                      data-testid="workflow-mode-simple"
                      onClick={() => setSelected({ ...selected, mode: 'simple' })}
                      className={`flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium ${
                        selected.mode === 'simple' ? 'bg-white text-ink-950 shadow-sm' : 'text-ink-500'
                      }`}
                    >
                      <SlidersHorizontal size={12} /> Simple
                    </button>
                    <button
                      type="button"
                      data-testid="workflow-mode-advanced"
                      onClick={() => setSelected({ ...selected, mode: 'advanced' })}
                      className={`flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium ${
                        selected.mode === 'advanced' ? 'bg-white text-ink-950 shadow-sm' : 'text-ink-500'
                      }`}
                    >
                      <GitBranch size={12} /> Advanced
                    </button>
                  </div>

                  <PublishButton
                    canPublish={canPublish}
                    busy={busy}
                    label="Publish version"
                    testId="publish-workflow-button"
                    onPublish={publishWorkflow}
                  />
                </div>
              </div>

              <PublishNotice notice={notice} testId="workflow-saved-banner" />

              {/* Step toggles (Simple & Visual Pipeline preview) */}
              <div>
                <h3 className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
                  <Layers size={15} className="text-brand" /> Verification modules
                </h3>
                <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                  {ALL_STEP_OPTIONS.filter((opt) => !opt.only || opt.only === selected.subjectType).map(
                    (opt) => {
                      const activeStep = selected.steps.find((s) => s.kind === opt.kind && s.enabled);
                      return (
                        <button
                          key={opt.kind}
                          type="button"
                          data-testid={`workflow-step-${opt.kind}`}
                          onClick={() => toggleStep(opt.kind)}
                          className={`flex items-start justify-between gap-3 rounded-xl border p-3.5 text-left transition-colors ${
                            activeStep
                              ? 'border-brand/40 bg-brand-soft/40'
                              : 'border-border bg-white enabled:hover:bg-ink-50'
                          }`}
                        >
                          <div>
                            <p className="font-medium text-ink-950">{opt.label}</p>
                            <p className="mt-0.5 text-[12px] text-ink-500">{opt.desc}</p>
                            <span className="mt-1.5 inline-block font-mono text-[10px] text-ink-500 uppercase">
                              {opt.interactive ? 'Applicant step' : 'Automatic backend check'}
                            </span>
                          </div>
                          <span
                            className={`mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                              activeStep ? 'bg-brand justify-end' : 'bg-ink-200 justify-start'
                            }`}
                          >
                            <span className="size-4 rounded-full bg-white shadow-sm" />
                          </span>
                        </button>
                      );
                    },
                  )}
                </div>
              </div>

              {/* Advanced Mode Visual Flow & Conditional Branching */}
              {selected.mode === 'advanced' && (
                <div className="border-t border-border pt-5" data-testid="workflow-advanced-graph">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-[14px] font-semibold text-ink-950">Conditional branching graph</h3>
                      <p className="text-[12px] text-ink-500">
                        Evaluate country, risk scores, VPN flags, and questionnaire outcomes automatically.
                      </p>
                    </div>
                    {canPublish && (
                      <button
                        type="button"
                        onClick={addBranch}
                        data-testid="add-workflow-branch"
                        className="btn-press flex items-center gap-1.5 rounded-xl border border-border bg-white px-3 py-1.5 text-[12.5px] font-medium text-ink-800 hover:bg-ink-50"
                      >
                        <Plus size={14} /> Add branch rule
                      </button>
                    )}
                  </div>

                  {/* Visual pipeline nodes */}
                  <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-ink-50/70 p-4">
                    {selected.steps
                      .filter((s) => s.enabled)
                      .map((s, idx, arr) => (
                        <div key={s.id} className="flex items-center gap-2">
                          <div className="rounded-lg border border-border bg-white px-3 py-2 shadow-sm">
                            <p className="font-mono text-[10px] text-ink-500 uppercase">
                              {s.interactive ? 'Collect' : 'Check'}
                            </p>
                            <p className="text-[12.5px] font-medium text-ink-950">{s.label}</p>
                          </div>
                          {idx < arr.length - 1 && <span className="text-ink-500">→</span>}
                        </div>
                      ))}
                  </div>

                  <div className="mt-4 space-y-2.5">
                    {selected.branches.map((br) => (
                      <div
                        key={br.id}
                        className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-white p-3.5"
                      >
                        <input
                          value={br.name}
                          onChange={(e) =>
                            setSelected({
                              ...selected,
                              branches: selected.branches.map((b) =>
                                b.id === br.id ? { ...b, name: e.target.value } : b,
                              ),
                            })
                          }
                          aria-label="Branch name"
                          data-testid={`workflow-branch-name-${br.id}`}
                          className="min-w-[160px] flex-1 rounded-lg border border-border px-2.5 py-1.5 text-[13px] font-medium text-ink-950 disabled:border-transparent disabled:bg-transparent"
                        />
                        <span className="rounded-md bg-ink-50 px-2.5 py-1 font-mono text-[11.5px] text-ink-700">
                          IF {br.condition.kind.replace(/_/g, ' ')}
                        </span>
                        <span className="rounded-md bg-review-soft px-2.5 py-1 font-mono text-[11.5px] text-review">
                          THEN {br.action.kind.replace(/_/g, ' ')}
                        </span>
                        {canPublish && (
                          <button
                            type="button"
                            onClick={() => removeBranch(br.id)}
                            aria-label={`Remove ${br.name}`}
                            data-testid={`remove-workflow-branch-${br.id}`}
                            className="rounded-lg p-1.5 text-ink-500 hover:bg-declined-soft hover:text-declined"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </fieldset>
          </div>
        )}
      </div>
    </div>
  );
}
