import { GitBranch, Layers, SlidersHorizontal, Workflow } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  WorkflowDefinitionSchema,
  type WorkflowBranchRule,
  type WorkflowDefinition,
} from '@openkyc/core/browser';
import { apiFetch } from '../../lib/api.ts';
import { plural } from '../../lib/text.ts';
import { useDrafts } from '../../lib/use-drafts.ts';
import { useSavedList } from '../../lib/use-saved-list.ts';
import { useWindowFocus } from '../../lib/use-window-focus.ts';
import {
  DiscardedChanges,
  PublishBlocked,
  PublishButton,
  publishLabel,
  PublishNotice,
  UnpublishedChanges,
  usePublish,
  withPublished,
} from '../Publishing.tsx';
import { SavedItems } from '../SavedItems.tsx';
import { SavedListState } from '../SavedListState.tsx';
import { EmptyState } from '../States.tsx';
import { StatusChip } from '../StatusChip.tsx';
import { BranchRules } from './BranchRules.tsx';
import { FieldProblem } from './fields.tsx';
import { StepToggles } from './StepToggles.tsx';
import { useReportNames } from './use-report-names.ts';
import { SUBJECT_WORDS } from './words.ts';

interface WorkflowRecord {
  id: string;
  slug: string;
  version: number;
  name: string;
  subjectType: 'person' | 'business';
  mode: 'simple' | 'advanced';
  definition: WorkflowDefinition;
}

type View = 'simple' | 'advanced';

const pickWorkflows = (response: { workflows: WorkflowRecord[] }) => response.workflows;
// `mode` says which view a flow opens in, and follows from whether it has rules: not a change on its own.
const DRAFT_OPTIONS = { comparable: (wf: WorkflowDefinition): unknown => ({ ...wf, mode: undefined }) };

