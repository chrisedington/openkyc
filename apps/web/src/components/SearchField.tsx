import { Search, X } from 'lucide-react';
import { useRef, type Ref } from 'react';

/**
 * A search box: Escape clears it and leaves, a button clears it, and, where the page binds `/` to
 * it, a hint says so.
 */
export function SearchField(props: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
  /** Test ids: `<testIdPrefix>-search-input` and `<testIdPrefix>-clear-search`. */
  testIdPrefix: string;
  inputRef?: Ref<HTMLInputElement>;
  shortcutHint?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  return (
    <div ref={box} className="relative max-w-sm min-w-[220px] flex-1">
      <Search
        size={14}
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-500"
      />
      <input
        ref={props.inputRef}
        type="search"
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            props.onChange('');
            e.currentTarget.blur();
          }
        }}
        placeholder={props.placeholder}
        aria-label={props.label}
        data-testid={`${props.testIdPrefix}-search-input`}
        className="w-full rounded-xl border border-border bg-white py-2 pr-8 pl-9 text-[13px] text-ink-950 transition-colors placeholder:text-ink-500 hover:border-ink-300 [&::-webkit-search-cancel-button]:hidden"
      />
      {props.value ? (
        <button
          type="button"
          onClick={() => {
            props.onChange('');
            // The button goes with the text it cleared; the box takes the focus it held.
            box.current?.querySelector('input')?.focus();
          }}
          aria-label="Clear search"
          title="Clear search"
          data-testid={`${props.testIdPrefix}-clear-search`}
          className="btn-press absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1 text-ink-500 transition-colors hover:bg-ink-100 hover:text-ink-700"
        >
          <X size={13} aria-hidden />
        </button>
      ) : (
        props.shortcutHint && (
          <kbd
            aria-hidden
            className="pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 rounded border border-border px-1.5 font-mono text-[10.5px] text-ink-500 sm:block"
          >
            /
          </kbd>
        )
      )}
    </div>
  );
}
