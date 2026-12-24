import {
  ArrowRight,
  Contact,
  KeyRound,
  Sparkles,
  Timer,
  UserRound,
  UserRoundCheck,
  type LucideIcon,
} from 'lucide-react';
import { Link } from 'react-router';
import {
  auditActionLabel,
  auditActorLabel,
  auditEntryDetails,
  isAutomatedActor,
} from '../../lib/audit-labels.ts';
import { formatClock, formatMoment } from '../../lib/time.ts';
import { CopyButton } from '../CopyButton.tsx';
import { caseStateLabel } from '../StatusChip.tsx';

/** One entry of the audit log, as GET /api/v1/audit sends it. */
export interface AuditEntry {
  id: string;
  caseId: string | null;
  action: string;
  actorKind: string;
  previousState: string | null;
  newState: string | null;
  reason: string | null;
  metadata: Record<string, unknown>;
  entryHash: string;
  createdAt: string;
}

const ACTOR_ICONS: Record<string, LucideIcon> = {
  reviewer: UserRoundCheck,
  operator: UserRound,
  user: UserRound,
  applicant: Contact,
  api: KeyRound,
  worker: Sparkles,
  scheduler: Timer,
};

/** Everything a search looks through: the words on the row, and the stored action behind them. */
export const entryText = (entry: AuditEntry): string =>
  [
    auditActionLabel(entry.action),
    entry.action,
    entry.reason ?? '',
    auditActorLabel(entry.actorKind),
    entry.caseId ?? '',
    ...auditEntryDetails(entry.metadata).map((d) => `${d.label} ${d.value}`),
  ]
    .join('\n')
    .toLowerCase();

/**
 * One entry: what happened in words, who did it, and what a person citing it needs: the stored
 * action, the time and the entry's hash. The system's work carries the agent colour; a person's never does.
 */
export function AuditEntryRow({ entry }: { entry: AuditEntry }) {
  const automated = isAutomatedActor(entry.actorKind);
  const Icon = ACTOR_ICONS[entry.actorKind] ?? UserRound;
  const moved = entry.newState !== null && entry.previousState !== entry.newState;
  const details = auditEntryDetails(entry.metadata);
  return (
    <li
      className="flex gap-3 px-4 py-2.5 transition-colors hover:bg-ink-50/60"
      data-testid={`audit-entry-${entry.id}`}
    >
      <span
        className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full ${
          automated ? 'bg-agent-soft text-agent' : 'bg-ink-100 text-ink-600'
        }`}
      >
        <Icon size={14} strokeWidth={1.75} aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <p className="min-w-0 text-[13px] text-ink-950">
            <span className="font-medium">{auditActionLabel(entry.action)}</span>
            <span className="text-ink-500"> by </span>
            <span
              className={automated ? 'font-medium text-agent' : 'text-ink-700'}
              data-testid={`audit-entry-actor-${entry.id}`}
            >
              {auditActorLabel(entry.actorKind).toLowerCase()}
            </span>
          </p>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {entry.caseId && (
              <Link
                to={`/cases/${entry.caseId}`}
                data-testid={`audit-entry-case-${entry.id}`}
                className="inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[12px] font-medium text-brand hover:bg-brand-soft"
              >
                Open the case <ArrowRight size={12} aria-hidden />
              </Link>
            )}
            <span title="This entry’s hash. Copy it to cite the entry.">
              <CopyButton
                text={entry.entryHash}
                label={`${entry.entryHash.slice(0, 8)}…`}
                testId={`audit-entry-hash-${entry.id}`}
                className="px-1.5 py-0.5 font-mono text-[11px] text-ink-500 hover:bg-ink-100 hover:text-ink-800"
              />
            </span>
            <time
              dateTime={entry.createdAt}
              title={formatMoment(entry.createdAt)}
              className="w-16 text-right text-[11.5px] text-ink-500 tabular"
            >
              {formatClock(entry.createdAt)}
            </time>
          </div>
        </div>
        <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-[12px] text-ink-500">
          <code className="min-w-0 font-mono text-[11px] break-words">{entry.action}</code>
          {moved && entry.newState && (
            <span>
              {entry.previousState ? `${caseStateLabel(entry.previousState)} → ` : 'Now '}
              {caseStateLabel(entry.newState)}
            </span>
          )}
          {details.map((detail) => (
            <span key={detail.label} className="min-w-0">
              {detail.label}{' '}
              <span className="font-mono text-[11.5px] break-words text-ink-800">{detail.value}</span>
            </span>
          ))}
        </div>
        {entry.reason && (
          <p className="mt-1 max-w-3xl text-[12.5px] leading-relaxed break-words text-ink-700">
            {entry.reason}
          </p>
        )}
      </div>
    </li>
  );
}
