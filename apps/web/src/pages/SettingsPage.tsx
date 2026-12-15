import { Fingerprint, Laptop, Lock, ShieldCheck } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import type { MePayload } from '../components/AppShell.tsx';
import { ApiKeysTab, WebhooksTab } from '../components/SettingsIntegrationsTabs.tsx';
import { TeamSettings } from '../components/settings/TeamSettings.tsx';
import { WorkspaceSettings } from '../components/settings/WorkspaceSettings.tsx';
import { StatusChip } from '../components/StatusChip.tsx';
import { ApiError, apiFetch, authClient, confirmIdentity } from '../lib/api.ts';

const SETTINGS_TABS = ['security', 'workspace', 'team', 'api_keys', 'webhooks'] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number];

/** Brings the step-up password box into view and puts the cursor in it. */
function focusStepUp() {
  const input = document.querySelector<HTMLInputElement>('[data-testid="step-up-password-input"]');
  input?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  input?.focus({ preventScroll: true });
}

export function SettingsPage({ me, onRefreshMe }: { me: MePayload; onRefreshMe: () => void }) {
  const [tab, setTab] = useState<SettingsTab>(() => {
    const asked = new URLSearchParams(window.location.search).get('tab');
    return SETTINGS_TABS.find((t) => t === asked) ?? 'security';
  });
  const [sessions, setSessions] = useState<
    Array<{
      id: string;
      ipAddress: string | null;
      userAgent: string | null;
      isCurrent: boolean;
      updatedAt: string;
    }>
  >([]);
  const [apiKeys, setApiKeys] = useState<
    Array<{ id: string; name: string; keyPrefix: string; scopes: string[]; revokedAt: string | null }>
  >([]);
  const [webhooks, setWebhooks] = useState<
    Array<{ id: string; url: string; events: string[]; active: boolean }>
  >([]);

  // Security / Step-up / 2FA state
  const [stepUpPassword, setStepUpPassword] = useState('');
  const [stepUpOk, setStepUpOk] = useState(me.security.stepUpActive);
  const [totpPassword, setTotpPassword] = useState('');
  const [totpSetup, setTotpSetup] = useState<{ qr: string; backupCodes: string[]; code: string } | null>(
    null,
  );
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // Create API key / Webhook forms
  const [newKeyName, setNewKeyName] = useState('');
  const [createdKeySecret, setCreatedKeySecret] = useState('');
  const [newWebhookUrl, setNewWebhookUrl] = useState('');
  const [createdWebhookSecret, setCreatedWebhookSecret] = useState('');

  const loadAll = async () => {
    const [sRes, kRes, wRes] = await Promise.all([
      apiFetch<{ sessions: typeof sessions }>('/api/security/sessions'),
      apiFetch<{ apiKeys: typeof apiKeys }>('/api/v1/api-keys'),
      apiFetch<{ webhooks: typeof webhooks }>('/api/v1/webhooks'),
    ]);
    setSessions(sRes.sessions);
    setApiKeys(kRes.apiKeys);
    setWebhooks(wRes.webhooks);
  };

  useEffect(() => {
    let active = true;
    Promise.all([
      apiFetch<{ sessions: typeof sessions }>('/api/security/sessions'),
      apiFetch<{ apiKeys: typeof apiKeys }>('/api/v1/api-keys'),
      apiFetch<{ webhooks: typeof webhooks }>('/api/v1/webhooks'),
    ])
      .then(([sRes, kRes, wRes]) => {
        if (!active) return;
        setSessions(sRes.sessions);
        setApiKeys(kRes.apiKeys);
        setWebhooks(wRes.webhooks);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const confirmStepUp = async () => {
    setErr('');
    setMsg('');
    try {
      await confirmIdentity(stepUpPassword);
      setStepUpOk(true);
      setStepUpPassword('');
      setMsg('Identity confirmed for the next 5 minutes.');
      onRefreshMe();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Confirmation failed.');
    }
  };

  const handleAddPasskey = async () => {
    setErr('');
    const { error } = await authClient.passkey.addPasskey({ name: 'Browser passkey' });
    if (error) setErr(error.message ?? 'Unable to register passkey on this device.');
    else {
      setMsg('Passkey registered.');
      onRefreshMe();
    }
  };

  const handleStart2FA = async () => {
    setErr('');
    const { data, error } = await authClient.twoFactor.enable({ password: totpPassword });
    if (error || !data || !('totpURI' in data)) {
      setErr(error?.message ?? 'Enter your current password to enable 2FA.');
      return;
    }
    const qr = await QRCode.toDataURL(data.totpURI, { width: 180 });
    setTotpSetup({ qr, backupCodes: data.backupCodes, code: '' });
    setTotpPassword('');
  };

  const handleVerify2FA = async () => {
    if (!totpSetup) return;
    const { error } = await authClient.twoFactor.verifyTotp({ code: totpSetup.code });
    if (error) setErr(error.message ?? 'Invalid 6-digit code.');
    else {
      setMsg('Two-factor authentication is now enabled.');
      setTotpSetup(null);
      onRefreshMe();
    }
  };

  const handleCreateApiKey = async () => {
    setErr('');
    setCreatedKeySecret('');
    try {
      const res = await apiFetch<{ secret: string }>('/api/v1/api-keys', {
        method: 'POST',
        body: JSON.stringify({ name: newKeyName.trim(), scopes: ['*'] }),
      });
      setCreatedKeySecret(res.secret);
      setNewKeyName('');
      await loadAll();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Could not create API key.');
    }
  };

  const handleCreateWebhook = async () => {
    setErr('');
    setCreatedWebhookSecret('');
    try {
      const res = await apiFetch<{ signingSecret: string }>('/api/v1/webhooks', {
        method: 'POST',
        body: JSON.stringify({ url: newWebhookUrl.trim(), events: ['case.status_changed'] }),
      });
      setCreatedWebhookSecret(res.signingSecret);
      setNewWebhookUrl('');
      await loadAll();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Could not create webhook.');
    }
  };

  return (
    <div className="p-6 space-y-5" data-testid="settings-page">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">
            Workspace & security settings
          </h1>
          <p className="mt-0.5 text-[13px] text-ink-500">
            Passkeys, TOTP two-factor authentication, active sessions, scoped API keys, and signed webhooks.
          </p>
        </div>
        <div className="flex max-w-full overflow-x-auto rounded-xl border border-border bg-white p-0.5 text-[12.5px] [scrollbar-width:none]">
          {(
            [
              ['security', 'Security'],
              ['workspace', 'Workspace'],
              ['team', 'Team'],
              ['api_keys', 'API Keys'],
              ['webhooks', 'Webhooks'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              data-testid={`settings-tab-${id}`}
              onClick={() => {
                setTab(id);
                setErr('');
                setMsg('');
              }}
              className={`shrink-0 rounded-lg px-3 py-1.5 font-medium whitespace-nowrap ${
                tab === id ? 'bg-ink-950 text-white' : 'text-ink-600 hover:text-ink-950'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {err && <div className="rounded-xl bg-declined-soft px-4 py-2.5 text-[13px] text-declined">{err}</div>}
      {msg && <div className="rounded-xl bg-approved-soft px-4 py-2.5 text-[13px] text-approved">{msg}</div>}

      {/* Step-up confirmation banner for sensitive changes */}
      <div className="surface-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-2.5">
          <Lock size={16} className={stepUpOk ? 'text-approved' : 'text-review'} />
          <div>
            <p className="font-medium text-ink-950">
              {stepUpOk
                ? 'Sensitive actions unlocked (5-minute window)'
                : 'Confirm identity for sensitive changes'}
            </p>
            <p className="text-[12px] text-ink-500">
              Needed to change how the workspace presents itself, create API keys and webhooks, and manage the
              team.
            </p>
          </div>
        </div>
        {!stepUpOk && (
          <div className="flex items-center gap-2">
            <input
              type="password"
              value={stepUpPassword}
              onChange={(e) => setStepUpPassword(e.target.value)}
              placeholder="Current password"
              data-testid="step-up-password-input"
              className="rounded-lg border border-border px-3 py-1.5 text-[13px]"
            />
            <button
              type="button"
              onClick={confirmStepUp}
              data-testid="step-up-confirm-button"
              className="btn-press rounded-lg bg-ink-950 px-3 py-1.5 text-[12.5px] font-medium text-white"
            >
              Confirm
            </button>
          </div>
        )}
      </div>

      {tab === 'security' && (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="surface-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 font-semibold text-ink-950">
                <Fingerprint size={16} className="text-brand" /> Passkeys (WebAuthn)
              </span>
              <button
                type="button"
                onClick={handleAddPasskey}
                data-testid="add-passkey-button"
                className="btn-press rounded-lg bg-ink-950 px-3 py-1.5 text-[12px] font-medium text-white"
              >
                Add passkey
              </button>
            </div>
            <p className="text-[12.5px] text-ink-500">
              Sign in with Touch ID, Face ID, Windows Hello, or a hardware security key.
            </p>
            {me.security.passkeys.length === 0 ? (
              <p className="rounded-lg bg-ink-50 p-3 text-[12.5px] text-ink-400">
                No passkeys registered yet.
              </p>
            ) : (
              <ul className="divide-y divide-border rounded-xl border border-border">
                {me.security.passkeys.map((pk) => (
                  <li key={pk.id} className="flex items-center justify-between px-3 py-2 text-[12.5px]">
                    <span className="font-medium text-ink-900">{pk.name}</span>
                    <StatusChip tone="brand" size="xs">
                      {pk.backedUp ? 'Synced' : 'Device-bound'}
                    </StatusChip>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="surface-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 font-semibold text-ink-950">
                <ShieldCheck size={16} className="text-brand" /> Authenticator 2FA (TOTP)
              </span>
              <StatusChip tone={me.security.twoFactorEnabled ? 'approved' : 'review'} size="xs">
                {me.security.twoFactorEnabled ? 'Enabled' : 'Off'}
              </StatusChip>
            </div>

            {totpSetup ? (
              <div className="space-y-3">
                <img
                  src={totpSetup.qr}
                  alt="TOTP QR code"
                  className="size-40 rounded-lg border border-border p-1"
                />
                <div className="rounded-lg bg-ink-50 p-3 font-mono text-[11px] text-ink-700">
                  <p className="font-sans text-[11.5px] font-medium text-ink-900">
                    Save recovery codes (shown once):
                  </p>
                  <p className="mt-1">{totpSetup.backupCodes.join('  ·  ')}</p>
                </div>
                <div className="flex gap-2">
                  <input
                    value={totpSetup.code}
                    onChange={(e) => setTotpSetup({ ...totpSetup, code: e.target.value })}
                    placeholder="Enter 6-digit code"
                    className="flex-1 rounded-lg border border-border px-3 py-1.5 font-mono text-[13px]"
                  />
                  <button
                    type="button"
                    onClick={handleVerify2FA}
                    className="btn-press rounded-lg bg-ink-950 px-3 py-1.5 text-[12.5px] font-medium text-white"
                  >
                    Activate
                  </button>
                </div>
              </div>
            ) : !me.security.twoFactorEnabled ? (
              <div className="flex gap-2">
                <input
                  type="password"
                  value={totpPassword}
                  onChange={(e) => setTotpPassword(e.target.value)}
                  placeholder="Confirm password to set up TOTP"
                  className="flex-1 rounded-lg border border-border px-3 py-1.5 text-[13px]"
                />
                <button
                  type="button"
                  onClick={handleStart2FA}
                  data-testid="enable-2fa-button"
                  className="btn-press rounded-lg bg-ink-950 px-3 py-1.5 text-[12.5px] font-medium text-white"
                >
                  Set up 2FA
                </button>
              </div>
            ) : (
              <p className="text-[12.5px] text-ink-500">
                Authenticator app and encrypted single-use recovery codes protect this account.
              </p>
            )}
          </div>

          <div className="surface-card p-5 lg:col-span-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 font-semibold text-ink-950">
                <Laptop size={16} className="text-brand" /> Active sessions
              </span>
              <button
                type="button"
                onClick={async () => {
                  await apiFetch('/api/security/sessions/revoke-others', { method: 'POST' });
                  await loadAll();
                }}
                data-testid="revoke-other-sessions-button"
                className="btn-press rounded-lg border border-border px-3 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-50"
              >
                Sign out other sessions
              </button>
            </div>
            <div className="mt-3 divide-y divide-border">
              {sessions.map((s) => (
                <div key={s.id} className="flex items-center justify-between py-2.5 text-[12.5px]">
                  <div>
                    <p className="font-medium text-ink-900">
                      {s.userAgent?.slice(0, 64) ?? 'Browser session'}{' '}
                      {s.isCurrent && (
                        <StatusChip tone="brand" size="xs">
                          This device
                        </StatusChip>
                      )}
                    </p>
                    <p className="font-mono text-[11px] text-ink-400">
                      IP {s.ipAddress ?? 'local'} · Active {new Date(s.updatedAt).toLocaleString()}
                    </p>
                  </div>
                  {!s.isCurrent && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/security/sessions/${s.id}`, { method: 'DELETE' });
                        await loadAll();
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
        </div>
      )}

      {tab === 'api_keys' && (
        <ApiKeysTab
          apiKeys={apiKeys}
          newKeyName={newKeyName}
          createdKeySecret={createdKeySecret}
          onChangeName={setNewKeyName}
          onCreate={handleCreateApiKey}
          onReload={loadAll}
        />
      )}

      {tab === 'webhooks' && (
        <WebhooksTab
          webhooks={webhooks}
          newWebhookUrl={newWebhookUrl}
          createdWebhookSecret={createdWebhookSecret}
          onChangeUrl={setNewWebhookUrl}
          onCreate={handleCreateWebhook}
          onReload={loadAll}
        />
      )}

      {tab === 'workspace' && (
        <WorkspaceSettings
          meRole={me.user.role}
          stepUpOk={stepUpOk}
          onStepUpNeeded={focusStepUp}
          onSaved={onRefreshMe}
        />
      )}

      {tab === 'team' && (
        <TeamSettings
          meUserId={me.user.id}
          meRole={me.user.role}
          stepUpOk={stepUpOk}
          onStepUpNeeded={focusStepUp}
        />
      )}
    </div>
  );
}
