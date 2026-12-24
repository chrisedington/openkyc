import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { useCallback, useState, type MouseEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useSearchParams } from 'react-router';
import { hasPassword, type MePayload } from '../components/AppShell.tsx';
import { ApiKeysTab } from '../components/settings/ApiKeysTab.tsx';
import type { ShownSecret } from '../components/settings/SecretCallout.tsx';
import { SecurityTab } from '../components/settings/SecurityTab.tsx';
import { focusStepUp, StepUpBanner } from '../components/settings/StepUpBanner.tsx';
import { TeamSettings } from '../components/settings/TeamSettings.tsx';
import { WebhookSettings } from '../components/settings/WebhookSettings.tsx';
import { WorkspaceSettings } from '../components/settings/WorkspaceSettings.tsx';
import { Tabs } from '../components/Tabs.tsx';

const SETTINGS_TABS = ['security', 'workspace', 'team', 'api_keys', 'webhooks'] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number];

const TAB_LABEL: Record<SettingsTab, string> = {
  security: 'Security',
  workspace: 'Workspace',
  team: 'Team',
  api_keys: 'API keys',
  webhooks: 'Webhooks',
};

const PANEL_ID = 'settings-panel';

interface Notice {
  kind: 'done' | 'problem';
  text: string;
}

/** A tab that holds something the person has not dealt with yet, said to the eye and the ear. */
function Marked({ label, mark }: { label: string; mark: string | null }): ReactNode {
  if (!mark) return label;
  return (
    <>
      {label}
      <span className="size-1.5 rounded-full bg-review" aria-hidden />
      <span className="sr-only">, {mark}</span>
    </>
  );
}

/**
 * Settings: a header, the confirmation that sensitive changes wait for, and one panel per tab. Each
 * panel reads and changes its own data. The page keeps only what has to outlast a look at another
 * tab: the confirmation, a secret that is shown once, and edits to the workspace not saved yet.
 */
