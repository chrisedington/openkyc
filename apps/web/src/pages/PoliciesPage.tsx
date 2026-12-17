import { ArrowRight, Braces, RotateCcw, ScrollText } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link } from 'react-router';
import { isAdminRole, PolicyConfigSchema, type PolicyConfig } from '@openkyc/core/browser';
import { hasPassword, type MePayload } from '../components/AppShell.tsx';
import { PublishButton, PublishNotice, usePublish, withPublished } from '../components/Publishing.tsx';
import { LeaveGuard } from '../components/LeaveGuard.tsx';
import { StatusChip } from '../components/StatusChip.tsx';
import { CountryCodesField } from '../components/policy/CountryCodesField.tsx';
import { PolicyRules } from '../components/policy/PolicyRules.tsx';
import type { ProvidersResponse } from '../components/providers/types.ts';
import { apiFetch } from '../lib/api.ts';
import { useDrafts } from '../lib/use-drafts.ts';
import { useSavedList } from '../lib/use-saved-list.ts';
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

/** The workspace's policies, each edited as a draft and published as a new version. */
export function PoliciesPage({ me }: { me: MePayload }) {
  const { list, setList, load, reload } = useSavedList('/api/v1/policies', pickPolicies);
  // Fields hold their text as typed; a new key remounts them after a discard or a publish.
  const [resets, setResets] = useState(0);
  const [stepUpOk, setStepUpOk] = useState(me.security.stepUpActive);
  const needStepUp = () => {
    flushSync(() => setStepUpOk(false));
    focusStepUp();
  };
  const { busy, notice, publish } = usePublish(needStepUp);
  const canEdit = isAdminRole(me.user.role);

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

  const drafts = useDrafts(useMemo(() => list.map((p) => ({ slug: p.slug, definition: p.config })), [list]));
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

  const change = (next: PolicyConfig) => drafts.edit(next);
  const discard = () => {
    drafts.discard();
    setResets((n) => n + 1);
  };
  const publishPolicy = async () => {
    if (!draft) return;
    const row = await publish(async () => {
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
    <div className="p-6" data-testid="policies-page">
      <LeaveGuard unpublished={drafts.unpublished.map((p) => p.name)} />
      <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">Policies</h1>
      <p className="mt-0.5 max-w-3xl text-[13px] text-ink-500">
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
        <p className="surface-card mt-6 p-6 text-[13px] text-ink-500" data-testid="policies-empty">
          This workspace has no policies yet. Each new workspace gets one for people and one for businesses;
          publish one through the API to start again.
        </p>
      )}

      {load === 'ready' && list.length > 0 && (
        <div className="mt-6 grid gap-6 lg:grid-cols-[260px_1fr]">
          <div className="surface-card space-y-1.5 self-start p-3">
            {list.map((p) => (
              <button
                key={p.id}
                type="button"
                data-testid={`select-policy-${p.slug}`}
                aria-pressed={slug === p.slug}
                onClick={() => drafts.select(p.slug)}
                className={`w-full rounded-xl p-2.5 text-left transition-colors ${
                  slug === p.slug ? 'bg-ink-950 text-white' : 'hover:bg-ink-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[13px] font-medium">{p.name}</span>
                  <span className="font-mono text-[11px] opacity-75">v{p.version}</span>
                </div>
                <p className="mt-0.5 flex items-center gap-1.5 text-[11.5px] opacity-70">
                  {p.subjectType === 'business' ? 'Businesses' : 'People'}
                  {drafts.changed(p.slug) && (
                    <span className="flex items-center gap-1" data-testid={`policy-edited-${p.slug}`}>
                      · <span className="size-1.5 rounded-full bg-review" /> Not published
                    </span>
                  )}
                </p>
              </button>
            ))}
          </div>

          {saved && draft && (
            <div className="surface-card space-y-6 p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
                <div className="flex min-w-0 items-center gap-2">
                  <ScrollText size={16} className="shrink-0 text-brand" />
                  <span className="truncate text-[16px] font-semibold text-ink-950">{saved.name}</span>
                  <StatusChip tone="brand" size="xs">
                    v{saved.version}
                  </StatusChip>
                  <span className="font-mono text-[11.5px] text-ink-500">{saved.slug}</span>
                </div>
                <div className="flex items-center gap-2">
                  {edited && (
                    <button
                      type="button"
                      onClick={discard}
                      disabled={busy}
                      data-testid="discard-policy-button"
                      className="btn-press flex items-center gap-1.5 rounded-xl px-3 py-2 text-[13px] font-medium text-ink-600 hover:bg-ink-50"
                    >
                      <RotateCcw size={13} /> Discard
                    </button>
                  )}
                  <PublishButton
                    canPublish={canEdit}
                    busy={busy}
                    disabled={!edited || issues.size > 0}
                    label={edited ? `Publish v${saved.version + 1}` : 'No changes'}
                    testId="publish-policy-button"
                    onPublish={publishPolicy}
                  />
                </div>
              </div>

              <PublishNotice notice={notice} testId="policy-published" />
              {issues.size > 0 && (
                <p role="alert" data-testid="policy-issues" className="text-[12.5px] text-declined">
                  Fix{' '}
                  {issues.size === 1 ? 'the field marked below' : `the ${issues.size} fields marked below`}{' '}
                  before publishing.
                </p>
              )}

              <fieldset key={`${slug}:${resets}`} disabled={!canEdit} className="min-w-0 space-y-6">
                <PolicyRules draft={draft} issues={issues} onChange={change} judgingModels={judgingModels}>
                  <CountryCodesField
                    codes={draft.highRiskCountries}
                    readOnly={!canEdit}
                    onChange={(highRiskCountries) => change({ ...draft, highRiskCountries })}
                  />
                </PolicyRules>
              </fieldset>

              <div className="space-y-3 border-t border-border pt-4 text-[12.5px] text-ink-500">
                <p data-testid="policy-checks-from-flow">
                  Which checks a case runs comes from its flow’s steps.{' '}
                  <Link to="/flows" className="inline-flex items-center gap-1 text-brand hover:underline">
                    Edit flows <ArrowRight size={12} />
                  </Link>
                </p>
                <details data-testid="policy-json" className="group">
                  <summary className="flex cursor-pointer items-center gap-1.5 text-ink-600 hover:text-ink-900">
                    <Braces size={13} /> View as JSON, as the API takes it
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
