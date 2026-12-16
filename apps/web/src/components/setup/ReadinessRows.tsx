import { ArrowRight, CheckCircle2, CircleDashed, ExternalLink, UserRound } from 'lucide-react';
import { Link } from 'react-router';
import type { CheckReadiness, CheckState, ReadinessAction } from '@openkyc/core/browser';
import { StatusChip, type ChipTone } from '../StatusChip.tsx';

const STATES: Record<
  CheckState,
  { label: string; tone: ChipTone; Icon: typeof CheckCircle2; color: string }
> = {
  automatic: { label: 'Automatic', tone: 'approved', Icon: CheckCircle2, color: 'text-approved' },
  person: { label: 'Goes to a person', tone: 'review', Icon: UserRound, color: 'text-review' },
  off: { label: 'Off', tone: 'neutral', Icon: CircleDashed, color: 'text-ink-500' },
};

/** Where in the console an action is done: the lists page, or the provider's row on Providers. */
export const actionPath = (action: ReadinessAction): string =>
  action.page === 'lists'
    ? '/lists'
    : action.provider
      ? `/providers#provider-${action.provider}`
      : '/providers';

export function StateChip({ check }: { check: CheckReadiness }) {
  const { label, tone } = STATES[check.state];
  return (
    <StatusChip tone={tone} size="xs" testId={`setup-check-state-${check.id}`}>
      {label}
    </StatusChip>
  );
}

/**
 * What changes a check: for an admin, a link to the page that does it and where a key is made; for
 * anyone else, who to ask.
 */
export function CheckAction(props: { check: CheckReadiness; canManage: boolean; primary?: boolean }) {
  const { check } = props;
  if (!check.action) return null;
  if (!props.canManage) {
    return (
      <p className="text-[12.5px] font-medium text-ink-700" data-testid={`setup-check-ask-admin-${check.id}`}>
        Ask an admin of this workspace
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Link
        to={actionPath(check.action)}
        data-testid={`setup-check-action-${check.id}`}
        className={`btn-press inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
          props.primary
            ? 'bg-ink-950 text-white hover:bg-ink-800'
            : 'border border-border bg-white text-ink-800 hover:bg-ink-50'
        }`}
      >
        {check.action.label}
        <ArrowRight size={13} aria-hidden />
      </Link>
      {check.keyPage && (
        <a
          href={check.keyPage.url}
          target="_blank"
          rel="noreferrer"
          data-testid={`setup-check-key-${check.id}`}
          className="inline-flex items-center gap-1 rounded text-[12.5px] font-medium text-brand underline-offset-4 hover:underline"
        >
          {check.keyPage.label}
          <ExternalLink size={12} aria-hidden />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      )}
    </div>
  );
}

/** A command in a hint, such as pnpm models:fetch, set as code that never breaks across lines. */
function WithCommands({ text }: { text: string }) {
  return (
    <>
      {text.split(/(pnpm [\w:-]+)/).map((part, i) =>
        i % 2 === 1 ? (
          <code key={`${i}:${part}`} className="font-mono text-[11.5px] whitespace-nowrap text-ink-700">
            {part}
          </code>
        ) : (
          part
        ),
      )}
    </>
  );
}

/**
 * One check: what it uses and whether it answers. A check that answers, with nothing to improve,
 * takes one line; any other also says why and what changes it.
 */
export function ReadinessRow(props: {
  check: CheckReadiness;
  canManage: boolean;
  primary?: boolean;
  /** One line for every check, whatever its state. */
  compact?: boolean;
}) {
  const { check, canManage } = props;
  const { Icon, color } = STATES[check.state];
  // A check that answers still opens when something would improve it, such as a register on without its key.
  const hint = canManage ? check.hint : undefined;
  const detailed =
    !props.compact && (check.state !== 'automatic' || check.action !== null || hint !== undefined);
  return (
    <li
      className="flex gap-3 px-4 py-3 sm:px-5"
      data-testid={`setup-check-${check.id}`}
      data-state={check.state}
    >
      <Icon size={16} className={`mt-0.5 shrink-0 ${color}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="text-[13px] font-medium text-ink-950">
              {check.label}
              {check.businessOnly && <span className="font-normal text-ink-500"> · business cases</span>}
            </h3>
            <p className="text-[12.5px] text-ink-600" data-testid={`setup-check-source-${check.id}`}>
              {check.source}
            </p>
          </div>
          <span className="shrink-0">
            <StateChip check={check} />
          </span>
        </div>
        {props.compact && hint && (
          <p className="mt-1 max-w-2xl text-[12px] leading-relaxed text-ink-500">
            <WithCommands text={hint} />
          </p>
        )}
        {detailed && (
          <div className="mt-1.5 space-y-2">
            <p className="max-w-2xl text-[12.5px] leading-relaxed text-ink-500">{check.reason}</p>
            {hint && (
              <p className="max-w-2xl text-[12px] leading-relaxed text-ink-500">
                <WithCommands text={hint} />
              </p>
            )}
            <CheckAction check={check} canManage={canManage} primary={props.primary} />
          </div>
        )}
      </div>
    </li>
  );
}
