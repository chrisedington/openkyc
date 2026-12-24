import type { CaseState, WorkflowStep } from '@openkyc/core/browser';
import { Check, Copy, Monitor } from 'lucide-react';
import { useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react';
import { apiFetch } from '../../lib/api.ts';
import { useCopy } from '../../lib/use-copy.ts';
import { QrCode } from './QrCode.tsx';
import { STEP_COPY, stepDone, type ApplicantProgress } from './steps.ts';
import { ScreenHeading } from './ApplicantShell.tsx';
import { useAnnounce, useAnnounceChange } from './announcer.tsx';

const COMPUTER_QUERY = '(hover: hover) and (pointer: fine) and (min-width: 640px)';
const POLL_MS = 4_000;

const subscribe = (onChange: () => void) => {
  const query = window.matchMedia(COMPUTER_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};

/** A computer with a mouse and room: the device to offer a phone to. Never a phone or tablet. */
export function useIsComputer(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(COMPUTER_QUERY).matches,
    () => false,
  );
}

/** Steps with something to send, which a checklist can tick off as they arrive. */
const tracked = (step: WorkflowStep) => step.kind !== 'company_details' && step.kind !== 'registry_ownership';
const labelOf = (step: WorkflowStep) => STEP_COPY[step.kind]?.short ?? step.label;

type Status =
  | { state: 'awaiting_applicant'; progress: ApplicantProgress }
  | { state: Exclude<CaseState, 'awaiting_applicant'> };

/**
 * Hands the flow to the person's phone: the same link as a QR code, marked so the phone sends them
 * back here when it is done. This page follows the phone and finishes when it does, so the business
 * the person came from gets them back on the device they started on.
 */
export function PhoneHandoff(props: {
  token: string;
  steps: WorkflowStep[];
  progress: ApplicantProgress;
  onFinished: (state: CaseState) => void;
  onContinueHere: () => void;
}) {
  const [progress, setProgress] = useState(props.progress);
  const { copied: copyResult, copy } = useCopy();
  // Once copying has been refused, the link stays on show to be selected by hand.
  const [showLink, setShowLink] = useState(false);
  const announce = useAnnounce();
  const finished = useEffectEvent((state: CaseState) => props.onFinished(state));
  const link = `${window.location.origin}${window.location.pathname}?handoff=1`;
  const { token } = props;

  useEffect(() => {
    let active = true;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      apiFetch<Status>(`/api/applicant/${token}/status`).then(
        (status) => {
          if (!active) return;
          if (status.state === 'awaiting_applicant') setProgress(status.progress);
          else finished(status.state);
        },
        // Too many requests or a dropped connection: still waiting, ask again next time.
        () => undefined,
      );
    }, POLL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [token]);

  const copied = copyResult?.ok === true;
  const copyRefused = copyResult?.ok === false;
  if (copyRefused && !showLink) setShowLink(true);
  useEffect(() => {
    if (!copyResult) return;
    announce(copyResult.ok ? 'Link copied.' : 'The link could not be copied. It is shown below to select.');
  }, [copyResult, announce]);

  const checklist = props.steps.filter(tracked);
  const sent = checklist.filter((step) => stepDone(step.kind, progress));
  const started = sent.length > 0;
  // The checklist ticks itself off as the phone sends things; say so as it does.
  useAnnounceChange(started ? `Done on your phone: ${sent.map(labelOf).join(', ')}` : null);

  return (
    <div className="fade-in flex flex-1 flex-col" data-testid="phone-handoff" data-handoff-link={link}>
      <ScreenHeading className="heading-balance text-[22px] font-semibold tracking-tight text-ink-950">
        Continue on your phone
      </ScreenHeading>
      <p className="body-pretty mt-1 text-[13.5px] leading-relaxed text-ink-500">
        A phone camera is best for photographing your ID and taking a selfie. Scan the code with yours; this
        page keeps up as you go.
      </p>

      <div className="mt-5 flex flex-col items-center rounded-2xl border border-border p-5">
        <QrCode value={link} label="Code that opens this verification on your phone" />
        <p className="mt-3 text-[12.5px] text-ink-500">Open your phone’s camera and point it at the code</p>
      </div>

      <div className="mt-5">
        <p
          className="flex items-center gap-2 text-[12.5px] font-medium text-ink-600"
          data-testid="handoff-status"
        >
          <span className="relative flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand opacity-50 motion-reduce:hidden" />
            <span className="relative inline-flex size-2 rounded-full bg-brand" />
          </span>
          {started ? 'Keep going on your phone' : 'Waiting for your phone'}
        </p>
        <ul className="mt-3 space-y-2">
          {checklist.map((step) => {
            const done = stepDone(step.kind, progress);
            return (
              <li
                key={step.id}
                className="flex items-center gap-2.5 text-[13px]"
                data-testid={`handoff-step-${step.kind}`}
                data-done={done}
              >
                <span
                  className={`flex size-5 shrink-0 items-center justify-center rounded-full transition-colors ${
                    done ? 'capture-pop bg-approved text-white' : 'border border-border bg-white'
                  }`}
                >
                  {done && <Check size={12} strokeWidth={2.5} />}
                </span>
                <span className={done ? 'text-ink-900' : 'text-ink-500'}>{labelOf(step)}</span>
                {done && <span className="sr-only">done</span>}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="mt-auto flex flex-col gap-2 pt-7">
        <button
          type="button"
          onClick={() => void copy('handoff-link', link)}
          data-testid="handoff-copy-link"
          className="btn-press flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border text-[13.5px] font-medium text-ink-800 transition-colors hover:bg-ink-50"
        >
          {copied ? (
            <Check size={15} className="text-approved" aria-hidden />
          ) : (
            <Copy size={15} aria-hidden />
          )}
          {copied
            ? 'Link copied'
            : copyRefused
              ? 'Couldn’t copy the link'
              : 'Copy the link to send to your phone'}
        </button>
        {showLink && (
          <div className="fade-in">
            <label htmlFor="handoff-link" className="block text-[12.5px] leading-relaxed text-ink-600">
              Your browser would not copy it. Select the link and copy it yourself:
            </label>
            <input
              id="handoff-link"
              readOnly
              value={link}
              onFocus={(e) => e.target.select()}
              data-testid="handoff-link"
              className="mt-1.5 min-h-11 w-full rounded-xl border border-border-strong bg-surface-2 px-3 font-mono text-[13px] text-ink-900"
            />
          </div>
        )}
        <button
          type="button"
          onClick={props.onContinueHere}
          data-testid="handoff-continue-here"
          className="btn-press flex min-h-11 items-center justify-center gap-2 rounded-xl text-[13.5px] font-medium text-ink-600 transition-colors hover:bg-ink-50 hover:text-ink-900"
        >
          <Monitor size={14} aria-hidden /> Continue on this computer
        </button>
      </div>
    </div>
  );
}
