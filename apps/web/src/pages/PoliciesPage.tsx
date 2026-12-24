import { ArrowRight, Braces, ScrollText } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link } from 'react-router';
import { isAdminRole, PolicyConfigSchema, type PolicyConfig } from '@openkyc/core/browser';
import { hasPassword, type MePayload } from '../components/AppShell.tsx';
import {
  DiscardedChanges,
  PublishBlocked,
  PublishButton,
  publishLabel,
  PublishNotice,
  UnpublishedChanges,
  usePublish,
  withPublished,
} from '../components/Publishing.tsx';
import { LeaveGuard } from '../components/LeaveGuard.tsx';
import { SavedItems } from '../components/SavedItems.tsx';
import { EmptyState } from '../components/States.tsx';
import { StatusChip } from '../components/StatusChip.tsx';
import { CountryCodesField } from '../components/policy/CountryCodesField.tsx';
import { comparablePolicy, PolicyRules } from '../components/policy/PolicyRules.tsx';
import type { ProvidersResponse } from '../components/providers/types.ts';
import { apiFetch } from '../lib/api.ts';
import { useDrafts } from '../lib/use-drafts.ts';
import { useSavedList } from '../lib/use-saved-list.ts';
import { useWindowFocus } from '../lib/use-window-focus.ts';
import { SavedListState } from '../components/SavedListState.tsx';
import { focusStepUp, StepUpBanner } from '../components/settings/StepUpBanner.tsx';

interface PolicyRow {
  id: string;
  slug: string;
  version: number;
  name: string;
  subjectType: 'person' | 'business';
  config: PolicyConfig;
}

const pickPolicies = (response: { policies: PolicyRow[] }) => response.policies;
const DRAFT_OPTIONS = { comparable: comparablePolicy };

