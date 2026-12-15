import { Search, X } from 'lucide-react';
import type { Ref } from 'react';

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
  return (
    <div className="relative max-w-sm min-w-[220px] flex-1">
      <Search
        size={14}
        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-400"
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
        className="w-full rounded-xl border border-border bg-white py-2 pr-8 pl-9 text-[13px] text-ink-950 placeholder:text-ink-400 [&::-webkit-search-cancel-button]:hidden"
      />
      {props.value ? (
        <button
          type="button"
          onClick={() => props.onChange('')}
          aria-label="Clear search"
          data-testid={`${props.testIdPrefix}-clear-search`}
          className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
        >
          <X size={13} />
        </button>
      ) : (
        props.shortcutHint && (
          <kbd className="pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 rounded border border-border px-1.5 font-mono text-[10.5px] text-ink-400 sm:block">
            /
          </kbd>
        )
      )}
    </div>
  );
}
