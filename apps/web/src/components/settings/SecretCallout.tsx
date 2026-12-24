import { KeyRound } from 'lucide-react';
import type { ReactNode } from 'react';
import { CopyButton } from '../CopyButton.tsx';
import { BTN_QUIET } from './ui.tsx';

/** A secret the server gives once, and what it belongs to, kept by the page until it is dismissed. */
export interface ShownSecret {
  /** What the secret is for: a key's name, an endpoint's address. */
  owner: string;
  secret: string;
}

/**
 * A secret that is shown only now. It stays on the page, across tabs, until the person says they
 * have saved it: the server keeps no copy to show again.
 */
export function SecretCallout({
  title,
  shown,
  testId,
  copyTestId,
  dismissTestId,
  onDismiss,
  children,
}: {
  title: string;
  shown: ShownSecret;
  /** On the secret itself, and nothing else. */
  testId: string;
  copyTestId: string;
  dismissTestId: string;
  onDismiss: () => void;
  /** Where to keep it, and what to do next. */
  children: ReactNode;
}) {
  return (
    <div className="fade-in rounded-xl border border-brand/30 bg-brand-soft p-4">
      {/* Only the title is announced: a screen reader should not read a secret out loud unasked. */}
      <p role="status" className="flex items-center gap-2 text-[13px] font-semibold text-brand-strong">
        <KeyRound size={14} strokeWidth={1.75} className="shrink-0" aria-hidden />
        {title}
      </p>
      <p className="mt-0.5 truncate text-[12px] text-ink-600" title={shown.owner}>
        {shown.owner}
      </p>
      <code
        data-testid={testId}
        className="mt-2.5 block rounded-lg bg-white px-3 py-2 font-mono text-[12.5px] break-all text-ink-950 select-all"
      >
        {shown.secret}
      </code>
      <p className="body-pretty mt-2 text-[12.5px] leading-relaxed text-ink-700">
        <span className="font-medium text-ink-950">Shown once.</span> {children}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <CopyButton
          text={shown.secret}
          testId={copyTestId}
          className="border border-brand/30 bg-white px-3 py-2 text-[12.5px] text-ink-900 hover:bg-ink-50"
        />
        <button type="button" onClick={onDismiss} data-testid={dismissTestId} className={BTN_QUIET}>
          I have saved it
        </button>
      </div>
    </div>
  );
}
