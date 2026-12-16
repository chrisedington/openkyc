import type { CheckReadiness } from '@openkyc/core/browser';
import { ReadinessRow } from './ReadinessRows.tsx';

/**
 * One line per check: what it uses now, and whether it answers or sends cases to a person. An admin
 * also sees what the server needs, such as a database to download; the providers to change are below.
 */
export function ReadinessSummary({
  checks,
  canManage,
}: {
  checks: readonly CheckReadiness[];
  canManage: boolean;
}) {
  return (
    <section
      className="space-y-2"
      aria-labelledby="readiness-summary-title"
      data-testid="providers-readiness"
    >
      <div>
        <h2 id="readiness-summary-title" className="font-mono text-[10.5px] text-ink-500 uppercase">
          What each check uses
        </h2>
        <p className="mt-0.5 text-[12.5px] text-ink-500">
          Worked out from the settings below, as the checks will run on the next case.
        </p>
      </div>
      <ul className="surface-card divide-y divide-border overflow-hidden">
        {checks.map((check) => (
          <ReadinessRow key={check.id} check={check} canManage={canManage} compact />
        ))}
      </ul>
    </section>
  );
}
