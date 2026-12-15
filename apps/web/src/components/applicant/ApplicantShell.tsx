import { CheckCircle2, Clock3, Lock, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';

export interface Brand {
  name: string;
  brandColor: string;
  logo: string | null;
}

/** The frame every applicant screen sits in: the business's name and colour, progress, and a footer. */
export function ApplicantShell(props: {
  brand: Brand;
  progress?: { step: number; total: number };
  children: ReactNode;
}) {
  const color = props.brand.brandColor || '#0E7A6D';
  return (
    <div
      className="flex min-h-dvh flex-col items-center bg-ink-50 sm:justify-center sm:px-4 sm:py-10"
      data-testid="applicant-flow-page"
    >
      <div className="flex w-full max-w-[440px] flex-1 flex-col bg-white sm:flex-none sm:rounded-3xl sm:shadow-[var(--elev-md)]">
        <header className="px-5 pt-5 pb-4 sm:px-7 sm:pt-7">
          <div className="flex items-center gap-2.5">
            {props.brand.logo ? (
              <img src={props.brand.logo} alt="" className="size-8 rounded-lg object-contain" />
            ) : (
              <span
                className="flex size-8 items-center justify-center rounded-lg text-[13px] font-semibold text-white"
                style={{ backgroundColor: color }}
              >
                {props.brand.name[0]?.toUpperCase()}
              </span>
            )}
            <span className="text-[14px] font-semibold text-ink-950">{props.brand.name}</span>
            {props.progress && (
              <span className="tabular ml-auto text-[12px] text-ink-400">
                {props.progress.step} of {props.progress.total}
              </span>
            )}
          </div>
          {props.progress && (
            <div className="mt-4 flex gap-1" aria-hidden>
              {Array.from({ length: props.progress.total }, (_, i) => (
                <span
                  key={i}
                  className="h-1 flex-1 rounded-full bg-ink-100 transition-colors duration-500"
                  style={i < (props.progress?.step ?? 0) ? { backgroundColor: color } : undefined}
                />
              ))}
            </div>
          )}
        </header>
        <main className="flex flex-1 flex-col px-5 pb-5 sm:px-7 sm:pb-7">{props.children}</main>
        <footer className="flex items-center justify-center gap-1.5 border-t border-border px-5 py-3.5 text-[11.5px] text-ink-400">
          <Lock size={11} /> Encrypted · Verified with
          <span className="inline-flex items-center gap-1 font-medium text-ink-600">
            <ShieldCheck size={12} className="text-brand" /> OpenKYC
          </span>
        </footer>
      </div>
    </div>
  );
}

export function CompleteScreen(props: {
  state: string;
  brandName: string;
  referenceCode: string;
  retentionDays: number;
}) {
  const approved = props.state === 'approved';
  return (
    <div
      className="fade-in flex flex-1 flex-col items-center justify-center py-10 text-center"
      data-testid="applicant-complete-screen"
    >
      <span
        className={`capture-pop flex size-16 items-center justify-center rounded-full ${approved ? 'bg-approved text-white' : 'bg-brand-soft text-brand'}`}
      >
        {approved ? <CheckCircle2 size={30} /> : <Clock3 size={28} />}
      </span>
      <h1 className="heading-balance mt-5 text-[21px] font-semibold tracking-tight text-ink-950">
        {approved ? 'You’re verified' : 'Thanks, that’s everything'}
      </h1>
      <p className="body-pretty mt-2 max-w-[34ch] text-[13.5px] leading-relaxed text-ink-500">
        {approved
          ? `${props.brandName} has confirmed your identity. You can close this page.`
          : `${props.brandName} will review your details and let you know the outcome. You can close this page.`}
      </p>
      <dl className="mt-7 w-full space-y-2 rounded-2xl bg-surface-2 p-4 text-left text-[12.5px]">
        <div className="flex justify-between gap-3">
          <dt className="text-ink-500">Reference</dt>
          <dd className="font-mono text-ink-900">{props.referenceCode}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-ink-500">Your photos</dt>
          <dd className="text-right text-ink-900">Deleted after {props.retentionDays} days</dd>
        </div>
      </dl>
    </div>
  );
}
