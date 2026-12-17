import { ArrowRight, PlugZap } from 'lucide-react';
import { Link } from 'react-router';
import type { CheckKind } from '@openkyc/core';
import type { CheckRow } from './types.ts';

interface SetUpLink {
  to: string;
  label: string;
  /** Distinguishes the links of one check. */
  id: string;
}

interface NotSetUpCopy {
  text: string;
  links: readonly SetUpLink[];
}

/** What a check that found no source says, and where an admin sets one up. */
const NOT_SET_UP = {
  // Either way can be the fix: a list to import, or OpenSanctions, which may have been on without its key.
  sanctions_pep: {
    text: 'Screening did not run: no screening source was ready when this case was checked.',
    links: [
      { id: 'lists', to: '/lists', label: 'Import a list' },
      { id: 'opensanctions', to: '/providers#provider-opensanctions', label: 'Set up OpenSanctions' },
    ],
  },
  company_registry: {
    text: "The register check did not run: no company register covering this company's country was on when this case was checked.",
    links: [{ id: 'registers', to: '/providers#provider-gleif', label: 'Turn on a register' }],
  },
  adverse_media: {
    text: 'The news search did not run: no news source was on when this case was checked.',
    links: [{ id: 'news', to: '/providers#provider-gdelt-media', label: 'Turn on a news source' }],
  },
  identity_records: {
    text: 'The record check did not run: no record provider was set up when this case was checked.',
    links: [{ id: 'records', to: '/providers#provider-didit', label: 'Set up record checks' }],
  },
} satisfies Partial<Record<CheckKind, NotSetUpCopy>>;
const NOT_SET_UP_BY_KIND: ReadonlyMap<string, NotSetUpCopy> = new Map(Object.entries(NOT_SET_UP));

/**
 * Names the checks on this case that did not run because nothing was set up for them, from the
 * case's own reason codes: what was set up when it was checked, not what is set up now.
 */
export function NotSetUpBanner({ checks, canManage }: { checks: readonly CheckRow[]; canManage: boolean }) {
  const notRun = checks.flatMap((check) => {
    const copy = NOT_SET_UP_BY_KIND.get(check.kind);
    return copy && check.reasonCodes.includes('PROVIDER_NOT_CONFIGURED')
      ? [{ kind: check.kind, ...copy }]
      : [];
  });
  if (notRun.length === 0) return null;
  return (
    <section
      className="fade-in flex gap-3 rounded-xl bg-review-soft/70 px-4 py-3.5"
      aria-label="Checks that did not run"
      data-testid="case-not-set-up"
    >
      <PlugZap size={17} className="mt-0.5 shrink-0 text-review" aria-hidden />
      <div className="min-w-0 space-y-2 text-[13px] leading-relaxed text-ink-800">
        <ul className="space-y-1.5">
          {notRun.map((item) => (
            <li key={item.kind} data-testid={`case-not-set-up-${item.kind}`}>
              <span className="font-medium text-ink-950">{item.text}</span>{' '}
              {canManage && (
                <span className="inline-flex flex-wrap gap-x-3">
                  {item.links.map((link) => (
                    <Link
                      key={link.id}
                      to={link.to}
                      data-testid={`case-not-set-up-link-${item.kind}-${link.id}`}
                      className="inline-flex items-center gap-0.5 font-medium whitespace-nowrap text-ink-950 underline decoration-ink-950/30 underline-offset-2 hover:decoration-ink-950"
                    >
                      {link.label}
                      <ArrowRight size={12} aria-hidden />
                    </Link>
                  ))}
                </span>
              )}
            </li>
          ))}
        </ul>
        <p className="text-[12.5px] text-ink-600">
          {notRun.length === 1 ? 'This check was' : 'These checks were'} left to a person on this case. A
          source set up now is used for cases checked from then on.
          {!canManage && ' An admin of this workspace sets up sources.'}
        </p>
      </div>
    </section>
  );
}
