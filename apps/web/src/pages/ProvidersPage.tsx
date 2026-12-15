import { CheckCircle2, Plug, ScrollText } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { PolicyConfig } from '@openkyc/core/browser';
import { StatusChip } from '../components/StatusChip.tsx';
import { apiFetch } from '../lib/api.ts';
import type { MePayload } from '../components/AppShell.tsx';
import {
  isAdminRole,
  PublishButton,
  PublishNotice,
  usePublish,
  withPublished,
} from '../components/Publishing.tsx';

interface PolicyRow {
  id: string;
  slug: string;
  version: number;
  name: string;
  subjectType: 'person' | 'business';
  config: PolicyConfig;
}

/** One switch in a policy: what it does in a line, and the rule a reviewer needs to know. */
function PolicyToggle(props: {
  title: string;
  help: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  testId: string;
}) {
  return (
    <label
      className={`flex items-start justify-between gap-4 rounded-xl border border-border p-3.5 transition-colors ${
        props.disabled ? 'opacity-50' : 'cursor-pointer hover:bg-ink-50/60'
      }`}
    >
      <span>
        <span className="block font-medium text-ink-950">{props.title}</span>
        <span className="mt-0.5 block text-[12px] leading-relaxed text-ink-500">{props.help}</span>
      </span>
      <input
        type="checkbox"
        className="mt-1 size-4 shrink-0 accent-[var(--ink-950)]"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.checked)}
        data-testid={props.testId}
      />
    </label>
  );
}

/** One number in a policy, with its unit and the range the server accepts. */
function PolicyNumber(props: {
  title: string;
  help: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  testId: string;
}) {
  return (
    <label className="flex items-start justify-between gap-4 rounded-xl border border-border p-3.5">
      <span>
        <span className="block font-medium text-ink-950">{props.title}</span>
        <span className="mt-0.5 block text-[12px] leading-relaxed text-ink-500">{props.help}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5 text-[12px] text-ink-500">
        <input
          type="number"
          min={props.min}
          max={props.max}
          value={props.value}
          onChange={(e) => props.onChange(Number(e.target.value))}
          data-testid={props.testId}
          className="w-24 rounded-lg border border-border px-2.5 py-1.5 text-right font-mono text-[13px] text-ink-950"
        />
        {props.unit}
      </span>
    </label>
  );
}