/** The workspace's flows: the steps a case goes through and the rules that run after them. */
export function WorkflowEditor({
  canPublish,
  onUnpublished,
  onStepUpNeeded,
}: {
  canPublish: boolean;
  /** Told the names of the flows with unpublished edits, whenever they change. */
  onUnpublished: (names: string[]) => void;
  onStepUpNeeded: () => void;
}) {
  const { list, setList, load, reload, refresh } = useSavedList('/api/v1/workflows', pickWorkflows);
  const drafts = useDrafts(list, undefined, DRAFT_OPTIONS);
  useReportNames(
    drafts.unpublished.map((wf) => wf.name),
    onUnpublished,
  );
  const { busy, noticeFor, clearNotice, publish } = usePublish(onStepUpNeeded);
  // Which view each flow is shown in. Looking at the other view changes nothing in the flow.
  const [views, setViews] = useState<Readonly<Record<string, View>>>({});
  const nameInput = useRef<HTMLInputElement>(null);

  const selected = drafts.current;
  const slug = drafts.slug;
  const saved = list.find((wf) => wf.slug === slug);
  const edited = slug !== undefined && drafts.changed(slug);
  const issues = useMemo(() => {
    const parsed = selected ? WorkflowDefinitionSchema.safeParse(selected) : null;
    return new Map(
      parsed?.success === false ? parsed.error.issues.map((i) => [i.path.join('.'), i.message]) : [],
    );
  }, [selected]);

  // Someone else may have published while this tab was away. With nothing edited here, show theirs.
  const nothingEdited = drafts.unpublished.length === 0 && !busy;
  useWindowFocus(
    useCallback(() => {
      if (nothingEdited) refresh();
    }, [nothingEdited, refresh]),
  );

  if (load !== 'ready') {
    return <SavedListState load={load} what="Flows" testId="workflows" onRetry={() => void reload()} />;
  }
  if (!selected || !saved || slug === undefined) {
    return (
      <div className="surface-card">
        <EmptyState icon={Workflow} title="No flows yet" testId="workflows-empty">
          A flow is the steps a case goes through. Each new workspace gets one for people and one for
          businesses; this one has none, so publish one through the API to start again.
        </EmptyState>
      </div>
    );
  }

  const view = views[slug] ?? selected.mode;
  const setView = (next: View) => setViews((all) => ({ ...all, [slug]: next }));
  const change = (next: WorkflowDefinition) => {
    clearNotice();
    drafts.edit(next);
  };
  const changeRules = (branches: WorkflowBranchRule[]) =>
    // A flow with rules opens on them the next time.
    change({ ...selected, branches, mode: branches.length > 0 ? 'advanced' : 'simple' });

  const publishWorkflow = async () => {
    const row = await publish(slug, async () => {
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

  const nameProblem = issues.get('name');
  return (
    <div className="grid gap-4 sm:gap-6 lg:grid-cols-[260px_1fr]">
      <SavedItems
        label="Flows"
        items={list}
        selected={slug}
        onSelect={drafts.select}
        changed={drafts.changed}
        disabled={busy}
        testId="workflow"
        changedTestId="workflow-changed"
        detail={(wf) => {
          const steps = wf.definition.steps.filter((step) => step.enabled).length;
          const rules = wf.definition.branches.length;
          return `${SUBJECT_WORDS[wf.subjectType]} · ${plural(steps, 'step', 'steps')}${
            rules > 0 ? ` · ${plural(rules, 'rule', 'rules')}` : ''
          }`;
        }}
      />

      <div data-testid="workflow-editor" className="surface-card min-w-0 space-y-6 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-border pb-4">
          {/* The name keeps room to be read; the controls move under it when there is not enough. The note on
              unpublished changes sits under the name, so it never moves Publish. */}
          <div className="min-w-0 flex-[1_1_22rem]">
            <div className="flex items-center gap-2">
              <input
                ref={nameInput}
                value={selected.name}
                onChange={(e) => change({ ...selected, name: e.target.value })}
                disabled={!canPublish || busy}
                data-testid="workflow-name-input"
                aria-label="Flow name"
                aria-invalid={Boolean(nameProblem)}
                aria-describedby={nameProblem ? 'workflow-name-problem' : undefined}
                placeholder="Name this flow"
                className={`-ml-1 w-full max-w-lg min-w-[12ch] rounded-lg border bg-transparent px-1 text-[17px] font-semibold text-ink-950 transition-colors field-sizing-content supports-[field-sizing:content]:w-auto ${
                  nameProblem ? 'border-declined' : 'border-transparent enabled:hover:border-border'
                } focus:border-ink-400`}
              />
              <StatusChip tone="brand" size="xs">
                v{saved.version}
              </StatusChip>
            </div>
            {nameProblem && (
              <FieldProblem id="workflow-name-problem" testId="workflow-name-error">
                {nameProblem}
              </FieldProblem>
            )}
            <div className="mt-0.5 flex min-h-5 flex-wrap items-center gap-x-3 text-[12.5px] text-ink-600">
              <p>
                {SUBJECT_WORDS[selected.subjectType]} ·{' '}
                <span className="font-mono text-[12px]">{selected.slug}</span>
              </p>
              {edited && (
                <UnpublishedChanges
                  onDiscard={() => {
                    clearNotice();
                    drafts.discard();
                  }}
                  disabled={busy}
                  testId="workflow-unpublished"
                />
              )}
              {!edited && drafts.discarded?.slug === slug && (
                <DiscardedChanges
                  onUndo={drafts.undoDiscard}
                  onForget={drafts.forgetDiscarded}
                  after={() => nameInput.current}
                  testId="workflow-discarded"
                />
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="How much of the flow to show"
              className="flex rounded-xl bg-ink-100/80 p-0.5 text-[12.5px]"
            >
              {(
                [
                  { id: 'simple', label: 'Simple', Icon: SlidersHorizontal },
                  { id: 'advanced', label: 'Advanced', Icon: GitBranch },
                ] as const
              ).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  data-testid={`workflow-mode-${id}`}
                  aria-pressed={view === id}
                  onClick={() => setView(id)}
                  className={`btn-press flex items-center gap-1.5 rounded-[10px] px-2.5 py-1.5 font-medium transition-colors ${
                    view === id ? 'bg-white text-ink-950 shadow-sm' : 'text-ink-600 hover:text-ink-950'
                  }`}
                >
                  <Icon size={12} aria-hidden /> {label}
                </button>
              ))}
            </div>

            <PublishButton
              canPublish={canPublish}
              busy={busy}
              disabled={!edited || issues.size > 0}
              label={publishLabel(edited, saved.version)}
              testId="publish-workflow-button"
              onPublish={publishWorkflow}
            />
          </div>
        </div>

        <PublishNotice notice={noticeFor(slug)} testId="workflow-saved-banner" />
        <PublishBlocked count={edited ? issues.size : 0} testId="workflow-issues" />

        {/* Held still while publishing, so nothing changed in that moment is lost to the published version. */}
        <div inert={busy} aria-busy={busy} className="space-y-6">
          <fieldset disabled={!canPublish} className="min-w-0">
            <h3 className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
              <Layers size={15} className="text-brand" aria-hidden /> Steps
            </h3>
            <StepToggles workflow={selected} published={saved.definition} onChange={change} />
          </fieldset>

          <BranchRules
            key={slug}
            workflow={selected}
            view={view}
            canEdit={canPublish}
            issues={issues}
            onChange={changeRules}
            onEditRules={() => setView('advanced')}
          />
        </div>
      </div>
    </div>
  );
}
