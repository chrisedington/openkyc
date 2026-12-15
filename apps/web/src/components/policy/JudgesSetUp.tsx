import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router';
import { CONSENSUS_MIN_MODELS } from '@openkyc/core/browser';

/**
 * How many models judge in this workspace, under the rule that asks for two or more. When the rule
 * is on and too few are set up, it says every case will wait for a person, and links to Providers.
 */
export function JudgesSetUp({ count, required }: { count: number | null; required: boolean }) {
  if (count === null) return null;
  const enough = count >= CONSENSUS_MIN_MODELS;
  const short = required && !enough;
  const setUp =
    count === 0
      ? 'No model is set up to judge'
      : `${count === 1 && short ? 'Only 1' : count} ${count === 1 ? 'model is' : 'models are'} set up to judge`;
  const said = short
    ? `${setUp}, so every case waits for a person.`
    : count === 0
      ? `${setUp}; the built-in rules do.`
      : `${setUp}.`;
  return (
    <span
      data-testid="policy-judging-models"
      data-enough={enough}
      data-short={short}
      className={`mt-2 flex items-start gap-2 text-[12px] leading-relaxed ${short ? 'text-review' : 'text-ink-600'}`}
    >
      <span
        aria-hidden
        className={`mt-[7px] size-1.5 shrink-0 rounded-full ${enough ? 'bg-approved' : short ? 'bg-review' : 'bg-ink-300'}`}
      />
      <span>
        {said}{' '}
        {!enough && (
          <Link
            to="/providers"
            data-testid="policy-judging-models-link"
            className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-brand underline-offset-4 hover:underline"
          >
            Set up models <ArrowRight size={12} />
          </Link>
        )}
      </span>
    </span>
  );
}
