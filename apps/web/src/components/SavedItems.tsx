import type { ReactNode } from 'react';
import { ChangedMark } from './Publishing.tsx';

/**
 * The published items an editor can open, such as the workspace's flows: the one on screen is
 * marked, and so is each with changes not published yet. Test ids are `select-<testId>-<slug>` and
 * `<changedTestId>-<slug>`.
 */
export function SavedItems<T extends { id: string; slug: string; name: string; version: number }>(props: {
  /** What the list holds, as its heading: "Flows". */
  label: string;
  items: readonly T[];
  selected: string | undefined;
  onSelect: (slug: string) => void;
  changed: (slug: string) => boolean;
  /** Held still, as while one of them is being published. */
  disabled?: boolean;
  testId: string;
  changedTestId: string;
  /** The line under an item's name. */
  detail: (item: T) => ReactNode;
}) {
  return (
    <nav aria-label={props.label} className="surface-card self-start p-2">
      <p className="px-2.5 pt-1.5 pb-1 text-[12px] font-medium text-ink-600">{props.label}</p>
      <ul className="space-y-0.5">
        {props.items.map((item) => {
          const selected = props.selected === item.slug;
          return (
            <li key={item.id}>
              <button
                type="button"
                data-testid={`select-${props.testId}-${item.slug}`}
                aria-pressed={selected}
                disabled={props.disabled}
                onClick={() => props.onSelect(item.slug)}
                className={`btn-press relative w-full rounded-[10px] py-2 pr-2.5 pl-3.5 text-left transition-colors disabled:cursor-default ${
                  selected ? 'bg-brand-soft' : 'enabled:hover:bg-ink-50'
                }`}
              >
                {selected && (
                  <span aria-hidden className="absolute inset-y-2 left-1 w-[3px] rounded-full bg-brand" />
                )}
                <span className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span
                      className={`truncate text-[13px] ${
                        selected ? 'font-semibold text-ink-950' : 'font-medium text-ink-800'
                      }`}
                    >
                      {item.name}
                    </span>
                    {props.changed(item.slug) && (
                      <ChangedMark testId={`${props.changedTestId}-${item.slug}`} />
                    )}
                  </span>
                  <span className="tabular shrink-0 font-mono text-[11px] text-ink-600">v{item.version}</span>
                </span>
                <span className="mt-0.5 block truncate text-[12px] text-ink-600">{props.detail(item)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
