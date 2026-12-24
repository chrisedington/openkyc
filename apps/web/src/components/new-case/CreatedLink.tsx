import { Check, Copy, ExternalLink, TriangleAlert } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { useCopy } from '../../lib/use-copy.ts';

export interface CreatedCase {
  id: string;
  referenceCode: string;
  applicantUrl: string;
  /** The link as a picture for a phone's camera; null when it could not be drawn. */
  qrDataUrl: string | null;
}

/** The link and QR code for the applicant, once a case is created, and the way to its page. */
export function CreatedLink({
  created,
  onTaken,
  onClose,
}: {
  created: CreatedCase;
  /** The link was copied or opened, so closing the dialog no longer loses it. */
  onTaken: () => void;
  onClose: () => void;
}) {
  const { copied, copy } = useCopy();
  const copyButton = useRef<HTMLButtonElement>(null);
  // The form this replaces held the focus; the one thing to do next takes it.
  useEffect(() => copyButton.current?.focus(), []);
  useEffect(() => {
    if (copied?.ok) onTaken();
  }, [copied, onTaken]);

  return (
    <div className="mt-4 space-y-4">
      <p className="text-[13px] leading-relaxed text-ink-600">
        Send this link to the applicant, or have them scan the code with their phone. It asks only for what
        your flow needs.{' '}
        <span className="font-medium text-ink-900">The link is shown only here, so copy it now.</span>
      </p>
      <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-ink-50/70 p-4">
        {created.qrDataUrl ? (
          <img
            src={created.qrDataUrl}
            alt="QR code of the applicant’s link"
            className="size-40 rounded-lg bg-white p-2 outline outline-1 outline-black/10"
          />
        ) : (
          <p className="text-[12.5px] text-ink-600" data-testid="created-qr-missing">
            The QR code could not be drawn. The link below works the same.
          </p>
        )}
        {/* The whole link is selected by a press, for when the clipboard is not allowed. */}
        <code
          data-testid="created-applicant-url"
          className="w-full rounded-lg border border-border bg-white px-3 py-2 font-mono text-[12px] break-all text-ink-800 select-all"
        >
          {created.applicantUrl}
        </code>
      </div>
      {copied && !copied.ok && (
        <p
          role="alert"
          data-testid="copy-applicant-url-failed"
          className="fade-in flex items-start gap-2 rounded-lg bg-review-soft/70 px-3 py-2 text-[12.5px] text-ink-800"
        >
          <TriangleAlert size={14} className="mt-0.5 shrink-0 text-review" aria-hidden />
          The browser did not allow copying. Press the link above to select it, then copy it yourself.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          ref={copyButton}
          type="button"
          data-testid="copy-applicant-url"
          onClick={() => void copy('applicant-url', created.applicantUrl)}
          className="btn-press flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium whitespace-nowrap text-white hover:bg-ink-800"
        >
          {copied?.ok ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
          <span aria-live="polite">{copied?.ok ? 'Copied' : 'Copy link'}</span>
        </button>
        <a
          href={created.applicantUrl}
          target="_blank"
          rel="noreferrer"
          onClick={onTaken}
          data-testid="open-applicant-url"
          className="btn-press flex items-center justify-center gap-1.5 rounded-xl border border-border bg-white px-4 py-2 text-[13px] font-medium whitespace-nowrap text-ink-800 hover:bg-ink-50"
        >
          Open the flow <ExternalLink size={13} aria-hidden />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
        <Link
          to={`/cases/${created.id}`}
          onClick={onClose}
          data-testid="open-created-case"
          className="btn-press flex items-center justify-center rounded-xl border border-border bg-white px-4 py-2 text-[13px] font-medium whitespace-nowrap text-brand hover:bg-brand-soft"
        >
          View case {created.referenceCode}
        </Link>
      </div>
    </div>
  );
}
