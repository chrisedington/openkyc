import { useState } from 'react';
import { ChevronDown, ShieldAlert } from 'lucide-react';
import { readinessOf, type CheckReadiness } from '@openkyc/core/browser';
import { ReadinessRow } from './ReadinessRows.tsx';

/**
 * Shown on the cases page while screening has no source. It warns and never blocks: cases are
 * created as usual, and it goes once screening can run. It lists every check, so the person
 * setting up sees what else each case will send to a person. A workspace that already has cases
 * sees it folded to its heading, so the list stays in view.
 */
export function SetupCard({
  checks,
  canManage,
  startFolded,
}: {
  checks: readonly CheckReadiness[];
  canManage: boolean;
  startFolded: boolean;
}) {
  const [open, setOpen] = useState(!startFolded);
  const screening = readinessOf(checks, 'screening');
  if (!screening || screening.state === 'automatic') return null;
  return (
    <section
      className="surface-card fade-in mt-5 overflow-hidden"
      aria-labelledby="setup-card-title"
      data-testid="setup-card"
    >
      <div
        className={`flex flex-wrap gap-x-3 gap-y-2 bg-review-soft/50 px-4 py-4 sm:flex-nowrap sm:px-5 ${open ? 'border-b border-border' : ''}`}
      >
        <ShieldAlert size={18} className="mt-0.5 shrink-0 text-review" aria-hidden />
        <div className="min-w-0 flex-1 basis-[calc(100%-30px)] sm:basis-auto">
          <h2 id="setup-card-title" className="text-[14.5px] font-semibold text-ink-950">
            Screening has no source yet
          </h2>
          <p className="mt-0.5 max-w-2xl text-[13px] leading-relaxed text-ink-700">
            You can create cases as usual. Until screening has a source, every case goes to a person to screen
            its names by hand.{' '}
            {canManage
              ? 'Here is what each check uses, and what changes it.'
              : 'An admin of this workspace sets up sources.'}
          </p>
        </div>
        <button
          type="button"
          data-testid="setup-card-toggle"
          aria-expanded={open}
          aria-controls="setup-card-checks"
          onClick={() => setOpen((was) => !was)}
          className="btn-press ml-[30px] inline-flex shrink-0 items-center gap-1 self-start rounded-lg border border-border bg-white px-2.5 py-1.5 text-[12.5px] font-medium text-ink-700 hover:bg-ink-50 hover:text-ink-950 sm:ml-0"
        >
          {open ? 'Hide the checks' : 'Show the checks'}
          <ChevronDown size={14} aria-hidden className={`transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>
      <ul
        id="setup-card-checks"
        hidden={!open}
        className="divide-y divide-border"
        aria-label="What each check uses"
      >
        {checks.map((check) => (
          <ReadinessRow
            key={check.id}
            check={check}
            canManage={canManage}
            primary={check.id === 'screening'}
          />
        ))}
      </ul>
    </section>
  );
}
