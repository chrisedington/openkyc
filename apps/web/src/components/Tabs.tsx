import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';

export interface TabItem<T extends string> {
  id: T;
  label: ReactNode;
  testId: string;
}

/**
 * A row of tabs: one is selected, the arrow keys move between them, and Tab goes on to the panel.
 * The panel it controls carries `id={panelId}` and `role="tabpanel"`.
 */
export function Tabs<T extends string>({
  tabs,
  selected,
  onSelect,
  label,
  panelId,
  className = '',
  stretch = false,
  tone = 'solid',
}: {
  tabs: ReadonlyArray<TabItem<T>>;
  selected: T;
  onSelect: (id: T) => void;
  /** What the tabs choose between, for assistive technology. */
  label: string;
  panelId: string;
  className?: string;
  /** Tabs share the row's width equally, as on a narrow card. */
  stretch?: boolean;
  /** `solid` marks the choice in ink on a page; `soft` is a quieter track inside a card. */
  tone?: 'solid' | 'soft';
}) {
  const list = useRef<HTMLDivElement>(null);
  // On a phone the row scrolls sideways: the chosen tab is brought into view, however it was chosen.
  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected]);
  const onKeyDown = (event: KeyboardEvent) => {
    const at = tabs.findIndex((tab) => tab.id === selected);
    const to =
      event.key === 'ArrowRight'
        ? (at + 1) % tabs.length
        : event.key === 'ArrowLeft'
          ? (at - 1 + tabs.length) % tabs.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? tabs.length - 1
              : -1;
    const next = tabs[to];
    if (!next) return;
    event.preventDefault();
    onSelect(next.id);
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };

  return (
    <div
      ref={list}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={`flex max-w-full overflow-x-auto rounded-xl [scrollbar-width:none] ${
        tone === 'soft'
          ? 'gap-1 bg-ink-100/80 p-1 text-[13px]'
          : 'gap-0.5 border border-border bg-white p-0.5 text-[12.5px]'
      } ${className}`}
    >
      {tabs.map((tab) => {
        const active = tab.id === selected;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={panelId}
            tabIndex={active ? 0 : -1}
            onClick={() => onSelect(tab.id)}
            data-testid={tab.testId}
            className={`flex items-center justify-center gap-1.5 px-3 py-1.5 font-medium whitespace-nowrap transition-colors duration-150 ${
              stretch ? 'flex-1' : ''
            } ${
              tone === 'soft'
                ? `rounded-lg ${active ? 'bg-white text-ink-950 shadow-sm' : 'text-ink-600 hover:text-ink-950'}`
                : `rounded-[10px] ${
                    active
                      ? 'bg-ink-950 text-white shadow-sm'
                      : 'text-ink-600 hover:bg-ink-50 hover:text-ink-950'
                  }`
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
