import { AlertCircle, Eye, EyeOff, Info, Loader2 } from 'lucide-react';
import {
  useId,
  useState,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';

/** 16px on a phone, so iOS does not zoom the page when the field takes focus. */
export const AUTH_INPUT =
  'w-full rounded-lg border border-border bg-white px-3 py-2 text-base text-ink-950 transition-colors duration-150 hover:border-border-strong read-only:bg-ink-50 read-only:text-ink-600 sm:text-[14px]';

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'className'>;

interface FieldProps extends InputProps {
  label: string;
  /** A line under the field: what it is for, or what it must hold. */
  hint?: ReactNode;
  testId: string;
  inputRef?: Ref<HTMLInputElement>;
  inputClassName?: string;
  /** A control that sits inside the field's right edge, such as "Change". */
  trailing?: ReactNode;
}

/** A labelled field on a sign-in or setup form. */
export function TextField({
  label,
  hint,
  testId,
  inputRef,
  inputClassName = '',
  trailing,
  ...input
}: FieldProps) {
  const id = useId();
  return (
    <div>
      <label className="block text-[12px] font-medium text-ink-700" htmlFor={id}>
        {label}
      </label>
      <div className="relative mt-1">
        <input
          {...input}
          ref={inputRef}
          id={id}
          data-testid={testId}
          aria-describedby={hint ? `${id}-hint` : undefined}
          className={`${AUTH_INPUT} ${trailing ? 'pr-20' : ''} ${inputClassName}`}
        />
        {trailing && <div className="absolute inset-y-0 right-1.5 flex items-center">{trailing}</div>}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
          {hint}
        </p>
      )}
    </div>
  );
}

/** A password field that can show what was typed, and says when Caps Lock is on. */
export function PasswordField({ hint, ...props }: Omit<FieldProps, 'type' | 'trailing'>) {
  const [shown, setShown] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const readCapsLock = (event: KeyboardEvent<HTMLInputElement>) =>
    setCapsLock(event.getModifierState?.('CapsLock') ?? false);
  return (
    <TextField
      {...props}
      type={shown ? 'text' : 'password'}
      onKeyDown={readCapsLock}
      onKeyUp={readCapsLock}
      onBlur={() => setCapsLock(false)}
      hint={
        capsLock ? (
          <span className="font-medium text-review" data-testid={`${props.testId}-caps-lock`}>
            Caps Lock is on.
          </span>
        ) : (
          hint
        )
      }
      trailing={
        <button
          type="button"
          onClick={() => setShown((v) => !v)}
          aria-label={shown ? 'Hide password' : 'Show password'}
          aria-pressed={shown}
          data-testid={`${props.testId}-toggle`}
          className="btn-press rounded-md p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink-800"
        >
          {shown ? <EyeOff size={15} aria-hidden /> : <Eye size={15} aria-hidden />}
        </button>
      }
    />
  );
}

/** What went wrong, or what happens next, said above a form. Errors interrupt; notes do not. */
export function FormNotice({
  kind,
  testId,
  children,
}: {
  kind: 'error' | 'info';
  testId: string;
  children: ReactNode;
}) {
  const Icon = kind === 'error' ? AlertCircle : Info;
  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      data-testid={testId}
      className={`fade-in mt-4 flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-[13px] leading-relaxed ${
        kind === 'error'
          ? 'border-declined/20 bg-declined-soft text-declined'
          : 'border-brand/20 bg-brand-soft text-brand-strong'
      }`}
    >
      <Icon size={14} className="mt-[3px] shrink-0" aria-hidden />
      <span className="min-w-0">{children}</span>
    </div>
  );
}

/** A form's one main button: it says what it is doing while it does it. */
export function SubmitButton({
  busy,
  busyLabel,
  testId,
  children,
  disabled,
}: {
  busy: boolean;
  busyLabel: string;
  testId: string;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="submit"
      disabled={busy || disabled}
      aria-busy={busy}
      data-testid={testId}
      className="btn-press flex w-full items-center justify-center gap-2 rounded-xl bg-ink-950 py-2.5 text-[14px] font-medium text-white enabled:hover:bg-ink-800 disabled:cursor-default disabled:opacity-60"
    >
      {busy && <Loader2 size={15} className="animate-spin" aria-hidden />}
      {busy ? busyLabel : children}
    </button>
  );
}
