import { ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router';
import { CONSENSUS_MIN_MODELS } from '@openkyc/core/browser';

/**
 * How many models can judge in this workspace, under the rule that asks for two or more. When the rule
 * applies and too few can, it says every case will wait for a person. The link to Providers opens in
 * another tab, so the unpublished policy stays as it is.
 */
export function JudgesSetUp({ count, required }: { count: number | null; required: boolean }) {
  if (count === null) return null;
  const enough = count >= CONSENSUS_MIN_MODELS;
  const short = required && !enough;
  const can =
    count === 0
      ? 'No model can judge'
      : `${count === 1 && short ? 'Only 1' : count} ${count === 1 ? 'model' : 'models'} can judge`;
  const said = short
    ? `${can}, so every case waits for a person.`
    : count === 0
      ? `${can}; the built-in rules do.`
      : `${can}.`;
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
            target="_blank"
            rel="noopener"
            data-testid="policy-judging-models-link"
            className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-brand underline-offset-4 hover:underline"
          >
            Set up models <ArrowUpRight size={12} />
          </Link>
        )}
      </span>
    </span>
  );
}
