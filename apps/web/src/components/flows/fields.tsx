import { AlertCircle } from 'lucide-react';
import { useState, type ReactNode } from 'react';

/** The look of a text field or a select in the flow and questionnaire editors. */
export const FIELD =
  'rounded-lg border bg-white px-2.5 py-1.5 text-[13px] text-ink-950 transition-colors placeholder:text-ink-500 enabled:hover:border-ink-300 focus:border-ink-400 disabled:border-transparent disabled:bg-transparent disabled:px-0';

/** `FIELD` with its border: red when what it holds stops the item being published. */
export const fieldClass = (invalid: boolean, more = '') =>
  `${FIELD} ${invalid ? 'border-declined' : 'border-border'} ${more}`;

/** Why a field stops the item being published, said under it. */
export function FieldProblem({
  id,
  children,
  testId,
}: {
  id?: string;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <p id={id} data-testid={testId} className="mt-1 flex items-start gap-1.5 text-[12px] text-declined">
      <AlertCircle size={12} className="mt-[3px] shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

/**
 * A number held as typed, so it can be cleared and retyped; the draft gets NaN while it is empty.
 * When the draft's number changes from outside, as on Discard, the text follows it.
 */
export function NumberField(props: {
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  label: string;
  invalid?: boolean;
  describedBy?: string;
  testId: string;
  className?: string;
}) {
  const [text, setText] = useState(Number.isFinite(props.value) ? String(props.value) : '');
  if (Number.isFinite(props.value) && Number(text) !== props.value) setText(String(props.value));
  return (
    <input
      type="number"
      inputMode="numeric"
      min={props.min}
      max={props.max}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        props.onChange(e.target.value.trim() === '' ? Number.NaN : Number(e.target.value));
      }}
      aria-label={props.label}
      aria-invalid={props.invalid}
      aria-describedby={props.describedBy}
      data-testid={props.testId}
      className={fieldClass(
        Boolean(props.invalid),
        `tabular text-right font-mono ${props.className ?? 'w-20'}`,
      )}
    />
  );
}
