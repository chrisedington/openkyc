import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Users } from 'lucide-react';
import { SECOND_APPROVER_ROLES } from '@openkyc/core/browser';
import { apiFetch } from '../../lib/api.ts';

export const canConfirmSecondApproval = (role: string) =>
  (SECOND_APPROVER_ROLES as readonly string[]).includes(role);

/** Whether anyone in the workspace other than this user could confirm a decision; null until known. */
function useSomeoneElseConfirms(userId: string | undefined, enabled: boolean): boolean | null {
  const [someone, setSomeone] = useState<boolean | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    apiFetch<{ members: Array<{ userId: string; role: string }> }>('/api/v1/team').then(
      (team) => {
        if (active)
          setSomeone(team.members.some((m) => m.userId !== userId && canConfirmSecondApproval(m.role)));
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [userId, enabled]);
  return someone;
}

/**
 * Warns that nobody else in the workspace could confirm the decision, so it would wait with no way on,
 * and offers the way out. Renders nothing while the team loads or when someone else can confirm.
 */
export function NobodyElseConfirms({
  userId,
  waiting = false,
}: {
  userId: string | undefined;
  waiting?: boolean;
}) {
  const someone = useSomeoneElseConfirms(userId, true);
  if (someone !== false) return null;
  return (
    <p className="mt-1.5 text-ink-800" data-testid="second-reviewer-nobody">
      {waiting
        ? 'Nobody else here can confirm it yet.'
        : 'Nobody else here can confirm it yet, so it would wait.'}{' '}
      <Link
        to="/settings?tab=team"
        data-testid="second-reviewer-invite"
        className="font-medium text-brand underline-offset-4 hover:underline"
      >
        Invite a senior reviewer
      </Link>
    </p>
  );
}

export function SecondApprovalReasons({ reasons, testId }: { reasons: string[]; testId: string }) {
  if (reasons.length === 0) return null;
  return (
    <ul className="mt-1 space-y-0.5 pl-5 text-ink-600" data-testid={testId}>
      {reasons.map((reason) => (
        <li key={reason} className="list-disc">
          {reason}
        </li>
      ))}
    </ul>
  );
}

/** Says, before a reviewer decides, that a second reviewer has to confirm the decision, and why. */
export function SecondReviewerNote({ reasons, userId }: { reasons: string[]; userId: string | undefined }) {
  return (
    <div
      className="mt-3 rounded-lg bg-review-soft/60 px-3 py-2.5 text-[12.5px]"
      data-testid="second-reviewer-note"
    >
      <p className="flex items-center gap-1.5 font-medium text-ink-900">
        <Users size={13} className="shrink-0 text-review" />A second reviewer confirms this before it takes
        effect
      </p>
      <SecondApprovalReasons reasons={reasons} testId="second-reviewer-reasons" />
      <NobodyElseConfirms userId={userId} />
    </div>
  );
}
