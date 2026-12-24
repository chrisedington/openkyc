import { Laptop, Monitor, Smartphone, Tablet, type LucideIcon } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { plural } from '../../lib/text.ts';
import { formatMoment, timeAgo } from '../../lib/time.ts';
import { ConfirmAction } from '../ConfirmAction.tsx';
import { EmptyState, LoadError, SkeletonList } from '../States.tsx';
import { StatusChip } from '../StatusChip.tsx';
import { attempt } from './failures.ts';
import { CONFIRM_TRIGGER, SettingsCard, StaleList } from './ui.tsx';
import { useReloadable } from '../../lib/use-reloadable.ts';
import { deviceName, readUserAgent, type DeviceKind } from './user-agent.ts';

interface SessionRow {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  isCurrent: boolean;
  createdAt: string;
  updatedAt: string;
}

const DEVICE_ICON: Record<DeviceKind, LucideIcon> = {
  phone: Smartphone,
  tablet: Tablet,
  computer: Monitor,
};

/** Every browser signed in to this account, and the way to sign any other one out. */
export function SessionsCard({ className = '' }: { className?: string }) {
  const { data, failed, reload, update } = useReloadable<{ sessions: SessionRow[] }>(
    '/api/security/sessions',
  );
  const others = data?.sessions.filter((s) => !s.isCurrent) ?? [];
  // This browser first: it is the one the reader can be sure of.
  const sessions = data ? [...data.sessions.filter((s) => s.isCurrent), ...others] : null;

  const signOutOthers = () =>
    attempt(
      () => apiFetch('/api/security/sessions/revoke-others', { method: 'POST' }),
      'The other sessions could not be signed out. Try again.',
    ).then(() => update((held) => ({ sessions: held.sessions.filter((s) => s.isCurrent) })));

  return (
    <SettingsCard
      icon={Laptop}
      title="Where you are signed in"
      description="Each browser signed in to your account. Sign out any you do not recognise, then change your password."
      testId="sessions-card"
      className={className}
      action={
        others.length > 0 && (
          <ConfirmAction
            label="Sign out other sessions"
            question={`Sign out ${plural(others.length, 'other browser', 'other browsers')}?`}
            confirmLabel="Sign out"
            busyLabel="Signing out…"
            run={signOutOthers}
            testId="revoke-other-sessions-button"
            triggerClassName={`${CONFIRM_TRIGGER} border border-border bg-white`}
          />
        )
      }
    >
      <div className="border-t border-border">
        {sessions === null ? (
          failed ? (
            <LoadError what="Your sessions" onRetry={reload} testId="sessions-load-error" />
          ) : (
            <SkeletonList rows={2} testId="sessions-loading" />
          )
        ) : sessions.length === 0 ? (
          <EmptyState icon={Laptop} title="No sessions to show" testId="sessions-empty">
            A browser appears here once it signs in to your account.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-border" data-testid="sessions-list">
            {sessions.map((session) => {
              const Icon = DEVICE_ICON[readUserAgent(session.userAgent).kind];
              const name = deviceName(session.userAgent);
              return (
                <li
                  key={session.id}
                  data-testid={`session-${session.id}`}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3.5"
                >
                  <div className="flex min-w-0 flex-1 basis-44 items-center gap-3">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-ink-100 text-ink-600">
                      <Icon size={17} strokeWidth={1.75} aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px] font-medium text-ink-950">
                        <span title={session.userAgent ?? undefined}>{name}</span>
                        {session.isCurrent && (
                          <StatusChip tone="brand" size="xs" testId="session-current">
                            This device
                          </StatusChip>
                        )}
                      </p>
                      <p className="mt-0.5 text-[12px] text-ink-500">
                        <span title={formatMoment(session.updatedAt)}>
                          {session.isCurrent ? 'Active now' : `Last active ${timeAgo(session.updatedAt)}`}
                        </span>
                        {session.ipAddress && (
                          <>
                            {' · '}
                            <span className="tabular">{session.ipAddress}</span>
                          </>
                        )}
                        {(session.isCurrent || timeAgo(session.createdAt) !== timeAgo(session.updatedAt)) && (
                          <>
                            {' · '}
                            <span title={formatMoment(session.createdAt)}>
                              Signed in {timeAgo(session.createdAt)}
                            </span>
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                  {!session.isCurrent && (
                    <span className="ml-auto">
                      <ConfirmAction
                        label="Sign out"
                        ariaLabel={`Sign out ${name}`}
                        confirmLabel="Sign out"
                        busyLabel="Signing out…"
                        run={() =>
                          attempt(
                            () => apiFetch(`/api/security/sessions/${session.id}`, { method: 'DELETE' }),
                            'That session could not be signed out. Try again.',
                          ).then(() =>
                            update((held) => ({
                              sessions: held.sessions.filter((s) => s.id !== session.id),
                            })),
                          )
                        }
                        testId={`revoke-session-${session.id}`}
                      />
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {sessions !== null && failed && <StaleList onRetry={reload} testId="sessions-refresh" />}
      </div>
    </SettingsCard>
  );
}
