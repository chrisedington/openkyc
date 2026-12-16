import { ShieldAlert } from 'lucide-react';
import { readinessOf, type CheckReadiness } from '@openkyc/core/browser';
import { ReadinessRow } from './ReadinessRows.tsx';

/**
 * Shown on the cases page while screening has no source. It warns and never blocks: cases are
 * created as usual, and it goes once screening can run. It lists every check, so the person
 * setting up sees what else each case will send to a person.
 */
export function SetupCard({ checks, canManage }: { checks: readonly CheckReadiness[]; canManage: boolean }) {
  const screening = readinessOf(checks, 'screening');
  if (!screening || screening.state === 'automatic') return null;
  return (
    <section
      className="surface-card fade-in mt-5 overflow-hidden"
      aria-labelledby="setup-card-title"
      data-testid="setup-card"
    >
      <div className="flex gap-3 border-b border-border bg-review-soft/50 px-4 py-4 sm:px-5">
        <ShieldAlert size={18} className="mt-0.5 shrink-0 text-review" aria-hidden />
        <div className="min-w-0">
          <h2 id="setup-card-title" className="text-[14.5px] font-semibold text-ink-950">
            Screening has no source yet
          </h2>
          <p className="mt-0.5 max-w-2xl text-[13px] leading-relaxed text-ink-700">
            You can create cases as usual. Until screening has a source, every case goes to a person to screen
            its names by hand.{' '}
            {canManage
              ? 'Here is what each check uses, and what changes it.'
              : 'Here is what each check uses. An admin of this workspace sets up sources.'}
          </p>
        </div>
      </div>
      <ul className="divide-y divide-border" aria-label="What each check uses">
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
