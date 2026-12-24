import { Plus, X } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { COUNTRY_CODE_HINT, countryCode, sameCountry } from '@openkyc/core/browser';
import { countryName } from '../../lib/country-name.ts';
import { thenFocus } from '../../lib/then-focus.ts';

/**
 * A list of countries as removable chips, with a field to add one by its code. Test ids start with
 * `testId`: `policy-country` gives `policy-country-input`, `policy-country-add`, `policy-country-IR`.
 */
export function CountryCodes(props: {
  codes: readonly string[];
  readOnly: boolean;
  onChange: (codes: string[]) => void;
  testId: string;
  /** The id of the list itself. */
  listTestId: string;
  /** What is wrong with the list as it stands, such as that it is empty. */
  error?: string;
}) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const shown = problem ?? props.error;

  const add = () => {
    const code = countryCode(text);
    if (!code) return setProblem(COUNTRY_CODE_HINT);
    if (props.codes.some((c) => sameCountry(c, code))) return setProblem(`${code} is already on the list.`);
    props.onChange([...props.codes, code]);
    setText('');
    setProblem(null);
  };

  // The chip that held the keyboard is gone: it goes to the one that took its place, or the field.
  const remove = (code: string) => {
    const at = props.codes.indexOf(code);
    const next = props.codes[at + 1] ?? props.codes[at - 1];
    thenFocus(
      () => props.onChange(props.codes.filter((c) => c !== code)),
      () =>
        (next && list.current?.querySelector<HTMLElement>(`[data-code="${next}"] button`)) || input.current,
    );
  };

  return (
    <>
      <ul ref={list} className="flex flex-wrap gap-1.5" data-testid={props.listTestId}>
        {props.codes.length === 0 && (
          <li className="text-[12.5px] text-ink-500">
            {props.readOnly ? 'No countries.' : 'No countries yet. Add one by its code.'}
          </li>
        )}
        {props.codes.map((code) => (
          <li
            key={code}
            data-code={code}
            data-testid={`${props.testId}-${code}`}
            className="flex items-center gap-1.5 rounded-lg bg-ink-100/70 py-1 pr-1 pl-2.5 text-[12.5px] text-ink-800"
          >
            <span className="font-mono font-medium">{code}</span>
            {countryName(code) && <span className="text-ink-600">{countryName(code)}</span>}
            {props.readOnly ? (
              <span className="w-1" />
            ) : (
              <button
                type="button"
                aria-label={`Remove ${countryName(code) ?? code}`}
                onClick={() => remove(code)}
                data-testid={`${props.testId}-remove-${code}`}
                className="btn-press rounded-md p-0.5 text-ink-500 transition-colors hover:bg-ink-200 hover:text-ink-900"
              >
                <X size={13} aria-hidden />
              </button>
            )}
          </li>
        ))}
      </ul>
      {!props.readOnly && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            ref={input}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setProblem(null);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              add();
            }}
            placeholder="Code, such as SY or SYR"
            aria-label="Country code to add"
            aria-invalid={Boolean(shown)}
            aria-describedby={shown ? errorId : undefined}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            data-testid={`${props.testId}-input`}
            className="w-48 max-w-full rounded-lg border border-border bg-white px-2.5 py-1.5 font-mono text-[13px] text-ink-950 uppercase transition-colors placeholder:font-sans placeholder:normal-case placeholder:text-ink-500 hover:border-ink-300 focus:border-ink-400"
          />
          <button
            type="button"
            onClick={add}
            disabled={text.trim() === ''}
            data-testid={`${props.testId}-add`}
            className="btn-press flex items-center gap-1 rounded-lg border border-border bg-white px-2.5 py-1.5 text-[12.5px] font-medium text-ink-800 transition-colors enabled:hover:bg-ink-50 disabled:text-ink-500"
          >
            <Plus size={13} aria-hidden /> Add
          </button>
          {shown && (
            <span
              id={errorId}
              role="alert"
              className="text-[12px] text-declined"
              data-testid={`${props.testId}-error`}
            >
              {shown}
            </span>
          )}
        </div>
      )}
    </>
  );
}

/** The countries a policy marks high risk. */
export function CountryCodesField(props: {
  codes: readonly string[];
  readOnly: boolean;
  onChange: (codes: string[]) => void;
}) {
  return (
    <div className="px-4 py-3.5">
      <p className="font-medium text-ink-950">High-risk countries</p>
      <p className="mt-0.5 mb-3 max-w-[70ch] text-[12.5px] leading-relaxed text-ink-600">
        A case that names one of these, as a nationality, a document’s country, an address or a company’s
        jurisdiction, scores higher risk, and the reason shows on the case.
      </p>
      <CountryCodes {...props} testId="policy-country" listTestId="policy-countries" />
    </div>
  );
}
