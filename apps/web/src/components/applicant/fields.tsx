import { COUNTRY_CODES } from '@openkyc/core/browser';
import { AlertCircle } from 'lucide-react';
import { useMemo, type KeyboardEvent, type ReactNode } from 'react';

/**
 * A text control in the applicant flow: 16px text, which iOS does not zoom the page for, and 44px
 * tall, which a finger can hit. One that cannot be changed reads as text on a quiet background.
 */
export const CONTROL =
  'mt-1.5 block min-h-11 w-full rounded-xl border border-border-strong bg-white px-3 py-2.5 text-[16px] leading-snug text-ink-950 transition-colors placeholder:text-ink-500 hover:border-ink-400 aria-invalid:border-declined aria-invalid:bg-declined-soft/40 [&[readonly]]:border-border [&[readonly]]:bg-surface-2 [&[readonly]]:text-ink-700 disabled:border-border disabled:bg-surface-2 disabled:text-ink-700';

/** A choice the person taps: at least 44px either way, with a pressed look when it is the one chosen. */
export const CHOICE =
  'btn-press min-h-11 rounded-xl border px-3.5 py-2 text-[14px] transition-colors aria-pressed:border-brand aria-pressed:bg-brand-soft aria-pressed:font-medium aria-pressed:text-brand-strong';
export const CHOICE_OFF = 'border-border-strong bg-white text-ink-800 hover:border-ink-400 hover:bg-ink-50';

const LABEL = 'block text-[13.5px] font-medium text-ink-800';

export const hintId = (id: string) => `${id}-hint`;
export const errorId = (id: string) => `${id}-error`;

/** What a control names as its description: its hint, and its problem while it has one. */
export const describedBy = (id: string, has: { hint?: unknown; error?: unknown }): string | undefined =>
  [has.hint ? hintId(id) : '', has.error ? errorId(id) : ''].filter(Boolean).join(' ') || undefined;

/** A problem with one answer, said under it: an icon and words, never colour alone. */
export function FieldError(props: { id: string; testId?: string; children: ReactNode }) {
  return (
    <p
      id={errorId(props.id)}
      className="fade-in mt-1.5 flex items-start gap-1.5 text-[13px] leading-snug text-declined"
      data-testid={props.testId ?? `${props.id}-error`}
    >
      <AlertCircle size={14} className="mt-px shrink-0" aria-hidden />
      {props.children}
    </p>
  );
}

/**
 * A label, its control, and what goes with them: a hint under the label and the problem under the
 * control. The control itself is the child, which names `describedBy(id, …)` so both are read out.
 */
export function Field(props: {
  id: string;
  label: ReactNode;
  optional?: boolean;
  /** The label names a group of buttons, not one control. */
  group?: boolean;
  hint?: ReactNode;
  error?: string;
  /** For a control whose id is made up at run time; otherwise the error is `<id>-error`. */
  errorTestId?: string;
  children: ReactNode;
}) {
  const label = (
    <>
      {props.label}
      {props.optional && <span className="font-normal text-ink-500"> (optional)</span>}
    </>
  );
  return (
    <div className="min-w-0">
      {props.group ? (
        <p id={props.id} className={LABEL}>
          {label}
        </p>
      ) : (
        <label htmlFor={props.id} className={LABEL}>
          {label}
        </label>
      )}
      {props.hint && (
        <p id={hintId(props.id)} className="body-pretty mt-0.5 text-[12.5px] leading-relaxed text-ink-500">
          {props.hint}
        </p>
      )}
      {props.children}
      {props.error && (
        <FieldError id={props.id} testId={props.errorTestId}>
          {props.error}
        </FieldError>
      )}
    </div>
  );
}

/** Every country by its English name, for a list a person picks theirs from. */
export function useCountries(): Array<{ code: string; name: string }> {
  return useMemo(() => {
    const names = new Intl.DisplayNames(['en-GB'], { type: 'region' });
    return COUNTRY_CODES.map((code) => ({ code, name: names.of(code) ?? code })).toSorted((a, b) =>
      a.name.localeCompare(b.name),
    );
  }, []);
}

export function CountryOptions(props: { placeholder: string }) {
  const countries = useCountries();
  return (
    <>
      <option value="" disabled>
        {props.placeholder}
      </option>
      {countries.map((c) => (
        <option key={c.code} value={c.code}>
          {c.name}
        </option>
      ))}
    </>
  );
}

const TEXT_CONTROLS =
  'input:not([type=checkbox]):not([type=file]):not([type=hidden]):not(:disabled):not([readonly]), select:not(:disabled)';

/**
 * The phone keyboard's "next" key, and Enter on a computer, go to the next answer; from the last
 * one the form is sent as usual. Without this the first Enter would send a half-filled form.
 */
export function nextFieldOnEnter(event: KeyboardEvent<HTMLFormElement>): void {
  if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return;
  if (event.target.type === 'checkbox' || event.target.type === 'file') return;
  const controls = [...event.currentTarget.querySelectorAll<HTMLElement>(TEXT_CONTROLS)];
  const next = controls[controls.indexOf(event.target) + 1];
  if (!next) return;
  event.preventDefault();
  next.focus();
}

/** Moves focus to the first answer marked as wrong inside `container`, so the person lands on it. */
export function focusFirstProblem(container: HTMLElement | null): void {
  container
    ?.querySelector<HTMLElement>(
      '[aria-invalid="true"], [data-invalid="true"] button, [data-invalid="true"] input',
    )
    ?.focus();
}