export function PoliciesPage({ me }: { me: MePayload }) {
  const [list, setList] = useState<PolicyRow[]>([]);
  const [selected, setSelected] = useState<PolicyConfig | null>(null);
  const { busy, notice, publish } = usePublish();

  useEffect(() => {
    let active = true;
    apiFetch<{ policies: PolicyRow[] }>('/api/v1/policies')
      .then((res) => {
        if (!active) return;
        setList(res.policies);
        if (res.policies[0]) setSelected((prev) => prev ?? res.policies[0]!.config);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const publishPolicy = async () => {
    if (!selected) return;
    const row = await publish(async () => {
      const res = await apiFetch<{ policy: PolicyRow }>('/api/v1/policies', {
        method: 'POST',
        body: JSON.stringify(selected),
      });
      return res.policy;
    });
    if (!row) return;
    setSelected(row.config);
    setList((rows) => withPublished(rows, row));
  };

  return (
    <div className="p-6" data-testid="policies-page">
      <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">Policies as code</h1>
      <p className="mt-0.5 text-[13px] text-ink-500">
        Versioned rules governing required checks, automatic approval boundaries, four-eyes second approvals,
        and data retention.
      </p>

      <div className="mt-6 grid gap-6 lg:grid-cols-[260px_1fr]">
        <div className="surface-card p-3 space-y-1.5 self-start">
          {list.map((p) => (
            <button
              key={p.id}
              type="button"
              data-testid={`select-policy-${p.slug}`}
              aria-pressed={selected?.id === p.id}
              onClick={() => setSelected(p.config)}
              className={`w-full rounded-xl p-2.5 text-left transition-colors ${
                selected?.id === p.id ? 'bg-ink-950 text-white' : 'hover:bg-ink-50'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="truncate font-medium text-[13px]">{p.name}</span>
                <span className="font-mono text-[11px] opacity-75">v{p.version}</span>
              </div>
              <p className="mt-0.5 font-mono text-[11px] opacity-70">{p.slug}</p>
            </button>
          ))}
        </div>

        {selected && (
          <div className="surface-card p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
              <div className="flex items-center gap-2">
                <ScrollText size={16} className="text-brand" />
                <span className="text-[16px] font-semibold text-ink-950">{selected.name}</span>
                <StatusChip tone="brand" size="xs">
                  v{selected.version}
                </StatusChip>
              </div>
              <PublishButton
                canPublish={isAdminRole(me.user.role)}
                busy={busy}
                label={`Publish v${selected.version + 1}`}
                testId="publish-policy-button"
                onPublish={publishPolicy}
              />
            </div>

            <PublishNotice notice={notice} testId="policy-published" />

            <div className="grid gap-4 sm:grid-cols-2">
              <PolicyToggle
                title="Allow automatic approval"
                help="Only when low risk, every check passed and there are no possible matches."
                checked={selected.autoApprove.enabled}
                onChange={(enabled) =>
                  setSelected({ ...selected, autoApprove: { ...selected.autoApprove, enabled } })
                }
                testId="policy-auto-approve"
              />
              <PolicyToggle
                title="Count the built-in selfie check as a pass"
                help="Off, a person confirms every selfie. The head-turn check is not tested against spoofing."
                checked={selected.autoApprove.trustBuiltInLiveness}
                onChange={(trustBuiltInLiveness) =>
                  setSelected({ ...selected, autoApprove: { ...selected.autoApprove, trustBuiltInLiveness } })
                }
                testId="policy-trust-liveness"
              />
              <PolicyToggle
                title="Second approval on high risk"
                help="A different senior reviewer confirms the decision."
                checked={selected.secondApproval.requiredOnHighRisk}
                onChange={(requiredOnHighRisk) =>
                  setSelected({
                    ...selected,
                    secondApproval: { ...selected.secondApproval, requiredOnHighRisk },
                  })
                }
                testId="policy-second-approval-high-risk"
              />
              <PolicyToggle
                title="Accept declines through the API"
                help="Your own system can decline a case waiting for review, naming the person who decided."
                checked={selected.apiDecisions?.enabled ?? false}
                onChange={(enabled) =>
                  setSelected({
                    ...selected,
                    apiDecisions: {
                      enabled,
                      allowApprove: enabled && (selected.apiDecisions?.allowApprove ?? false),
                    },
                  })
                }
                testId="policy-api-decisions"
              />
              <PolicyToggle
                title="Accept approvals through the API too"
                help="Never over a sanctions match or an unresolved screening match."
                checked={selected.apiDecisions?.allowApprove ?? false}
                disabled={!selected.apiDecisions?.enabled}
                onChange={(allowApprove) =>
                  setSelected({ ...selected, apiDecisions: { enabled: true, allowApprove } })
                }
                testId="policy-api-approvals"
              />

              <PolicyNumber
                title="Owners to identify"
                help="Anyone holding at least this share of a business is checked as a beneficial owner."
                unit="%"
                min={1}
                max={100}
                value={selected.uboThresholdPercent}
                onChange={(uboThresholdPercent) => setSelected({ ...selected, uboThresholdPercent })}
                testId="policy-ubo-threshold"
              />
              <PolicyNumber
                title="Keep photos and files"
                help="Documents, selfies and other files the applicant sends are deleted this long after they are sent."
                unit="days"
                min={1}
                max={3650}
                value={selected.retention.documentImagesDays}
                onChange={(documentImagesDays) =>
                  setSelected({ ...selected, retention: { ...selected.retention, documentImagesDays } })
                }
                testId="policy-retention-files"
              />
              <PolicyNumber
                title="Keep personal data after a case closes"
                help="Then what the case holds about the person goes. Its outcome, decisions and the audit log stay."
                unit="days"
                min={30}
                max={3650}
                value={selected.retention.extractedDataDays}
                onChange={(extractedDataDays) =>
                  setSelected({ ...selected, retention: { ...selected.retention, extractedDataDays } })
                }
                testId="policy-retention-closed"
              />
            </div>

            <div>
              <p className="font-mono text-[10.5px] text-ink-400 uppercase">
                Compiled policy JSON (immutable per case)
              </p>
              <pre className="mt-2 overflow-x-auto rounded-xl bg-ink-50 p-4 font-mono text-[11.5px] text-ink-700">
                {JSON.stringify(selected, null, 2)}
              </pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function ProvidersPage() {
  const [catalog, setCatalog] = useState<
    Array<{
      family: string;
      provider: string;
      name: string;
      costTier: string;
      requiresKey: boolean;
      description: string;
    }>
  >([]);
  const [configured, setConfigured] = useState<
    Array<{
      family: string;
      provider: string;
      enabled: boolean;
      hasCredentials: boolean;
      settings: Record<string, unknown>;
    }>
  >([]);
  const [sanctionsCount, setSanctionsCount] = useState(0);
  const [apiKeysByProvider, setApiKeysByProvider] = useState<Record<string, string>>({});
  const [modelsByProvider, setModelsByProvider] = useState<Record<string, string>>({});
  const [savedProvider, setSavedProvider] = useState('');
  const openSanctionsOn = configured.some((c) => c.provider === 'opensanctions' && c.enabled);

  const load = async () => {
    const res = await apiFetch<{
      catalog: typeof catalog;
      configured: typeof configured;
      sanctionsIndexCount: number;
    }>('/api/v1/providers');
    setCatalog(res.catalog);
    setConfigured(res.configured);
    setSanctionsCount(res.sanctionsIndexCount);
  };

  useEffect(() => {
    let active = true;
    apiFetch<{
      catalog: typeof catalog;
      configured: typeof configured;
      sanctionsIndexCount: number;
    }>('/api/v1/providers')
      .then((res) => {
        if (!active) return;
        setCatalog(res.catalog);
        setConfigured(res.configured);
        setSanctionsCount(res.sanctionsIndexCount);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const saveProvider = async (item: (typeof catalog)[number], enabled: boolean) => {
    const apiKey = apiKeysByProvider[item.provider]?.trim();
    const modelId = modelsByProvider[item.provider]?.trim();
    await apiFetch('/api/v1/providers', {
      method: 'PUT',
      body: JSON.stringify({
        family: item.family,
        provider: item.provider,
        enabled,
        settings: modelId ? { modelId } : {},
        credentials: apiKey ? { apiKey } : undefined,
      }),
    });
    setApiKeysByProvider((prev) => ({ ...prev, [item.provider]: '' }));
    setSavedProvider(item.name);
    await load();
  };

  return (
    <div className="p-6 space-y-5" data-testid="providers-page">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">Providers & adapters</h1>
          <p className="mt-0.5 text-[13px] text-ink-500">
            Free official government registries, sanctions screening, Jev decision models, and
            provider-neutral LLM gateways. Credentials are envelope-encrypted at rest.
          </p>
        </div>
      </div>

      {savedProvider && (
        <div className="rounded-xl bg-approved-soft px-4 py-2.5 text-[13px] text-approved">
          Saved encrypted configuration for {savedProvider}.
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {catalog.map((item) => {
          const cfg = configured.find((c) => c.family === item.family && c.provider === item.provider);
          // The workspace's own lists screen whenever OpenSanctions is off; there is nothing to enable.
          const isOwnLists = item.provider === 'local-sanctions';
          const isEnabled = isOwnLists ? !openSanctionsOn : Boolean(cfg?.enabled);
          return (
            <div
              key={`${item.family}:${item.provider}`}
              className="surface-card p-5 flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Plug size={15} className="text-brand" />
                    <h3 className="font-semibold text-ink-950">{item.name}</h3>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <StatusChip tone={item.costTier === 'free' ? 'approved' : 'brand'} size="xs">
                      {item.costTier === 'free' ? 'Free' : 'Low cost'}
                    </StatusChip>
                    {isEnabled && (
                      <StatusChip tone="approved" size="xs" icon={<CheckCircle2 size={11} />}>
                        {isOwnLists ? 'In use' : 'Active'}
                      </StatusChip>
                    )}
                  </div>
                </div>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-500">{item.description}</p>

                <div className="mt-3 space-y-2">
                  {item.requiresKey && (
                    <input
                      type="password"
                      value={apiKeysByProvider[item.provider] ?? ''}
                      onChange={(e) =>
                        setApiKeysByProvider((prev) => ({ ...prev, [item.provider]: e.target.value }))
                      }
                      placeholder={
                        cfg?.hasCredentials
                          ? '•••••••• (saved; enter new key to rotate)'
                          : 'API key (encrypted with tenant DEK)'
                      }
                      data-testid={`provider-key-${item.provider}`}
                      className="w-full rounded-lg border border-border px-3 py-1.5 font-mono text-[12px]"
                    />
                  )}
                  {item.family === 'model' && (
                    <input
                      type="text"
                      value={modelsByProvider[item.provider] ?? String(cfg?.settings?.['modelId'] ?? '')}
                      onChange={(e) =>
                        setModelsByProvider((prev) => ({ ...prev, [item.provider]: e.target.value }))
                      }
                      placeholder="Model ID (e.g. openai/gpt-4o-mini or llama3.2)"
                      className="w-full rounded-lg border border-border px-3 py-1.5 font-mono text-[12px]"
                    />
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-border pt-3">
                <span className="font-mono text-[11px] text-ink-400 uppercase">{item.family}</span>
                {isOwnLists ? (
                  <Link
                    to="/lists"
                    data-testid="providers-lists-link"
                    className="btn-press rounded-lg border border-border px-3 py-1.5 text-[12px] font-medium text-ink-800 hover:bg-ink-50"
                  >
                    Manage lists · {sanctionsCount.toLocaleString()}{' '}
                    {sanctionsCount === 1 ? 'entry' : 'entries'}
                  </Link>
                ) : (
                  <button
                    type="button"
                    data-testid={`provider-save-${item.provider}`}
                    onClick={() =>
                      saveProvider(item, !isEnabled || Boolean(apiKeysByProvider[item.provider]))
                    }
                    className="btn-press rounded-lg bg-ink-950 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-ink-800"
                  >
                    {isEnabled ? (apiKeysByProvider[item.provider] ? 'Update key' : 'Disable') : 'Enable'}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
