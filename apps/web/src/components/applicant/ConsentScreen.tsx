import type { ConsentNotice } from '@openkyc/core/browser';
import { ArrowRight, Check, ExternalLink, Loader2, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { apiFetch, ApiError } from '../../lib/api.ts';
import { ScreenHeading } from './ApplicantShell.tsx';

/**
 * What the flow will take and why, shown exactly as the server wrote it. Nothing is collected until
 * the person ticks the box and agrees; the server records the notice they saw.
 */
export function ConsentScreen(props: {
  token: string;
  brandName: string;
  notice: ConsentNotice;
  noticeSha256: string;
  onAgreed: () => Promise<unknown>;
}) {
  const { notice } = props;
  const [checked, setChecked] = useState(false);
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
        setChecked(false);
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
          {props.brandName} has received nothing from this page. The link stays open, so you can come back to
          it when you are ready.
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
      <ScreenHeading className="heading-balance text-[22px] font-semibold tracking-tight text-ink-950">
        {notice.title}
      </ScreenHeading>
      <p className="body-pretty mt-1 text-[13.5px] leading-relaxed text-ink-500">{notice.lead}</p>

      {notice.collects.length > 0 && (
        <section className="mt-5 rounded-2xl bg-surface-2 p-4" aria-labelledby="consent-collects">
          <h2 id="consent-collects" className="text-[12px] font-medium text-ink-500">
            You will be asked for
          </h2>
          <ul className="mt-2.5 space-y-2" data-testid="consent-collects">
            {notice.collects.map((line) => (
              <li key={line} className="flex items-start gap-2.5 text-[13.5px] text-ink-900">
                <Check size={15} className="mt-0.5 shrink-0 text-brand" strokeWidth={2.25} />
                {line}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mt-5 space-y-2.5 text-[13px] leading-relaxed text-ink-600" data-testid="consent-notice">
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

      <label
        className={`mt-6 flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-colors ${
          checked ? 'border-brand bg-brand-soft/40' : 'border-border hover:bg-ink-50'
        }`}
      >
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => setChecked(e.target.checked)}
          data-testid="consent-checkbox"
          className="mt-0.5 size-4.5 shrink-0 accent-[var(--color-brand)]"
        />
        <span className="text-[13.5px] leading-snug font-medium text-ink-900">{notice.agreement}</span>
      </label>

      {error && (
        <p
          role="alert"
          data-testid="consent-error"
          className="fade-in mt-3 rounded-xl bg-declined-soft px-3.5 py-2.5 text-[12.5px] text-declined"
        >
          {error}
        </p>
      )}

      <div className="mt-auto flex flex-col gap-1.5 pt-5">
        <button
          type="button"
          disabled={!checked || busy}
          onClick={() => void agree()}
          data-testid="consent-agree"
          className="btn-press flex h-11 items-center justify-center gap-1.5 rounded-xl bg-ink-950 text-[14px] font-medium text-white transition-opacity hover:bg-ink-800 disabled:opacity-40"
        >
          {busy ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <>
              Agree and start <ArrowRight size={15} />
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
  );
}
