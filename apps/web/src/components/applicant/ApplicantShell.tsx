import { DEFAULT_BRAND_COLOR, textColorOn } from '@openkyc/core/browser';
import { Lock, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';

export interface Brand {
  name: string;
  brandColor: string;
  logo: string | null;
}

/** The business's logo or initial, its name, and progress in its colour: the top of every applicant screen. */
export function ApplicantHeader(props: { brand: Brand; progress?: { step: number; total: number } }) {
  const color = props.brand.brandColor || DEFAULT_BRAND_COLOR;
  return (
    <header className="px-5 pt-5 pb-4 sm:px-7 sm:pt-7">
      <div className="flex items-center gap-2.5">
        {props.brand.logo ? (
          <img
            src={props.brand.logo}
            alt=""
            className="size-8 rounded-lg object-contain"
            data-testid="applicant-brand-logo"
          />
        ) : (
          <span
            className="flex size-8 items-center justify-center rounded-lg text-[13px] font-semibold"
            style={{ backgroundColor: color, color: textColorOn(color) }}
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
  );
}

/** The frame every applicant screen sits in: the business's name and colour, progress, and a footer. */
export function ApplicantShell(props: {
  brand: Brand;
  progress?: { step: number; total: number };
  children: ReactNode;
}) {
  return (
    <div
      className="flex min-h-dvh flex-col items-center bg-ink-50 sm:justify-center sm:px-4 sm:py-10"
      data-testid="applicant-flow-page"
    >
      <div className="flex w-full max-w-[440px] flex-1 flex-col bg-white sm:flex-none sm:rounded-3xl sm:shadow-[var(--elev-md)]">
        <ApplicantHeader brand={props.brand} progress={props.progress} />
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
