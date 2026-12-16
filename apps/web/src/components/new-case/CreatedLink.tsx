import { Check, Copy, ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';

export interface CreatedCase {
  id: string;
  referenceCode: string;
  applicantUrl: string;
  qrDataUrl: string;
}

/** The link and QR code for the applicant, once a case is created, and the way to its page. */
export function CreatedLink({ created, onClose }: { created: CreatedCase; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-5 space-y-4">
      <p className="text-[13px] text-ink-600">
        Share this hosted verification link or QR code with your applicant. The flow asks only what your
        workflow requires.
      </p>
      <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-ink-50/70 p-4">
        <img
          src={created.qrDataUrl}
          alt="Applicant verification QR code"
          className="size-40 rounded-lg bg-white p-2 outline outline-1 outline-black/10"
        />
        <code
          data-testid="created-applicant-url"
          className="w-full truncate rounded-lg border border-border bg-white px-3 py-2 font-mono text-[12px] text-ink-800"
        >
          {created.applicantUrl}
        </code>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="copy-applicant-url"
          onClick={() => {
            navigator.clipboard.writeText(created.applicantUrl);
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          }}
          className="btn-press flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-ink-950 py-2 text-[13px] font-medium text-white"
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? 'Copied' : 'Copy link'}
        </button>
        <a
          href={created.applicantUrl}
          target="_blank"
          rel="noreferrer"
          data-testid="open-applicant-url"
          className="btn-press flex items-center justify-center gap-1.5 rounded-xl border border-border bg-white px-4 py-2 text-[13px] font-medium text-ink-800 hover:bg-ink-50"
        >
          Open flow <ExternalLink size={13} />
        </a>
        <Link
          to={`/cases/${created.id}`}
          onClick={onClose}
          data-testid="open-created-case"
          className="btn-press flex items-center justify-center rounded-xl border border-border bg-white px-4 py-2 text-[13px] font-medium text-brand hover:bg-brand-soft"
        >
          View case {created.referenceCode}
        </Link>
      </div>
    </div>
  );
}
