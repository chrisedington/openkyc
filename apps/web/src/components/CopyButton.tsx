import { Check, Copy } from 'lucide-react';
import { useCopy } from '../lib/use-copy.ts';

/**
 * Copies text and says so for a moment, or says that the browser refused: a page served over plain
 * http has no clipboard, and a secret shown once must not look copied when it was not.
 */
export function CopyButton({
  text,
  testId,
  label = 'Copy',
  className = 'border border-border bg-white px-2.5 py-1.5 text-[12px] text-ink-700 hover:bg-ink-50',
}: {
  text: string;
  testId: string;
  label?: string;
  /** The button's colours and padding; its layout, radius and press feedback are fixed. */
  className?: string;
}) {
  const { copied: result, copy } = useCopy();
  const copied = result?.ok === true;
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={() => void copy(testId, text)}
      className={`btn-press inline-flex shrink-0 items-center gap-1.5 rounded-lg font-medium ${className}`}
    >
      {copied ? <Check size={13} className="text-approved" aria-hidden /> : <Copy size={13} aria-hidden />}
      <span aria-live="polite">{copied ? 'Copied' : result ? 'Could not copy' : label}</span>
    </button>
  );
}
