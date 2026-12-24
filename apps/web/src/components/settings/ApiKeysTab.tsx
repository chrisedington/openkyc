import { KeyRound, Loader2, Lock, Plus } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { apiFetch } from '../../lib/api.ts';
import { formatMoment, timeAgo } from '../../lib/time.ts';
import { ConfirmAction } from '../ConfirmAction.tsx';
import { EmptyState, LoadError, SkeletonList } from '../States.tsx';
import { StatusChip } from '../StatusChip.tsx';
import { attempt } from './failures.ts';
import { SecretCallout, type ShownSecret } from './SecretCallout.tsx';
import { BTN_PRIMARY, HINT, InlineError, INPUT, LABEL, SettingsCard, StaleList } from './ui.tsx';
import { useReloadable } from '../../lib/use-reloadable.ts';

interface ApiKeyRow {
  id: string;
  name: string;
  keyPrefix: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

const NAME_MAX = 100;

/**
 * The keys the workspace's own servers call the API with. Making and revoking one needs a recent
 * confirmation; a new key's secret is held by the page, so it outlasts a look at another tab.
 */
export function ApiKeysTab({
  isAdmin,
  stepUpOk,
  onStepUpNeeded,
  created,
  onCreated,
  onDismissCreated,
}: {
  isAdmin: boolean;
  stepUpOk: boolean;
  onStepUpNeeded: () => void;
  created: ShownSecret | null;
  onCreated: (secret: ShownSecret) => void;
  onDismissCreated: () => void;
}) {
  const { data, failed, reload, update } = useReloadable<{ apiKeys: ApiKeyRow[] }>(
    isAdmin ? '/api/v1/api-keys' : null,
  );
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  // Pressed before confirming: said until they confirm, and no longer.
  const [askedUnconfirmed, setAskedUnconfirmed] = useState(false);
  const shown =
    error ||
    (askedUnconfirmed && !stepUpOk
      ? 'Confirm it is you first, at the top of this page. Then create the key.'
      : '');
  const nameId = useId();

  if (!isAdmin) {
    return (
      <div className="surface-card">
        <EmptyState icon={Lock} title="Only owners and admins manage API keys" testId="api-keys-admin-only">
          A key can do everything the API allows in this workspace, so making and revoking one is kept to
          them. Ask an owner or admin if your integration needs a key.
        </EmptyState>
      </div>
    );
  }

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setAskedUnconfirmed(!stepUpOk);
    if (!stepUpOk) {
      onStepUpNeeded();
      return;
    }
    setCreating(true);
    try {
      const owner = name.trim();
      const { secret } = await attempt(
        () =>
          apiFetch<{ secret: string }>('/api/v1/api-keys', {
            method: 'POST',
            body: JSON.stringify({ name: owner, scopes: ['*'] }),
          }),
        `The key was not created. Give it a name of up to ${NAME_MAX} characters and try again.`,
        onStepUpNeeded,
      );
      onCreated({ owner, secret });
      setName('');
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : '');
    } finally {
      setCreating(false);
    }
  };

  const keys = data?.apiKeys ?? null;

  return (
    <SettingsCard
      icon={KeyRound}
      title="API keys"
      description="A key lets your own server open cases and read their results through the API. Whoever holds one acts as this workspace, so keep it on a server: never in a web page or a mobile app."
      testId="api-keys-tab"
    >
      <div className="space-y-3 px-5 pb-5">
        <form onSubmit={(event) => void create(event)} data-testid="new-api-key-form">
          <label htmlFor={nameId} className={LABEL}>
            Name for a new key
          </label>
          <div className="mt-1.5 flex flex-wrap gap-2">
            <input
              id={nameId}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={NAME_MAX}
              autoComplete="off"
              placeholder="Production server"
              aria-describedby={`${nameId}-hint`}
              data-testid="new-api-key-name"
              className={`${INPUT} min-w-0 flex-1 basis-56`}
            />
            <button
              type="submit"
              disabled={creating || name.trim().length === 0}
              aria-busy={creating}
              data-testid="create-api-key-button"
              className={`${BTN_PRIMARY} flex-1 sm:flex-none`}
            >
              {creating ? (
                <Loader2 size={14} className="animate-spin" aria-hidden />
              ) : (
                <Plus size={14} aria-hidden />
              )}
              {creating ? 'Creating…' : 'Create key'}
            </button>
          </div>
          <p id={`${nameId}-hint`} className={`${HINT} body-pretty mt-1.5 max-w-[88ch]`}>
            Name it after where it will run, so you know which one to revoke. This key can do everything the
            API allows.
            {!stepUpOk &&
              ' Creating or revoking a key needs you to confirm it is you first, at the top of this page.'}
          </p>
        </form>
        {shown && <InlineError testId="api-key-error">{shown}</InlineError>}
        {created && (
          <SecretCallout
            title="Your new API key"
            shown={created}
            testId="created-api-key-secret"
            copyTestId="copy-api-key-secret"
            dismissTestId="dismiss-api-key-secret"
            onDismiss={onDismissCreated}
          >
            We do not keep a readable copy, so it cannot be shown again. Put it where your server keeps its
            secrets, and send it as the bearer token on each API request.
          </SecretCallout>
        )}
      </div>

      <div className="border-t border-border">
        {keys === null ? (
          failed ? (
            <LoadError what="The API keys" onRetry={reload} testId="api-keys-load-error" />
          ) : (
            <SkeletonList rows={3} testId="api-keys-loading" />
          )
        ) : keys.length === 0 ? (
          <EmptyState icon={KeyRound} title="No API keys yet" testId="api-keys-empty">
            Until you make one, cases can only be opened by hand in this console. Name a key above to connect
            your own system.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-border" data-testid="api-keys-list">
            {keys.map((key) => (
              <li
                key={key.id}
                data-testid={`api-key-${key.id}`}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3.5"
              >
                <div className="min-w-0 flex-1 basis-44">
                  <p
                    className={`truncate text-[13.5px] font-medium ${
                      key.revokedAt ? 'text-ink-600 line-through decoration-ink-300' : 'text-ink-950'
                    }`}
                  >
                    {key.name}
                  </p>
                  <p className="mt-0.5 text-[12px] text-ink-500">
                    <span className="font-mono text-[11.5px] text-ink-600">{key.keyPrefix}…</span>
                    {' · '}
                    <span title={formatMoment(key.createdAt)}>Created {timeAgo(key.createdAt)}</span>
                    {' · '}
                    {key.lastUsedAt ? (
                      <span title={formatMoment(key.lastUsedAt)}>Last used {timeAgo(key.lastUsedAt)}</span>
                    ) : (
                      'Never used'
                    )}
                  </p>
                </div>
                <span className="ml-auto">
                  {key.revokedAt ? (
                    <span title={formatMoment(key.revokedAt)}>
                      <StatusChip tone="neutral" size="xs" testId={`api-key-revoked-${key.id}`}>
                        Revoked {timeAgo(key.revokedAt)}
                      </StatusChip>
                    </span>
                  ) : (
                    <ConfirmAction
                      label="Revoke"
                      ariaLabel={`Revoke ${key.name}`}
                      question="Whatever uses this key stops working."
                      confirmLabel="Revoke key"
                      busyLabel="Revoking…"
                      keepLabel="Keep it"
                      run={() =>
                        attempt(
                          () => apiFetch(`/api/v1/api-keys/${key.id}`, { method: 'DELETE' }),
                          'The key was not revoked. Try again.',
                          onStepUpNeeded,
                        ).then(() =>
                          update((held) => ({
                            apiKeys: held.apiKeys.map((k) =>
                              k.id === key.id ? { ...k, revokedAt: new Date().toISOString() } : k,
                            ),
                          })),
                        )
                      }
                      testId={`revoke-api-key-${key.id}`}
                    />
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
        {keys !== null && failed && <StaleList onRetry={reload} testId="api-keys-refresh" />}
      </div>
    </SettingsCard>
  );
}