/** The workspace's policies, each edited as a draft and published as a new version. */
export function PoliciesPage({ me }: { me: MePayload }) {
  const { list, setList, load, reload, refresh } = useSavedList('/api/v1/policies', pickPolicies);
  // Fields hold their text as typed; a new key remounts them after a discard, an undo or a publish.
  const [resets, setResets] = useState(0);
  const [stepUpOk, setStepUpOk] = useState(me.security.stepUpActive);
  const needStepUp = () => {
    flushSync(() => setStepUpOk(false));
    focusStepUp();
  };
  const { busy, noticeFor, clearNotice, publish } = usePublish(needStepUp);
  const canEdit = isAdminRole(me.user.role);
  const heading = useRef<HTMLHeadingElement>(null);

  // How many models can judge, for the rule that asks for two or more, as the investigation counts
  // them: a model set up that cannot be asked counts as none. Read again when the page comes back into
  // view, since Providers opens in another tab. Left out if it cannot be read.
  const [judgingModels, setJudgingModels] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    const read = () =>
      apiFetch<Pick<ProvidersResponse, 'models'>>('/api/v1/providers')
        .then((res) => {
          if (active) setJudgingModels(res.models.judges.filter((j) => j.kind !== 'unavailable').length);
        })
        .catch(() => {});
    const onVisible = () => {
      if (document.visibilityState === 'visible') void read();
    };
    void read();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const drafts = useDrafts(
    useMemo(() => list.map((p) => ({ slug: p.slug, definition: p.config })), [list]),
    undefined,
    DRAFT_OPTIONS,
  );
  const slug = drafts.slug;
  const saved = list.find((p) => p.slug === slug);
  const draft = drafts.current;
  const edited = slug !== undefined && drafts.changed(slug);
  const issues = useMemo(() => {
    const parsed = draft ? PolicyConfigSchema.safeParse(draft) : null;
    return new Map(
      parsed?.success === false ? parsed.error.issues.map((i) => [i.path.join('.'), i.message]) : [],
    );
  }, [draft]);

  // Someone else may have published while this tab was away. With nothing edited here, show theirs.
  const nothingEdited = drafts.unpublished.length === 0 && !busy;
  useWindowFocus(
    useCallback(() => {
      if (nothingEdited) refresh();
    }, [nothingEdited, refresh]),
  );

  const change = (next: PolicyConfig) => {
    clearNotice();
    drafts.edit(next);
  };
  const discard = () => {
    clearNotice();
    drafts.discard();
    setResets((n) => n + 1);
  };
  const undoDiscard = () => {
    drafts.undoDiscard();
    setResets((n) => n + 1);
  };
  const publishPolicy = async () => {
    if (!draft || slug === undefined) return;
    const row = await publish(slug, async () => {
      const res = await apiFetch<{ policy: PolicyRow }>('/api/v1/policies', {
        method: 'POST',
        body: JSON.stringify(draft),
      });
      return res.policy;
    });
    if (!row) return;
    setList((rows) => withPublished(rows, row));
    drafts.published(row.slug);
    setResets((n) => n + 1);
  };

  return (
    <div className="p-4 sm:p-6" data-testid="policies-page">
      <LeaveGuard unpublished={drafts.unpublished.map((p) => p.name)} />
      <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">Policies</h1>
      <p className="body-pretty mt-0.5 max-w-3xl text-[13px] text-ink-600">
        The rules each case is held to: when it may be approved without a person, when a second person must
        agree, how long it may wait and what it keeps. Publishing makes a new version for new cases; open
        cases keep the one they started with.
      </p>

      {canEdit && (
        <div className="mt-5">
          <StepUpBanner
            keepEditorOpen
            active={stepUpOk}
            hasPassword={hasPassword(me)}
            onConfirmed={() => setStepUpOk(true)}
          />
        </div>
      )}

      <div className="mt-6">
        <SavedListState load={load} what="Policies" testId="policies" onRetry={() => void reload()} />
      </div>

      {load === 'ready' && list.length === 0 && (
        <div className="surface-card">
          <EmptyState icon={ScrollText} title="No policies yet" testId="policies-empty">
            A policy holds the rules a case is decided by. Each new workspace gets one for people and one for
            businesses; this one has none, so publish one through the API to start again.
          </EmptyState>
        </div>
      )}

      {load === 'ready' && list.length > 0 && (
        <div className="grid gap-4 sm:gap-6 lg:grid-cols-[260px_1fr]">
          <SavedItems
            label="Policies"
            items={list}
            selected={slug}
            onSelect={drafts.select}
            changed={drafts.changed}
            disabled={busy}
            testId="policy"
            changedTestId="policy-edited"
            detail={(p) => (p.subjectType === 'business' ? 'For businesses' : 'For people')}
          />

          {saved && draft && (
            <div className="surface-card min-w-0 space-y-6 p-4 sm:p-6" data-testid="policy-editor">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-border pb-4">
                <div className="min-w-0 flex-[1_1_20rem]">
                  <div className="flex min-w-0 items-center gap-2">
                    <ScrollText size={16} className="shrink-0 text-brand" aria-hidden />
                    <h2
                      ref={heading}
                      tabIndex={-1}
                      className="truncate text-[17px] font-semibold text-ink-950"
                    >
                      {saved.name}
                    </h2>
                    <StatusChip tone="brand" size="xs">
                      v{saved.version}
                    </StatusChip>
                  </div>
                  <div className="mt-0.5 flex min-h-5 flex-wrap items-center gap-x-3 text-[12.5px] text-ink-600">
                    <p>
                      {saved.subjectType === 'business' ? 'For businesses' : 'For people'} ·{' '}
                      <span className="font-mono text-[12px]">{saved.slug}</span>
                    </p>
                    {edited && (
                      <UnpublishedChanges onDiscard={discard} disabled={busy} testId="policy-unpublished" />
                    )}
                    {!edited && drafts.discarded?.slug === slug && (
                      <DiscardedChanges
                        onUndo={undoDiscard}
                        onForget={drafts.forgetDiscarded}
                        after={() => heading.current}
                        testId="policy-discarded"
                      />
                    )}
                  </div>
                </div>
                <PublishButton
                  canPublish={canEdit}
                  busy={busy}
                  disabled={!edited || issues.size > 0}
                  label={publishLabel(edited, saved.version)}
                  testId="publish-policy-button"
                  onPublish={publishPolicy}
                />
              </div>

              <PublishNotice notice={noticeFor(slug)} testId="policy-published" />
              <PublishBlocked count={edited ? issues.size : 0} testId="policy-issues" />

              {/* Held still while publishing, so what is typed then is not lost to the published version. */}
              <fieldset key={`${slug}:${resets}`} disabled={!canEdit || busy} className="min-w-0 space-y-6">
                <PolicyRules draft={draft} issues={issues} onChange={change} judgingModels={judgingModels}>
                  <CountryCodesField
                    codes={draft.highRiskCountries}
                    readOnly={!canEdit}
                    onChange={(highRiskCountries) => change({ ...draft, highRiskCountries })}
                  />
                </PolicyRules>
              </fieldset>

              <div className="space-y-3 border-t border-border pt-4 text-[12.5px] text-ink-600">
                <p data-testid="policy-checks-from-flow">
                  Which checks a case runs comes from its flow’s steps.{' '}
                  <Link
                    to="/flows"
                    data-testid="policy-edit-flows-link"
                    className="inline-flex items-center gap-1 font-medium text-brand hover:underline"
                  >
                    Edit flows <ArrowRight size={12} aria-hidden />
                  </Link>
                </p>
                <details data-testid="policy-json" className="group">
                  <summary
                    data-testid="policy-json-toggle"
                    className="flex w-fit cursor-pointer items-center gap-1.5 rounded-md text-ink-600 transition-colors hover:text-ink-950"
                  >
                    <Braces size={13} aria-hidden /> View as JSON, as the API takes it
                  </summary>
                  <pre className="mt-2 max-h-96 overflow-auto rounded-xl bg-ink-50 p-4 font-mono text-[11.5px] text-ink-700">
                    {JSON.stringify(draft, null, 2)}
                  </pre>
                </details>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
