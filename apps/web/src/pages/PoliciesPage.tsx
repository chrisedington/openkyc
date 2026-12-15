import { AlertCircle, ArrowRight, Braces, RotateCcw, RotateCw, ScrollText } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { isAdminRole, PolicyConfigSchema, type PolicyConfig } from '@openkyc/core/browser';
import type { MePayload } from '../components/AppShell.tsx';
import { PublishButton, PublishNotice, usePublish, withPublished } from '../components/Publishing.tsx';
import { LeaveGuard } from '../components/LeaveGuard.tsx';
import { StatusChip } from '../components/StatusChip.tsx';
import { CountryCodesField } from '../components/policy/CountryCodesField.tsx';
import { PolicyRules } from '../components/policy/PolicyRules.tsx';
import type { ProvidersResponse } from '../components/providers/types.ts';
import { apiFetch } from '../lib/api.ts';

interface PolicyRow {
  id: string;
  slug: string;
  version: number;
  name: string;
  subjectType: 'person' | 'business';
  config: PolicyConfig;
}

type Load = { status: 'loading' } | { status: 'failed' } | { status: 'ready' };

const without = <T,>(drafts: Record<string, T>, key: string) =>
  Object.fromEntries(Object.entries(drafts).filter(([k]) => k !== key));

/** The workspace's policies, each edited as a draft and published as a new version. */
export function PoliciesPage({ me }: { me: MePayload }) {
  const [list, setList] = useState<PolicyRow[]>([]);
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [slug, setSlug] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, PolicyConfig>>({});
  // Fields hold their text as typed; a new key remounts them after a discard or a publish.
  const [resets, setResets] = useState(0);
  const { busy, notice, publish } = usePublish();
  const canEdit = isAdminRole(me.user.role);

  const fetchList = useCallback(
    () =>
      apiFetch<{ policies: PolicyRow[] }>('/api/v1/policies')
        .then((res) => {
          setList(res.policies);
          setSlug((prev) => prev ?? res.policies[0]?.slug ?? null);
          setLoad({ status: 'ready' });
        })
        .catch(() => setLoad({ status: 'failed' })),
    [],
  );
  useEffect(() => {
    void fetchList();
  }, [fetchList]);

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

  const saved = list.find((p) => p.slug === slug);
  const draft = slug ? (drafts[slug] ?? saved?.config) : undefined;
  const isEdited = (s: string) => {
    const row = list.find((p) => p.slug === s);
    return Boolean(drafts[s] && row && JSON.stringify(drafts[s]) !== JSON.stringify(row.config));
  };
  const edited = slug ? isEdited(slug) : false;
  const issues = useMemo(() => {
    const parsed = draft ? PolicyConfigSchema.safeParse(draft) : null;
    return new Map(
      parsed?.success === false ? parsed.error.issues.map((i) => [i.path.join('.'), i.message]) : [],
    );
  }, [draft]);

  const change = (next: PolicyConfig) => {
    if (slug) setDrafts((d) => ({ ...d, [slug]: next }));
  };
  const discard = () => {
    if (!slug) return;
    setDrafts((d) => without(d, slug));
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
    setDrafts((d) => without(d, row.slug));
    setResets((n) => n + 1);
  };

  return (
    <div className="p-6" data-testid="policies-page">
      <LeaveGuard unpublished={list.filter((p) => isEdited(p.slug)).map((p) => p.name)} />
      <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">Policies</h1>
      <p className="mt-0.5 max-w-3xl text-[13px] text-ink-500">
        The rules each case is held to: when it may be approved without a person, when a second person must
        agree, how long it may wait and what it keeps. Publishing makes a new version for new cases; open
        cases keep the one they started with.
      </p>

      {load.status === 'failed' && (
        <div
          role="alert"
          data-testid="policies-load-error"
          className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-declined-soft px-4 py-3 text-[13px] text-declined"
        >
          <span className="flex items-center gap-2">
            <AlertCircle size={14} /> Policies could not be loaded.
          </span>
          <button
            type="button"
            onClick={() => {
              setLoad({ status: 'loading' });
              void fetchList();
            }}
            data-testid="policies-retry"
            className="btn-press flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-[12.5px] font-medium text-ink-800"
          >
            <RotateCw size={13} /> Try again
          </button>
        </div>
      )}

      {load.status === 'loading' && (
        <div aria-busy className="mt-6 grid gap-6 lg:grid-cols-[260px_1fr]">
          <div className="surface-card h-32 animate-pulse" />
          <div className="surface-card h-96 animate-pulse" />
        </div>
      )}

      {load.status === 'ready' && list.length === 0 && (
        <p className="surface-card mt-6 p-6 text-[13px] text-ink-500" data-testid="policies-empty">
          This workspace has no policies yet. Each new workspace gets one for people and one for businesses;
          publish one through the API to start again.
        </p>
      )}

      {load.status === 'ready' && list.length > 0 && (
        <div className="mt-6 grid gap-6 lg:grid-cols-[260px_1fr]">
          <div className="surface-card space-y-1.5 self-start p-3">
            {list.map((p) => (
              <button
                key={p.id}
                type="button"
                data-testid={`select-policy-${p.slug}`}
                aria-pressed={slug === p.slug}
                onClick={() => setSlug(p.slug)}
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
                  {isEdited(p.slug) && (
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
