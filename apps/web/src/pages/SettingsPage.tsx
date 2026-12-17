import { Fingerprint, Laptop } from 'lucide-react';
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { hasPassword, type MePayload } from '../components/AppShell.tsx';
import { focusStepUp, StepUpBanner } from '../components/settings/StepUpBanner.tsx';
import { TwoFactorCard } from '../components/settings/TwoFactorCard.tsx';
import { ApiKeysTab } from '../components/SettingsIntegrationsTabs.tsx';
import { TeamSettings } from '../components/settings/TeamSettings.tsx';
import { WebhookSettings } from '../components/settings/WebhookSettings.tsx';
import { WorkspaceSettings } from '../components/settings/WorkspaceSettings.tsx';
import { StatusChip } from '../components/StatusChip.tsx';
import { ApiError, apiFetch, authClient } from '../lib/api.ts';

const SETTINGS_TABS = ['security', 'workspace', 'team', 'api_keys', 'webhooks'] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number];

interface SessionRow {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  isCurrent: boolean;
  updatedAt: string;
}
interface ApiKeyRow {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  revokedAt: string | null;
}
const fetchSessions = () => apiFetch<{ sessions: SessionRow[] }>('/api/security/sessions');
const fetchApiKeys = () => apiFetch<{ apiKeys: ApiKeyRow[] }>('/api/v1/api-keys');

export function SettingsPage({ me, onRefreshMe }: { me: MePayload; onRefreshMe: () => void }) {
  const [tab, setTab] = useState<SettingsTab>(() => {
    const asked = new URLSearchParams(window.location.search).get('tab');
    return SETTINGS_TABS.find((t) => t === asked) ?? 'security';
  });
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeyRow[]>([]);

  // Security and step-up state
  const [stepUpOk, setStepUpOk] = useState(me.security.stepUpActive);
  // A change refused for want of confirmation brings the form back, even if the banner still said
  // confirmed (the five minutes ran out), and puts the person on it.
  const needStepUp = () => {
    flushSync(() => setStepUpOk(false));
    focusStepUp();
  };
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // Create API key form
  const [newKeyName, setNewKeyName] = useState('');
  const [createdKeySecret, setCreatedKeySecret] = useState('');

  // Every member sees their own sessions; only admins can read API keys. Loaded apart, so a refusal
  // of one never hides the other.
  const isAdmin = me.user.role === 'owner' || me.user.role === 'admin';

  const loadAll = async () => {
    setSessions((await fetchSessions()).sessions);
    if (isAdmin) setApiKeys((await fetchApiKeys()).apiKeys);
  };

  useEffect(() => {
    let active = true;
    fetchSessions().then(
      (res) => {
        if (active) setSessions(res.sessions);
      },
      () => undefined,
    );
    if (isAdmin) {
      fetchApiKeys().then(
        (res) => {
          if (active) setApiKeys(res.apiKeys);
        },
        () => undefined,
      );
    }
    return () => {
      active = false;
    };
  }, [isAdmin]);

  const handleAddPasskey = async () => {
    setErr('');
    setMsg('');
    const { error } = await authClient.passkey.addPasskey({ name: 'Browser passkey' });
    if (error) {
      if ('code' in error && error.code === 'STEP_UP_REQUIRED') needStepUp();
      setErr(error.message ?? 'Unable to register passkey on this device.');
    } else {
      setMsg('Passkey registered.');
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
      if (e instanceof ApiError && e.code === 'step_up_required') needStepUp();
      setErr(e instanceof ApiError ? e.message : 'Could not create API key.');
    }
  };

  const handleRevokeApiKey = async (id: string) => {
    setErr('');
    try {
      await apiFetch(`/api/v1/api-keys/${id}`, { method: 'DELETE' });
      await loadAll();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'step_up_required') needStepUp();
      setErr(e instanceof ApiError ? e.message : 'Could not revoke API key.');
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
            Passkeys, an authenticator app, active sessions, scoped API keys and signed webhooks.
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

      <StepUpBanner
        active={stepUpOk}
        hasPassword={hasPassword(me)}
        onConfirmed={() => {
          setStepUpOk(true);
          setErr('');
          setMsg('Identity confirmed for the next 5 minutes.');
          onRefreshMe();
        }}
      />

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
              <p className="rounded-lg bg-ink-50 p-3 text-[12.5px] text-ink-500">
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

          <TwoFactorCard
            enabled={me.security.twoFactorEnabled}
            hasPassword={hasPassword(me)}
            usesGoogle={me.security.methods.some((m) => m.providerId === 'google')}
            stepUpOk={stepUpOk}
            onStepUpNeeded={needStepUp}
            onChanged={(message) => {
              // Turning the app on or off replaces the session, and a confirmation stays with the old one.
              setStepUpOk(false);
              setErr('');
              setMsg(message);
              onRefreshMe();
            }}
          />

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
                    <p className="font-mono text-[11px] text-ink-500">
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
          onRevoke={(id) => void handleRevokeApiKey(id)}
        />
      )}

      {tab === 'webhooks' && (
        <WebhookSettings meRole={me.user.role} stepUpOk={stepUpOk} onStepUpNeeded={needStepUp} />
      )}

      {tab === 'workspace' && (
        <WorkspaceSettings
          meRole={me.user.role}
          stepUpOk={stepUpOk}
          onStepUpNeeded={needStepUp}
          onSaved={onRefreshMe}
        />
      )}

      {tab === 'team' && (
        <TeamSettings
          meUserId={me.user.id}
          meRole={me.user.role}
          stepUpOk={stepUpOk}
          onStepUpNeeded={needStepUp}
        />
      )}
    </div>
  );
}
