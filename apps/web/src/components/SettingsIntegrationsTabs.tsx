import { KeyRound, Plus, Trash2, Users, Webhook } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { StatusChip } from './StatusChip.tsx';

export function ApiKeysTab(props: {
  apiKeys: Array<{ id: string; name: string; keyPrefix: string; scopes: string[]; revokedAt: string | null }>;
  newKeyName: string;
  createdKeySecret: string;
  onChangeName: (v: string) => void;
  onCreate: () => void;
  onReload: () => Promise<void>;
}) {
  return (
    <div className="surface-card space-y-4 p-5">
      <div className="flex flex-wrap gap-2">
        <input
          value={props.newKeyName}
          onChange={(e) => props.onChangeName(e.target.value)}
          placeholder="Key name (e.g. Production backend or MCP)"
          data-testid="new-api-key-name"
          className="flex-1 rounded-xl border border-border px-3 py-2 text-[13px]"
        />
        <button
          type="button"
          onClick={props.onCreate}
          data-testid="create-api-key-button"
          className="btn-press flex items-center gap-1.5 rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white"
        >
          <Plus size={14} /> Create key
        </button>
      </div>
      {props.createdKeySecret && (
        <div
          className="rounded-xl border border-brand/30 bg-brand-soft p-3.5"
          data-testid="created-api-key-secret"
        >
          <p className="text-[12px] font-medium text-brand-strong">
            Copy your API key now — it will not be shown again:
          </p>
          <code className="mt-1 block break-all font-mono text-[12.5px] text-ink-950">
            {props.createdKeySecret}
          </code>
        </div>
      )}
      <div className="divide-y divide-border">
        {props.apiKeys.map((k) => (
          <div key={k.id} className="flex items-center justify-between py-2.5 text-[13px]">
            <div className="flex items-center gap-2.5">
              <KeyRound size={14} className="text-ink-400" />
              <div>
                <p className="font-medium text-ink-950">{k.name}</p>
                <p className="font-mono text-[11.5px] text-ink-400">{k.keyPrefix}…</p>
              </div>
            </div>
            {k.revokedAt ? (
              <StatusChip tone="neutral" size="xs">
                Revoked
              </StatusChip>
            ) : (
              <button
                type="button"
                onClick={async () => {
                  await apiFetch(`/api/v1/api-keys/${k.id}`, { method: 'DELETE' });
                  await props.onReload();
                }}
                className="text-declined hover:underline"
              >
                Revoke
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function WebhooksTab(props: {
  webhooks: Array<{ id: string; url: string; events: string[]; active: boolean }>;
  newWebhookUrl: string;
  createdWebhookSecret: string;
  onChangeUrl: (v: string) => void;
  onCreate: () => void;
  onReload: () => Promise<void>;
}) {
  return (
    <div className="surface-card space-y-4 p-5">
      <div className="flex flex-wrap gap-2">
        <input
          type="url"
          value={props.newWebhookUrl}
          onChange={(e) => props.onChangeUrl(e.target.value)}
          placeholder="https://api.example.com/webhooks/openkyc"
          data-testid="new-webhook-url"
          className="flex-1 rounded-xl border border-border px-3 py-2 text-[13px]"
        />
        <button
          type="button"
          onClick={props.onCreate}
          data-testid="create-webhook-button"
          className="btn-press flex items-center gap-1.5 rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white"
        >
          <Webhook size={14} /> Add endpoint
        </button>
      </div>
      {props.createdWebhookSecret && (
        <div className="rounded-xl border border-brand/30 bg-brand-soft p-3.5">
          <p className="text-[12px] font-medium text-brand-strong">HMAC signing secret (shown once):</p>
          <code className="mt-1 block break-all font-mono text-[12.5px] text-ink-950">
            {props.createdWebhookSecret}
          </code>
        </div>
      )}
      <div className="divide-y divide-border">
        {props.webhooks.map((w) => (
          <div key={w.id} className="flex items-center justify-between py-2.5 text-[13px]">
            <div>
              <p className="font-mono text-[12.5px] text-ink-950">{w.url}</p>
              <p className="text-[11.5px] text-ink-400">{w.events.join(', ')}</p>
            </div>
            <button
              type="button"
              onClick={async () => {
                await apiFetch(`/api/v1/webhooks/${w.id}`, { method: 'DELETE' });
                await props.onReload();
              }}
              className="text-ink-400 hover:text-declined"
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function TeamTab({
  team,
}: {
  team: Array<{ id: string; name: string; email: string; role: string; twoFactorEnabled: boolean }>;
}) {
  return (
    <div className="surface-card p-5">
      <div className="flex items-center gap-2 font-semibold text-ink-950">
        <Users size={16} className="text-brand" /> Workspace members ({team.length})
      </div>
      <div className="mt-3 divide-y divide-border">
        {team.map((m) => (
          <div key={m.id} className="flex items-center justify-between py-2.5 text-[13px]">
            <div>
              <p className="font-medium text-ink-950">{m.name}</p>
              <p className="text-[12px] text-ink-400">{m.email}</p>
            </div>
            <div className="flex items-center gap-2">
              <StatusChip tone={m.twoFactorEnabled ? 'approved' : 'neutral'} size="xs">
                {m.twoFactorEnabled ? '2FA on' : 'No 2FA'}
              </StatusChip>
              <StatusChip tone="brand" size="xs">
                {m.role}
              </StatusChip>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
