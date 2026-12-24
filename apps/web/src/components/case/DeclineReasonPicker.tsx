import { Check, ShieldAlert } from 'lucide-react';
import {
  DECLINE_REASON_COPY,
  DECLINE_REASONS,
  SANCTIONS_DECLINE_REASON,
  type DeclineReason,
} from '@openkyc/core/browser';

/**
 * What a decline lets the business tell the applicant. A case with a confirmed sanctions match
 * gets the general reason only, so nobody tells the applicant about the match.
 */
export function DeclineReasonPicker({
  subjectType,
  sanctionsMatch,
  value,
  onChange,
}: {
  subjectType: 'person' | 'business';
  sanctionsMatch: boolean;
  value: DeclineReason | null;
  onChange: (reason: DeclineReason) => void;
}) {
  const choices = sanctionsMatch
    ? [SANCTIONS_DECLINE_REASON]
    : DECLINE_REASONS.filter((code) => DECLINE_REASON_COPY[code].subjects.includes(subjectType));

  return (
    <fieldset className="mt-3" data-testid="decline-reason-picker">
      <legend className="text-[12px] font-medium text-ink-600">What the applicant can be told</legend>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {choices.map((code, i) => {
          const on = value === code;
          return (
            <label
              key={code}
              className={`btn-press flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12.5px] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink-950/30 ${
                on
                  ? 'border-ink-950 bg-ink-950 text-white'
                  : 'border-border bg-white text-ink-700 hover:border-ink-300'
              }`}
            >
              <input
                type="radio"
                name="decline-reason"
                className="sr-only"
                checked={on}
                // The picker comes first in a decline, so it takes the focus the composer opens with.
                autoFocus={value ? on : i === 0}
                onChange={() => onChange(code)}
                data-testid={`decline-reason-${code}`}
              />
              {on && <Check size={12} strokeWidth={2.5} aria-hidden />}
              {DECLINE_REASON_COPY[code].label}
            </label>
          );
        })}
      </div>
      {sanctionsMatch && (
        <p
          className="mt-2 flex items-start gap-1.5 text-[12.5px] text-ink-600"
          data-testid="decline-reason-sanctions"
        >
          <ShieldAlert size={14} className="mt-0.5 shrink-0 text-declined" aria-hidden="true" />
          This case has a confirmed sanctions match, so the decline gives the general reason. The applicant is
          not told about the match.
        </p>
      )}
      <p className="mt-2 text-[12.5px] text-ink-500" aria-live="polite" data-testid="decline-reason-preview">
        {value
          ? `Sent with the decision, for your system to show them: “${DECLINE_REASON_COPY[value].forApplicant}”`
          : 'Pick one. It is sent with the decision so your system can tell them why.'}
      </p>
    </fieldset>
  );
}
