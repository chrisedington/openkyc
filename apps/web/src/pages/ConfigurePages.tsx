import { CheckCircle2, Plug, Save, ScrollText } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { PolicyConfig } from '@openkyc/core/browser';
import { StatusChip } from '../components/StatusChip.tsx';
import { apiFetch } from '../lib/api.ts';

interface PolicyRow {
  id: string;
  slug: string;
  version: number;
  name: string;
  subjectType: 'person' | 'business';
  config: PolicyConfig;
}

export function PoliciesPage() {
  const [list, setList] = useState<PolicyRow[]>([]);
  const [selected, setSelected] = useState<PolicyConfig | null>(null);
  const [savedMsg, setSavedMsg] = useState('');

  const load = async () => {
    const res = await apiFetch<{ policies: PolicyRow[] }>('/api/v1/policies');
    setList(res.policies);
    if (res.policies[0]) setSelected((prev) => prev ?? res.policies[0]!.config);
  };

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

  const publish = async () => {
    if (!selected) return;
    const res = await apiFetch<{ policy: PolicyRow }>('/api/v1/policies', {
      method: 'POST',
      body: JSON.stringify(selected),
    });
    setSelected(res.policy.config);
    setSavedMsg(`Published ${res.policy.slug} v${res.policy.version}`);
    await load();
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
              <button
                type="button"
                onClick={publish}
                data-testid="publish-policy-button"
                className="btn-press flex items-center gap-1.5 rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white"
              >
                <Save size={14} /> Publish v{selected.version + 1}
              </button>
            </div>

            {savedMsg && (
              <div className="rounded-xl bg-approved-soft px-3.5 py-2 text-[13px] text-approved">
                {savedMsg}
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="flex items-center justify-between rounded-xl border border-border p-3.5">
                <div>
                  <p className="font-medium text-ink-950">Allow automatic approval</p>
                  <p className="text-[12px] text-ink-500">
                    Only when low risk, all checks pass, and zero matches
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={selected.autoApprove.enabled}
                  onChange={(e) =>
                    setSelected({
                      ...selected,
                      autoApprove: { ...selected.autoApprove, enabled: e.target.checked },
                    })
                  }
                />
              </label>

              <label className="flex items-center justify-between rounded-xl border border-border p-3.5">
                <div>
                  <p className="font-medium text-ink-950">Second approval on high risk</p>
                  <p className="text-[12px] text-ink-500">Requires a different senior reviewer (four-eyes)</p>
                </div>
                <input
                  type="checkbox"
                  checked={selected.secondApproval.requiredOnHighRisk}
                  onChange={(e) =>
                    setSelected({
                      ...selected,
                      secondApproval: { ...selected.secondApproval, requiredOnHighRisk: e.target.checked },
                    })
                  }
                />
              </label>

              <div className="rounded-xl border border-border p-3.5">
                <label className="block text-[12px] font-medium text-ink-700">
                  UBO ownership threshold (%)
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={selected.uboThresholdPercent}
                  onChange={(e) => setSelected({ ...selected, uboThresholdPercent: Number(e.target.value) })}
                  className="mt-1.5 w-28 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[13px]"
                />
              </div>

              <div className="rounded-xl border border-border p-3.5">
                <label className="block text-[12px] font-medium text-ink-700">
                  Document image retention (days)
                </label>
                <input
                  type="number"
                  min={1}
                  max={3650}
                  value={selected.retention.documentImagesDays}
                  onChange={(e) =>
                    setSelected({
                      ...selected,
                      retention: { ...selected.retention, documentImagesDays: Number(e.target.value) },
                    })
                  }
                  className="mt-1.5 w-28 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[13px]"
                />
              </div>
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
            Free official government registries, zero-cost local sanctions ({sanctionsCount} indexed), Jev
            decision models, and provider-neutral LLM gateways. Credentials are envelope-encrypted at rest.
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
          const isEnabled = Boolean(cfg?.enabled);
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
                        Active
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
                <button
                  type="button"
                  data-testid={`provider-save-${item.provider}`}
                  onClick={() => saveProvider(item, !isEnabled || Boolean(apiKeysByProvider[item.provider]))}
                  className="btn-press rounded-lg bg-ink-950 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-ink-800"
                >
                  {isEnabled ? (apiKeysByProvider[item.provider] ? 'Update key' : 'Disable') : 'Enable'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
