import { Fingerprint, KeyRound, Loader2, Plus } from 'lucide-react';
import { useState } from 'react';
import { authClient } from '../../lib/api.ts';
import { authProblem, UNREACHABLE } from '../../lib/auth-errors.ts';
import { formatMoment, timeAgo } from '../../lib/time.ts';
import type { MePayload } from '../AppShell.tsx';
import { EmptyState } from '../States.tsx';
import { StatusChip } from '../StatusChip.tsx';
import { BTN_PRIMARY, InlineError, SettingsCard } from './ui.tsx';
import { deviceName } from './user-agent.ts';

type Passkey = MePayload['security']['passkeys'][number];

/**
 * A name that tells this passkey from the next one: the browser and system it was made on, and a
 * number when that name is taken.
 */
function nameFor(existing: readonly Passkey[]): string {
  const device = deviceName(navigator.userAgent);
  const base = device === 'Browser' ? 'Passkey' : device;
  const taken = new Set(existing.map((passkey) => passkey.name));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} (${n})`)) n += 1;
  return `${base} (${n})`;
}

/** The passkeys on this account, and the way to add one for the device in hand. */
export function PasskeysCard({
  passkeys,
  stepUpOk,
  onStepUpNeeded,
  onAdded,
}: {
  passkeys: readonly Passkey[];
  stepUpOk: boolean;
  onStepUpNeeded: () => void;
  onAdded: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Pressed before confirming: said until they confirm, and no longer.
  const [askedUnconfirmed, setAskedUnconfirmed] = useState(false);
  const shown =
    error || (askedUnconfirmed && !stepUpOk ? 'Confirm it is you first, above. Then add the passkey.' : '');

  const add = async () => {
    setError('');
    setAskedUnconfirmed(!stepUpOk);
    if (!stepUpOk) {
      onStepUpNeeded();
      return;
    }
    setBusy(true);
    try {
      const name = nameFor(passkeys);
      const { error: problem } = await authClient.passkey.addPasskey({ name });
      if (!problem) {
        onAdded(`Passkey added: ${name}. You can sign in with it from now on.`);
        return;
      }
      if ('code' in problem && problem.code === 'STEP_UP_REQUIRED') onStepUpNeeded();
      // Closing the browser's sheet is a choice, not a failure: nothing is said.
      setError(
        authProblem(problem, 'This device could not make a passkey. Try again, or use another device.') ?? '',
      );
    } catch {
      setError(UNREACHABLE);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsCard
      icon={Fingerprint}
      title="Passkeys"
      description="Sign in with your fingerprint, face or screen lock, or a security key. Nothing to type, and nothing that can be given away to a fake sign-in page."
      testId="passkeys-card"
      action={
        <button
          type="button"
          onClick={() => void add()}
          disabled={busy}
          aria-busy={busy}
          data-testid="add-passkey-button"
          className={BTN_PRIMARY}
        >
          {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Plus size={14} aria-hidden />}
          {busy ? 'Waiting for your device…' : 'Add passkey'}
        </button>
      }
    >
      {shown && (
        <div className="px-5 pb-4">
          <InlineError testId="passkey-error">{shown}</InlineError>
        </div>
      )}
      <div className="border-t border-border">
        {passkeys.length === 0 ? (
          <EmptyState icon={KeyRound} title="No passkeys yet" testId="passkeys-empty">
            A passkey is kept by your device and unlocked by you, so it works where a password can be guessed
            or stolen. Add one on each device you sign in from.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-border" data-testid="passkeys-list">
            {passkeys.map((passkey) => (
              <li
                key={passkey.id}
                data-testid={`passkey-${passkey.id}`}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-5 py-3.5"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-ink-100 text-ink-600">
                    <KeyRound size={16} strokeWidth={1.75} aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-medium text-ink-950">{passkey.name}</p>
                    {passkey.createdAt && (
                      <p className="mt-0.5 text-[12px] text-ink-500" title={formatMoment(passkey.createdAt)}>
                        Added {timeAgo(passkey.createdAt)}
                      </p>
                    )}
                  </div>
                </div>
                <StatusChip tone={passkey.backedUp ? 'brand' : 'neutral'} size="xs">
                  {passkey.backedUp ? 'Synced to your devices' : 'On one device'}
                </StatusChip>
              </li>
            ))}
          </ul>
        )}
      </div>
    </SettingsCard>
  );
}
