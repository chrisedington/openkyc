import { ArrowRight, CheckCircle2, Clock3, Monitor, XCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { publicCaseStatus, type CaseState } from '@openkyc/core/browser';
import { plural } from '../../lib/text.ts';
import { useKeepFocus } from '../../lib/use-keep-focus.ts';
import { ScreenHeading } from './ApplicantShell.tsx';
import { useAnnounce } from './announcer.tsx';

// Going back by itself is a time limit on reading this screen. WCAG 2.2.1 asks for at least twenty
// seconds to stop it with one action, which is what Stay here does.
const RETURN_DELAY_SECONDS = 20;

interface Copy {
  tone: 'approved' | 'waiting' | 'closed';
  title: string;
  body: (brand: string) => string;
}

/** Who was verified. Unknown once the case is closed: the server no longer says, so the words fit both. */
type Subject = 'person' | 'business' | undefined;

const APPROVED: Record<'person' | 'business' | 'either', Copy> = {
  person: {
    tone: 'approved',
    title: 'You’re verified',
    body: (brand) => `${brand} has confirmed your identity.`,
  },
  business: {
    tone: 'approved',
    title: 'Your company is verified',
    body: (brand) => `${brand} has confirmed your company’s details.`,
  },
  either: {
    tone: 'approved',
    title: 'Verification complete',
    body: (brand) => `${brand} has confirmed the details you sent.`,
  },
};

const COPY: Record<'waiting' | 'withdrawn' | 'expired', Copy> = {
  waiting: {
    tone: 'waiting',
    title: 'Thanks, that’s everything',
    body: (brand) => `${brand} will review your details and let you know the outcome.`,
  },
  withdrawn: {
    tone: 'closed',
    title: 'This verification was cancelled',
    body: (brand) => `${brand} cancelled it. If you still need to verify, ask them for a new link.`,
  },
  expired: {
    tone: 'closed',
    title: 'This link has expired',
    body: (brand) => `It was open for a limited time. Ask ${brand} for a new link.`,
  },
};

function copyFor(state: CaseState, subject: Subject): Copy {
  if (state === 'approved') return APPROVED[subject ?? 'either'];
  if (state === 'withdrawn') return COPY.withdrawn;
  if (state === 'expired') return COPY.expired;
  // A decline is the business's to explain, so the applicant hears the same as while it is reviewed.
  return COPY.waiting;
}

/** The return address the business gave, with the case and its status for its own page to read. */
function returnHref(returnUrl: string, caseId: string, state: CaseState): string {
  const url = new URL(returnUrl);
  url.searchParams.set('caseId', caseId);
  url.searchParams.set('status', publicCaseStatus(state));
  return url.toString();
}

/** The last screen: what happens next, the reference to quote, and the way back to the business. */
export function CompleteScreen(props: {
  state: CaseState;
  caseId: string;
  brandName: string;
  referenceCode: string;
  retentionDays: number;
  subject?: Subject;
  returnUrl: string | null;
  /** True right after submitting, when going back by itself is what the person expects. */
  autoReturn: boolean;
  /** This is the phone a computer handed the flow to: the computer takes the person back. */
  handedOff?: boolean;
}) {
  const copy = copyFor(props.state, props.subject);
  const href = props.returnUrl ? returnHref(props.returnUrl, props.caseId, props.state) : null;
  const [secondsLeft, setSecondsLeft] = useState<number | null>(
    href && props.autoReturn ? RETURN_DELAY_SECONDS : null,
  );

  useEffect(() => {
    if (secondsLeft === null || !href) return;
    if (secondsLeft <= 0) {
      window.location.assign(href);
      return;
    }
    const timer = window.setTimeout(() => setSecondsLeft(secondsLeft - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [secondsLeft, href]);

  // Said once, after the heading: a number read out every second would talk over the screen.
  const announce = useAnnounce();
  const countsDown = href !== null && props.autoReturn;
  useEffect(() => {
    if (countsDown) {
      announce(
        `Taking you back to ${props.brandName} in ${RETURN_DELAY_SECONDS} seconds. Choose Stay here to stay on this page.`,
      );
    }
  }, [countsDown, announce, props.brandName]);
  const returnRef = useRef<HTMLAnchorElement>(null);
  const keepFocus = useKeepFocus(() => returnRef.current);

  const Icon = copy.tone === 'approved' ? CheckCircle2 : copy.tone === 'closed' ? XCircle : Clock3;
  const badge =
    copy.tone === 'approved'
      ? 'bg-approved text-white'
      : copy.tone === 'closed'
        ? 'bg-surface-2 text-ink-500'
        : 'bg-brand-soft text-brand';

  return (
    <div
      className="fade-in flex flex-1 flex-col items-center justify-center py-10 text-center"
      data-testid="applicant-complete-screen"
      data-state={props.state}
      {...keepFocus}
    >
      <span className={`capture-pop flex size-16 items-center justify-center rounded-full ${badge}`}>
        <Icon size={copy.tone === 'approved' ? 30 : 28} aria-hidden />
      </span>
      <ScreenHeading className="heading-balance mt-5 text-[21px] font-semibold tracking-tight text-ink-950">
        {copy.title}
      </ScreenHeading>
      <p className="body-pretty mt-2 max-w-[34ch] text-[14px] leading-relaxed text-ink-600">
        {copy.body(props.brandName)}
        {!href && copy.tone !== 'closed' && (props.handedOff ? '' : ' You can close this page.')}
      </p>

      {props.handedOff && copy.tone !== 'closed' && (
        <p
          className="fade-in mt-4 flex items-center gap-2 rounded-xl bg-brand-soft px-3.5 py-3 text-[14px] font-medium text-brand-strong"
          data-testid="applicant-back-to-computer"
        >
          <Monitor size={16} aria-hidden /> Go back to your computer to carry on
        </p>
      )}

      {copy.tone !== 'closed' && (
        <dl className="mt-7 w-full space-y-2.5 rounded-2xl bg-surface-2 p-4 text-left text-[13.5px]">
          <div className="flex justify-between gap-3">
            <dt className="text-ink-600">Reference</dt>
            <dd className="font-mono text-ink-900" data-testid="applicant-reference">
              {props.referenceCode}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-ink-600">Your photos and files</dt>
            <dd className="text-right text-ink-900">
              Deleted after {plural(props.retentionDays, 'day', 'days')}
            </dd>
          </div>
        </dl>
      )}

      {href && (
        <div className="mt-6 flex w-full flex-col items-center gap-2.5">
          <a
            ref={returnRef}
            href={href}
            className="btn-press flex min-h-12 w-full items-center justify-center gap-1.5 rounded-xl bg-ink-950 px-4 text-[15px] font-medium text-white hover:bg-ink-800"
            data-testid="applicant-return"
          >
            {copy.tone === 'closed' ? 'Back to' : 'Continue to'} {props.brandName}
            <ArrowRight size={16} aria-hidden />
          </a>
          {secondsLeft !== null && (
            <div
              className="flex flex-wrap items-center justify-center gap-x-1 text-[13.5px] text-ink-600"
              data-testid="applicant-return-countdown"
            >
              <span className="tabular">Taking you back in {plural(secondsLeft, 'second', 'seconds')}</span>
              <button
                type="button"
                className="btn-press min-h-11 rounded-xl px-3 font-medium text-ink-800 underline underline-offset-2 hover:bg-ink-50 hover:text-ink-950"
                onClick={() => {
                  setSecondsLeft(null);
                  announce('');
                }}
                data-testid="applicant-return-stay"
              >
                Stay here
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
