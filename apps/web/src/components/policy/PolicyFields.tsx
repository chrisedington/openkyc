import { useId, useState, type ReactNode } from 'react';

/** A titled group of a policy's rules, laid out two to a row. */
export function PolicySection(props: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-mono text-[10.5px] text-ink-500 uppercase">{props.title}</h2>
        {props.note && <p className="text-[12px] text-ink-500">{props.note}</p>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">{props.children}</div>
    </section>
  );
}

const CARD =
  'rounded-xl border border-border p-3.5 transition-colors has-[:disabled]:cursor-default has-[:disabled]:hover:bg-transparent';

function Label(props: { title: string; help: string; children?: ReactNode }) {
  return (
    <span className="min-w-0">
      <span className="block font-medium text-ink-950">{props.title}</span>
      <span className="mt-0.5 block text-[12px] leading-relaxed text-ink-500">{props.help}</span>
      {props.children}
    </span>
  );
}

/** One switch: what it does in a line, and the rule a reviewer needs to know. */
export function PolicyToggle(props: {
  title: string;
  help: string;
  checked: boolean;
  /** Off because another rule is off, rather than because the viewer cannot edit. */
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  testId: string;
  /** Shown under the help, such as what the rule depends on. */
  children?: ReactNode;
}) {
  return (
    <label
      className={`${CARD} flex cursor-pointer items-start justify-between gap-4 hover:bg-ink-50/60 ${
        props.disabled ? 'opacity-50' : ''
      }`}
    >
      <Label title={props.title} help={props.help}>
        {props.children}
      </Label>
      <input
        type="checkbox"
        className="mt-1 size-4 shrink-0 accent-[var(--ink-950)]"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.checked)}
        data-testid={props.testId}
      />
    </label>
  );
}

/**
 * One number. The text is held as typed, so a field can be cleared and retyped; the policy gets NaN
 * while it is empty, and the schema's message says what to enter.
 */
export function PolicyNumber(props: {
  title: string;
  help: string;
  unit: string;
  limit: { readonly min: number; readonly max: number };
  value: number;
  error?: string;
  /** The value in plainer terms, such as "14 days" for 336 hours. */
  hint?: string;
  onChange: (value: number) => void;
  testId: string;
}) {
  const id = useId();
  const [text, setText] = useState(Number.isNaN(props.value) ? '' : String(props.value));
  return (
    <div className={`${CARD} ${props.error ? 'border-declined/50 bg-declined-soft/30' : ''}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <label htmlFor={id} className="min-w-0">
          <Label title={props.title} help={props.help} />
        </label>
        <span className="flex shrink-0 items-center gap-1.5 text-[12px] text-ink-500">
          <input
            id={id}
            type="number"
            inputMode="numeric"
            min={props.limit.min}
            max={props.limit.max}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              props.onChange(e.target.value.trim() === '' ? Number.NaN : Number(e.target.value));
            }}
            aria-invalid={Boolean(props.error)}
            aria-describedby={props.error ? `${id}-error` : undefined}
            data-testid={props.testId}
            className="w-24 rounded-lg border border-border bg-white px-2.5 py-1.5 text-right font-mono text-[13px] text-ink-950 focus:border-ink-400 focus:outline-none disabled:bg-transparent"
          />
          {props.unit}
        </span>
      </div>
      {props.error ? (
        <p
          id={`${id}-error`}
          className="mt-2 text-right text-[12px] text-declined"
          data-testid={`${props.testId}-error`}
        >
          {props.error}
        </p>
      ) : (
        props.hint && <p className="mt-1.5 text-[11.5px] text-ink-500 sm:text-right">{props.hint}</p>
      )}
    </div>
  );
}

/** A choice between a few named options, shown side by side. */
export function PolicyChoice<T extends string>(props: {
  title: string;
  help: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  disabled?: boolean;
  onChange: (value: T) => void;
  testId: string;
}) {
  return (
    <div
      className={`${CARD} flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4 ${
        props.disabled ? 'opacity-50' : ''
      }`}
    >
      <Label title={props.title} help={props.help} />
      <span
        role="group"
        aria-label={props.title}
        className="flex shrink-0 self-start rounded-lg bg-ink-50 p-0.5"
      >
        {props.options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={props.value === option.value}
            disabled={props.disabled}
            onClick={() => props.onChange(option.value)}
            data-testid={`${props.testId}-${option.value}`}
            className={`rounded-md px-2.5 py-1 text-[12.5px] font-medium transition-colors ${
              props.value === option.value
                ? 'bg-white text-ink-950 shadow-sm'
                : 'text-ink-500 enabled:hover:text-ink-800'
            }`}
          >
            {option.label}
          </button>
        ))}
      </span>
    </div>
  );
}