export function SettingsPage({ me, onRefreshMe }: { me: MePayload; onRefreshMe: () => void }) {
  // The tab lives in the address, so a link or a reload opens the same one. Security, the default,
  // has no parameter.
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab');
  const tab: SettingsTab = SETTINGS_TABS.find((t) => t === asked) ?? 'security';

  const [stepUpOk, setStepUpOk] = useState(me.security.stepUpActive);
  // A change refused for want of confirmation brings the form back, even if the banner still said
  // confirmed, and puts the person on it.
  const needStepUp = useCallback(() => {
    flushSync(() => setStepUpOk(false));
    focusStepUp();
  }, []);
  const stepUpExpired = useCallback(() => setStepUpOk(false), []);

  const [notice, setNotice] = useState<Notice | null>(null);
  const [apiKeySecret, setApiKeySecret] = useState<ShownSecret | null>(null);
  const [webhookSecret, setWebhookSecret] = useState<ShownSecret | null>(null);
  const [workspaceUnsaved, setWorkspaceUnsaved] = useState(false);
  // Once opened, the workspace form stays, hidden, so its edits outlast a look at another tab.
  const [workspaceOpened, setWorkspaceOpened] = useState(tab === 'workspace');
  if (tab === 'workspace' && !workspaceOpened) setWorkspaceOpened(true);

  const selectTab = (next: SettingsTab) => {
    setNotice(null);
    setParams(
      (current) => {
        const to = new URLSearchParams(current);
        if (next === 'security') to.delete('tab');
        else to.set('tab', next);
        return to;
      },
      { replace: true },
    );
  };

  // What the page said about the last action goes as the next one starts, whichever control starts it.
  const clearOnAction = (event: MouseEvent) => {
    if (notice && event.target instanceof Element && event.target.closest('button, a, select')) {
      setNotice(null);
    }
  };

  const role = me.user.role;
  const marks: Record<SettingsTab, string | null> = {
    security: null,
    workspace: workspaceUnsaved ? 'changes not saved' : null,
    team: null,
    api_keys: apiKeySecret ? 'a new key to save' : null,
    webhooks: webhookSecret ? 'a new signing secret to save' : null,
  };

  return (
    <div className="space-y-5 p-4 sm:p-6" data-testid="settings-page" onClickCapture={clearOnAction}>
      <div className="space-y-4">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">Settings</h1>
          <p className="body-pretty mt-0.5 max-w-3xl text-[13px] text-ink-600">
            How you sign in, how applicants see your workspace, who is on the team, and the keys and webhooks
            your own systems use.
          </p>
        </div>
        <Tabs
          tabs={SETTINGS_TABS.map((id) => ({
            id,
            label: <Marked label={TAB_LABEL[id]} mark={marks[id]} />,
            testId: `settings-tab-${id}`,
          }))}
          selected={tab}
          onSelect={selectTab}
          label="Settings"
          panelId={PANEL_ID}
          className="w-fit"
        />
      </div>

      {notice && (
        <div
          role={notice.kind === 'problem' ? 'alert' : 'status'}
          data-testid="settings-notice"
          className={`fade-in flex items-start gap-2 rounded-xl border px-4 py-2.5 text-[13px] leading-relaxed ${
            notice.kind === 'problem'
              ? 'border-declined/20 bg-declined-soft text-declined'
              : 'border-approved/20 bg-approved-soft text-approved'
          }`}
        >
          {notice.kind === 'problem' ? (
            <AlertCircle size={15} className="mt-[3px] shrink-0" aria-hidden />
          ) : (
            <CheckCircle2 size={15} className="mt-[3px] shrink-0" aria-hidden />
          )}
          <span className="min-w-0 flex-1">{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss"
            data-testid="settings-notice-dismiss"
            className="btn-press -my-0.5 -mr-1.5 shrink-0 rounded-lg p-1.5 opacity-70 hover:bg-white/60 hover:opacity-100"
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      )}

      <StepUpBanner
        active={stepUpOk}
        hasPassword={hasPassword(me)}
        onExpired={stepUpExpired}
        onConfirmed={() => {
          setStepUpOk(true);
          setNotice({ kind: 'done', text: 'Identity confirmed for the next 5 minutes.' });
          onRefreshMe();
        }}
      />

      <div id={PANEL_ID} role="tabpanel" aria-label={TAB_LABEL[tab]}>
        {tab === 'security' && (
          <SecurityTab
            me={me}
            stepUpOk={stepUpOk}
            onStepUpNeeded={needStepUp}
            onPasskeyAdded={(text) => {
              setNotice({ kind: 'done', text });
              onRefreshMe();
            }}
            onSecondFactorChanged={(text) => {
              // Turning the app on or off replaces the session, and a confirmation stays with the old one.
              setStepUpOk(false);
              setNotice({ kind: 'done', text });
              onRefreshMe();
            }}
          />
        )}

        {workspaceOpened && (
          <div hidden={tab !== 'workspace'}>
            <WorkspaceSettings
              meRole={role}
              stepUpOk={stepUpOk}
              onStepUpNeeded={needStepUp}
              onSaved={onRefreshMe}
              onUnsavedChange={setWorkspaceUnsaved}
            />
          </div>
        )}

        {tab === 'team' && (
          <TeamSettings
            meUserId={me.user.id}
            meRole={role}
            stepUpOk={stepUpOk}
            onStepUpNeeded={needStepUp}
            onOwnRoleChanged={onRefreshMe}
          />
        )}

        {tab === 'api_keys' && (
          <ApiKeysTab
            isAdmin={role === 'owner' || role === 'admin'}
            stepUpOk={stepUpOk}
            onStepUpNeeded={needStepUp}
            created={apiKeySecret}
            onCreated={setApiKeySecret}
            onDismissCreated={() => setApiKeySecret(null)}
          />
        )}

        {tab === 'webhooks' && (
          <WebhookSettings
            meRole={role}
            stepUpOk={stepUpOk}
            onStepUpNeeded={needStepUp}
            secret={webhookSecret}
            onSecret={setWebhookSecret}
            onDismissSecret={() => setWebhookSecret(null)}
          />
        )}
      </div>
    </div>
  );
}
