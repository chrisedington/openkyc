import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

/** How long "Copied" shows before the button reads "Copy codes" again. */
const COPIED_MS = 2_000;

/**
 * Recovery codes as they are shown, once: each signs the person in once without the app. They can
 * copy them all at once, to put in a password manager.
 */
export function RecoveryCodes({
  codes,
  title,
  note,
  focusTitle = false,
}: {
  codes: string[];
  title: string;
  note: string;
  /** Brings the codes into view and focuses their title as they appear, when they were asked for. */
  focusTitle?: boolean;
}) {
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (!focusTitle) return;
    heading.current?.focus({ preventScroll: true });
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.current?.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
  }, [focusTitle]);

  useEffect(() => {
    if (copied !== 'yes') return;
    const timer = window.setTimeout(() => setCopied(null), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      setCopied('yes');
    } catch {
      setCopied('failed');
    }
  };

  return (
    <div
      ref={box}
      className="scroll-mt-20 scroll-mb-6 space-y-3 rounded-xl bg-ink-50 p-3.5"
      data-testid="two-factor-backup-codes"
    >
      <div className="flex items-center justify-between gap-3">
        <p
          ref={heading}
          tabIndex={focusTitle ? -1 : undefined}
          className="text-[12.5px] font-medium text-ink-900 outline-none"
        >
          {title}
        </p>
        <button
          type="button"
          onClick={() => void copy()}
          data-testid="two-factor-copy-codes"
          className="btn-press inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border bg-white px-2.5 py-1 text-[12px] font-medium text-ink-800 hover:bg-ink-50"
        >
          {copied === 'yes' ? (
            <Check size={13} className="text-approved" aria-hidden />
          ) : (
            <Copy size={13} aria-hidden />
          )}
          <span aria-live="polite">{copied === 'yes' ? 'Copied' : 'Copy codes'}</span>
        </button>
      </div>
      <p className="text-[12.5px] leading-relaxed text-ink-600">{note}</p>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-[12.5px] tabular-nums text-ink-900 select-all">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      {copied === 'failed' && (
        <p role="alert" className="text-[12px] text-declined">
          This browser would not copy them. Select the codes and copy them yourself.
        </p>
      )}
    </div>
  );
}
