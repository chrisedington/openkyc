import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Users } from 'lucide-react';
import { SECOND_APPROVER_ROLES } from '@openkyc/core/browser';
import { apiFetch } from '../../lib/api.ts';

const confirms = (role: string) => (SECOND_APPROVER_ROLES as readonly string[]).includes(role);

/**
 * Says, before a reviewer decides, that a second reviewer has to confirm the decision and why, and
 * warns when nobody else in the workspace could, so the decision would wait with no way on.
 */
export function SecondReviewerNote({ reasons, userId }: { reasons: string[]; userId: string | undefined }) {
  const [nobodyElse, setNobodyElse] = useState(false);
  useEffect(() => {
    let active = true;
    apiFetch<{ members: Array<{ userId: string; role: string }> }>('/api/v1/team').then(
      (team) => active && setNobodyElse(!team.members.some((m) => m.userId !== userId && confirms(m.role))),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [userId]);

  return (
    <div
      className="mt-3 rounded-lg bg-review-soft/60 px-3 py-2.5 text-[12.5px]"
      data-testid="second-reviewer-note"
    >
      <p className="flex items-center gap-1.5 font-medium text-ink-900">
        <Users size={13} className="shrink-0 text-review" />A second reviewer confirms this before it takes
        effect
      </p>
      <ul className="mt-1 space-y-0.5 pl-5 text-ink-600">
        {reasons.map((reason) => (
          <li key={reason} className="list-disc">
            {reason}
          </li>
        ))}
      </ul>
      {nobodyElse && (
        <p className="mt-1.5 text-ink-800" data-testid="second-reviewer-nobody">
          Nobody else here can confirm it yet, so it would wait.{' '}
          <Link
            to="/settings?tab=team"
            data-testid="second-reviewer-invite"
            className="font-medium text-brand underline-offset-4 hover:underline"
          >
            Invite a senior reviewer
          </Link>
        </p>
      )}
    </div>
  );
}
