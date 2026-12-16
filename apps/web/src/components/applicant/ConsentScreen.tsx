import type { ConsentNotice } from '@openkyc/core/browser';
import { ArrowRight, ChevronDown, ExternalLink, Loader2, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { apiFetch, ApiError } from '../../lib/api.ts';
import { ScreenHeading } from './ApplicantShell.tsx';

/**
 * What the flow will take and why, shown exactly as the server wrote it, in layers: what will be
 * asked for and the sentence agreed to, with the whole notice one tap away. Nothing is collected
 * until the person agrees; the server records the notice they were shown (decision 0042).
 */
export function ConsentScreen(props: {
  token: string;
  brandName: string;
  notice: ConsentNotice;
  noticeSha256: string;
  onAgreed: () => Promise<unknown>;
}) {
  const { notice } = props;
  const [details, setDetails] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [declined, setDeclined] = useState(false);

  const agree = async () => {
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/api/applicant/${props.token}/consent`, {
        method: 'POST',
        body: JSON.stringify({ noticeSha256: props.noticeSha256 }),
      });
      await props.onAgreed();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'notice_changed') {
        setError('The notice has just changed. Please read it again.');
        await props.onAgreed();
      } else {
        setError(e instanceof ApiError ? e.message : 'That did not go through. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  if (declined) {
    return (
      <div
        className="fade-in flex flex-1 flex-col items-center justify-center py-10 text-center"
        data-testid="consent-declined"
      >
        <span className="flex size-14 items-center justify-center rounded-full bg-surface-2 text-ink-500">
          <ShieldCheck size={26} />
        </span>
        <ScreenHeading className="heading-balance mt-5 text-[20px] font-semibold tracking-tight text-ink-950">
          Nothing has been sent
        </ScreenHeading>
        <p className="body-pretty mt-2 max-w-[34ch] text-[13.5px] leading-relaxed text-ink-500">
          {props.brandName} has received nothing. Come back to this link when you are ready.
        </p>
        <button
          type="button"
          onClick={() => setDeclined(false)}
          data-testid="consent-reread"
          className="btn-press mt-6 rounded-xl border border-border px-4 py-2.5 text-[13.5px] font-medium text-ink-800 hover:bg-ink-50"
        >
          Read it again
        </button>
      </div>
    );
  }

  return (
    <div className="fade-in flex flex-1 flex-col" data-testid="consent-screen">
      <div className="flex flex-col items-center pt-2 text-center">
        <span className="flex size-14 items-center justify-center rounded-2xl bg-brand-soft text-brand">
          <ShieldCheck size={28} />
        </span>
        <ScreenHeading className="heading-balance mt-5 text-[22px] font-semibold tracking-tight text-ink-950">
          {notice.title}
        </ScreenHeading>
        <p className="body-pretty mt-1.5 max-w-[32ch] text-[14px] leading-relaxed text-ink-500">
          {notice.lead}
        </p>
      </div>

      {notice.collects.length > 0 && (
        <ol className="mt-7 space-y-3" aria-label="What you will be asked for" data-testid="consent-collects">
          {notice.collects.map((line, i) => (
            <li key={line} className="flex items-center gap-3 text-[14px] text-ink-900">
              <span className="tabular flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[12.5px] font-semibold text-ink-600">
                {i + 1}
              </span>
              {line}
            </li>
          ))}
        </ol>
      )}

      <div className="mt-auto pt-8">
        {/* The whole notice, one tap away: the hash the server keeps covers all of it. */}
        <button
          type="button"
          aria-expanded={details}
          aria-controls="consent-notice"
          onClick={() => setDetails(!details)}
          data-testid="consent-details-toggle"
          className="btn-press mx-auto flex items-center gap-1 rounded-lg px-2 py-1 text-[13px] font-medium text-ink-600 transition-colors hover:text-ink-950"
        >
          How your data is used
          <ChevronDown
            size={15}
            className={`transition-transform duration-200 ${details ? 'rotate-180' : ''}`}
          />
        </button>
        {details && (
          <div
            id="consent-notice"
            className="fade-in mt-3 space-y-2.5 rounded-2xl bg-surface-2 p-4 text-[12.5px] leading-relaxed text-ink-600"
            data-testid="consent-notice"
          >
            {notice.paragraphs.map((paragraph) => (
              <p key={paragraph} className="body-pretty">
                {paragraph}
              </p>
            ))}
            {notice.privacyPolicy && (
              <p>
                <a
                  href={notice.privacyPolicy}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="consent-privacy-policy"
                  className="inline-flex items-center gap-1 font-medium text-ink-900 underline decoration-ink-300 underline-offset-2 hover:decoration-ink-900"
                >
                  Read {props.brandName}’s privacy policy <ExternalLink size={12} aria-hidden />
                </a>
              </p>
            )}
          </div>
        )}

        <p
          id="consent-agreement"
          className="body-pretty mt-4 text-center text-[12.5px] leading-relaxed text-ink-500"
          data-testid="consent-agreement"
        >
          {notice.agreement}
        </p>

        {error && (
          <p
            role="alert"
            data-testid="consent-error"
            className="fade-in mt-3 rounded-xl bg-declined-soft px-3.5 py-2.5 text-[12.5px] text-declined"
          >
            {error}
          </p>
        )}

        <div className="mt-3 flex flex-col gap-1">
          <button
            type="button"
            aria-describedby="consent-agreement"
            aria-disabled={busy || undefined}
            onClick={busy ? undefined : () => void agree()}
            data-testid="consent-agree"
            className="btn-press flex h-12 items-center justify-center gap-1.5 rounded-xl bg-ink-950 text-[14.5px] font-medium text-white transition-colors hover:bg-ink-800 aria-disabled:opacity-60"
          >
            {busy ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <>
                Agree and continue <ArrowRight size={15} />
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => setDeclined(true)}
            data-testid="consent-decline"
            className="btn-press h-10 rounded-xl text-[13px] font-medium text-ink-500 transition-colors hover:bg-ink-50 hover:text-ink-900"
          >
            Not now
          </button>
        </div>
      </div>
    </div>
  );
}
