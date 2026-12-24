import { CornerDownRight } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';

/** A titled group of a policy's rules: one row each, the rule on the left and its control on the right. */
export function PolicySection(props: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 px-0.5">
        <h2 className="text-[13.5px] font-semibold text-ink-950">{props.title}</h2>
        {props.note && <p className="text-[12.5px] text-ink-600">{props.note}</p>}
      </div>
      <div className="divide-y divide-border rounded-xl border border-border bg-white">{props.children}</div>
    </section>
  );
}

const ROW = 'px-4 py-3.5 transition-colors first:rounded-t-[11px] last:rounded-b-[11px]';

function Label(props: { title: string; help: string; dimmed?: boolean; children?: ReactNode }) {
  return (
    <span className="min-w-0">
      <span className={`block font-medium ${props.dimmed ? 'text-ink-600' : 'text-ink-950'}`}>
        {props.title}
      </span>
      <span className="mt-0.5 block max-w-[70ch] text-[12.5px] leading-relaxed text-ink-600">
        {props.help}
      </span>
      {props.children}
    </span>
  );
}

/** Why a rule cannot be changed just now: the rule it depends on is off. */
function DependsOn({ id, children }: { id: string; children: ReactNode }) {
  return (
    <span id={id} className="mt-1.5 flex items-start gap-1.5 text-[12px] text-ink-600">
      <CornerDownRight size={12} className="mt-[3px] shrink-0" aria-hidden />
      {children}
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
  /** Which rule to turn on first, shown while `disabled`. */
  dependsOn?: string;
  onChange: (checked: boolean) => void;
  testId: string;
  /** Shown under the help, such as what the rule depends on. */
  children?: ReactNode;
}) {
  const reasonId = useId();
  const reason = props.disabled ? props.dependsOn : undefined;
  return (
    <label
      className={`${ROW} flex cursor-pointer items-start justify-between gap-4 hover:bg-ink-50/70 has-[:disabled]:cursor-default has-[:disabled]:hover:bg-transparent`}
    >
      <Label title={props.title} help={props.help} dimmed={props.disabled}>
        {props.children}
        {reason && <DependsOn id={reasonId}>{reason}</DependsOn>}
      </Label>
      <span className="relative mt-0.5 inline-flex h-6 w-10 shrink-0">
        <input
          type="checkbox"
          role="switch"
          className="peer absolute inset-0 z-10 size-full cursor-pointer opacity-0 disabled:cursor-default"
          checked={props.checked}
          disabled={props.disabled}
          aria-describedby={reason ? reasonId : undefined}
          onChange={(e) => props.onChange(e.target.checked)}
          data-testid={props.testId}
        />
        <span
          aria-hidden
          className="pointer-events-none flex h-6 w-10 items-center rounded-full bg-ink-200 transition-colors duration-200 ease-[var(--ease-out)] peer-checked:bg-brand peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring peer-disabled:opacity-50 after:size-5 after:translate-x-0.5 after:rounded-full after:bg-white after:shadow-[0_1px_3px_rgb(11_21_23/0.2)] after:transition-transform after:duration-200 after:ease-[var(--ease-out)] peer-checked:after:translate-x-[18px]"
        />
      </span>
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
    <div className={`${ROW} ${props.error ? 'bg-declined-soft/40' : ''}`}>
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <label htmlFor={id} className="min-w-0">
          <Label title={props.title} help={props.help} />
        </label>
        <div className="shrink-0 sm:text-right">
          {/* The number and its unit read as one field: "336 hours". */}
          <span
            className={`inline-flex items-center rounded-lg border bg-white transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring has-[:disabled]:bg-ink-50 ${
              props.error
                ? 'border-declined'
                : 'border-border hover:border-ink-300 has-[:focus]:border-ink-400'
            }`}
          >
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
              aria-describedby={props.error ? `${id}-error` : props.hint ? `${id}-hint` : undefined}
              data-testid={props.testId}
              className="tabular w-[4.75rem] [appearance:textfield] rounded-l-lg bg-transparent py-1.5 pr-1 pl-2.5 text-right font-mono text-[13px] text-ink-950 outline-none! [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            <label htmlFor={id} className="w-16 py-1.5 pr-2.5 pl-0.5 text-left text-[12.5px] text-ink-600">
              {props.unit}
            </label>
          </span>
          {props.error ? (
            <p
              id={`${id}-error`}
              className="mt-1.5 text-[12px] text-declined"
              data-testid={`${props.testId}-error`}
            >
              {props.error}
            </p>
          ) : (
            props.hint && (
              <p id={`${id}-hint`} className="mt-1 pr-0.5 text-[12px] text-ink-600">
                {props.hint}
              </p>
            )
          )}
        </div>
      </div>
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
  /** Which rule to turn on first, shown while `disabled`. */
  dependsOn?: string;
  onChange: (value: T) => void;
  testId: string;
}) {
  const reasonId = useId();
  const reason = props.disabled ? props.dependsOn : undefined;
  return (
    <div className={`${ROW} flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4`}>
      <Label title={props.title} help={props.help} dimmed={props.disabled}>
        {reason && <DependsOn id={reasonId}>{reason}</DependsOn>}
      </Label>
      <span
        role="group"
        aria-label={props.title}
        aria-describedby={reason ? reasonId : undefined}
        className={`flex shrink-0 self-start rounded-lg bg-ink-100/80 p-0.5 ${props.disabled ? 'opacity-50' : ''}`}
      >
        {props.options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={props.value === option.value}
            disabled={props.disabled}
            onClick={() => props.onChange(option.value)}
            data-testid={`${props.testId}-${option.value}`}
            className={`btn-press rounded-md px-3 py-1 text-[12.5px] font-medium transition-colors ${
              props.value === option.value
                ? 'bg-white text-ink-950 shadow-sm'
                : 'text-ink-600 enabled:hover:text-ink-950'
            }`}
          >
            {option.label}
          </button>
        ))}
      </span>
    </div>
  );
}
