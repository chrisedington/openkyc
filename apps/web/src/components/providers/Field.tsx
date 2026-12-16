import type { ReactNode } from 'react';

/** The look of a text field on the Providers page. */
export const FIELD_CLASS =
  'w-full rounded-lg border border-border bg-white px-3 py-1.5 font-mono text-[12px] text-ink-900 transition-colors placeholder:text-ink-500 hover:border-border-strong focus:border-brand disabled:bg-ink-50 disabled:text-ink-500';

/**
 * A labelled field with its help. Given `htmlFor`, the label points at the control instead of
 * wrapping it, so a list that opens inside the field does not become part of the control's name.
 */
export function Field(props: {
  label: string;
  help?: string;
  htmlFor?: string;
  helpId?: string;
  children: ReactNode;
}) {
  const help = props.help && (
    <span id={props.helpId} className="block text-[12px] leading-relaxed text-ink-500">
      {props.help}
    </span>
  );
  const label = <span className="block text-[12px] font-medium text-ink-800">{props.label}</span>;
  if (!props.htmlFor) {
    return (
      <label className="block space-y-1">
        {label}
        {props.children}
        {help}
      </label>
    );
  }
  return (
    <div className="space-y-1">
      <label htmlFor={props.htmlFor} className="block w-fit">
        {label}
      </label>
      {props.children}
      {help}
    </div>
  );
}
