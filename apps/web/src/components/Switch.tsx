/**
 * An on/off control whose change takes effect at once, unlike a checkbox in a form that is saved
 * later. While `busy`, it holds still and says so to assistive technology.
 */
export function Switch(props: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  testId: string;
  disabled?: boolean;
  busy?: boolean;
  /** Held for a moment while something beside it is saved: it cannot be pressed, and looks as it did. */
  held?: boolean;
  /** The id of the text that says why it cannot be changed, or what it does. */
  describedBy?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-label={props.label}
      aria-busy={props.busy}
      aria-describedby={props.describedBy}
      disabled={props.disabled || props.busy || props.held}
      onClick={() => props.onChange(!props.checked)}
      data-testid={props.testId}
      className={`relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors duration-200 ease-[var(--ease-out)] disabled:cursor-not-allowed ${
        props.checked ? 'bg-brand' : 'bg-ink-200'
      } ${props.disabled && !props.busy ? 'opacity-50' : ''} ${props.busy ? 'animate-pulse' : ''}`}
    >
      <span
        aria-hidden
        className={`inline-block size-5 rounded-full bg-white shadow-[0_1px_3px_rgb(11_21_23/0.2)] transition-transform duration-200 ease-[var(--ease-out)] ${
          props.checked ? 'translate-x-[18px]' : 'translate-x-0.5'
        }`}
      />
    </button>
  );
}
