import { createContext, useContext } from 'react';

/** How a finding on the case page points at the source it came from. */
export interface Cite {
  /** The number a source is cited by, or nothing when the case no longer holds it. */
  numberOf: (evidenceId: string) => number | undefined;
  /** Opens the source in the Sources section and scrolls to it. */
  open: (evidenceId: string) => void;
}

/** Provided once by the case page, so any finding on it can cite its sources. */
export const CiteContext = createContext<Cite | null>(null);

/**
 * The sources behind a finding, as the numbered marks the recommendation uses: one press opens the
 * source. A source the case no longer holds, as after an erasure, gets no mark.
 */
export function Citations({
  ids,
  testIdPrefix,
  label,
}: {
  ids: readonly (string | null | undefined)[];
  /** Test ids: `<testIdPrefix>-<number>`. */
  testIdPrefix: string;
  /** Words before the marks, where they do not follow a sentence: "Sources". */
  label?: string;
}) {
  const cite = useContext(CiteContext);
  if (!cite) return null;
  const cited = [...new Set(ids)].flatMap((id) => {
    const number = id ? cite.numberOf(id) : undefined;
    return id && number !== undefined ? [{ id, number }] : [];
  });
  if (cited.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-0.5">
      {label && <span className="mr-1 text-[11.5px] text-ink-500">{label}</span>}
      {cited.map(({ id, number }) => (
        <button
          key={id}
          type="button"
          onClick={() => cite.open(id)}
          aria-label={`Show source ${number}`}
          title={`Show source ${number}`}
          data-testid={`${testIdPrefix}-${number}`}
          // 24px each way, the least a pointer target may be; the negative margin keeps the line its height.
          className="btn-press -my-1 inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1 font-mono text-[10.5px] font-semibold text-brand tabular transition-colors hover:bg-brand-soft"
        >
          [{number}]
        </button>
      ))}
    </span>
  );
}
