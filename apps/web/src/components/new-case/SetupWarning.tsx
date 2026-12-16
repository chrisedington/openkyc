import { AlertTriangle, ArrowRight } from 'lucide-react';
import { Link } from 'react-router';
import { readinessOf, type CheckReadiness } from '@openkyc/core/browser';
import { actionPath } from '../setup/ReadinessRows.tsx';

/**
 * Says, before a case is created, which of its checks will go to a person because nothing is set
 * up for them. It never stops the case being created.
 */
export function SetupWarning(props: {
  readiness: readonly CheckReadiness[] | null;
  subjectType: 'person' | 'business';
  canManage: boolean;
}) {
  if (!props.readiness) return null;
  const screening = readinessOf(props.readiness, 'screening');
  const registries = readinessOf(props.readiness, 'registries');
  const lines: Array<{ check: CheckReadiness; text: string }> = [];
  if (screening && screening.state !== 'automatic') {
    lines.push({
      check: screening,
      text: 'Screening has no source yet, so a person will have to screen the names on this case.',
    });
  }
  if (props.subjectType === 'business' && registries && registries.state !== 'automatic') {
    lines.push({
      check: registries,
      text: 'No company register is on, so a person will have to look this company up.',
    });
  }
  if (lines.length === 0) return null;

  return (
    <div
      role="note"
      data-testid="new-case-setup-warning"
      className="fade-in flex gap-2.5 rounded-xl bg-review-soft/70 px-3.5 py-3 text-[12.5px] leading-relaxed text-ink-800"
    >
      <AlertTriangle size={15} className="mt-0.5 shrink-0 text-review" aria-hidden />
      <div className="min-w-0 space-y-1.5">
        {lines.map(({ check, text }) => (
          <p key={check.id} data-testid={`new-case-setup-warning-${check.id}`}>
            {text}
            {props.canManage && check.action && (
              <>
                {' '}
                <Link
                  to={actionPath(check.action)}
                  data-testid={`new-case-setup-action-${check.id}`}
                  className="inline-flex items-center gap-0.5 font-medium whitespace-nowrap text-ink-950 underline decoration-ink-950/30 underline-offset-2 hover:decoration-ink-950"
                >
                  {check.action.label}
                  <ArrowRight size={12} aria-hidden />
                </Link>
              </>
            )}
          </p>
        ))}
        <p className="text-ink-600">
          You can still create it.
          {!props.canManage && ' An admin of this workspace can set up a source.'}
        </p>
      </div>
    </div>
  );
}
