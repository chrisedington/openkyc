import { CheckCircle2, Plug } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { StatusChip } from '../components/StatusChip.tsx';
import { apiFetch } from '../lib/api.ts';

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
    const cfg = configured.find((c) => c.family === item.family && c.provider === item.provider);
    // The saved settings are replaced whole, so the ones this form does not show are sent back as
    // they were. The model field shows the saved model until it is edited; an emptied field clears it.
    const { modelId: savedModelId, ...unshown } = cfg?.settings ?? {};
    const modelId = (modelsByProvider[item.provider] ?? String(savedModelId ?? '')).trim();
    await apiFetch('/api/v1/providers', {
      method: 'PUT',
      body: JSON.stringify({
        family: item.family,
        provider: item.provider,
        enabled,
        settings: { ...unshown, ...(modelId ? { modelId } : {}) },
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
              data-testid={`provider-${item.provider}`}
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
                      data-testid={`provider-model-${item.provider}`}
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
