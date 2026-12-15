import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { COUNTRY_CODE_HINT, countryCode, sameCountry } from '@openkyc/core/browser';

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });

/** "Iran" for IR; nothing for a code the browser has no name for, such as UTO. */
function countryName(code: string): string | undefined {
  if (code.length !== 2) return undefined;
  try {
    const name = regionNames.of(code);
    return name && name !== code ? name : undefined;
  } catch {
    return undefined;
  }
}

/** The countries a policy marks high risk, as removable chips, with a field to add one by code. */
export function CountryCodesField(props: {
  codes: readonly string[];
  readOnly: boolean;
  onChange: (codes: string[]) => void;
}) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  const add = () => {
    const code = countryCode(text);
    if (!code) return setProblem(COUNTRY_CODE_HINT);
    if (props.codes.some((c) => sameCountry(c, code))) return setProblem(`${code} is already on the list.`);
    props.onChange([...props.codes, code]);
    setText('');
    setProblem(null);
  };

  return (
    <div className="rounded-xl border border-border p-3.5 sm:col-span-2">
      <p className="font-medium text-ink-950">High-risk countries</p>
      <p className="mt-0.5 text-[12px] leading-relaxed text-ink-500">
        A case that names one of these, as a nationality, a document’s country, an address or a company’s
        jurisdiction, scores higher risk, and the reason shows on the case.
      </p>
      <ul className="mt-3 flex flex-wrap gap-1.5" data-testid="policy-countries">
        {props.codes.length === 0 && (
          <li className="text-[12.5px] text-ink-400">No countries yet. Add one by its code.</li>
        )}
        {props.codes.map((code) => (
          <li
            key={code}
            data-testid={`policy-country-${code}`}
            className="flex items-center gap-1.5 rounded-lg bg-ink-50 py-1 pr-1 pl-2.5 text-[12.5px] text-ink-800"
          >
            <span className="font-mono font-medium">{code}</span>
            {countryName(code) && <span className="text-ink-500">{countryName(code)}</span>}
            {!props.readOnly && (
              <button
                type="button"
                aria-label={`Remove ${code}`}
                onClick={() => props.onChange(props.codes.filter((c) => c !== code))}
                data-testid={`policy-country-remove-${code}`}
                className="rounded-md p-0.5 text-ink-400 hover:bg-ink-100 hover:text-ink-800"
              >
                <X size={13} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {!props.readOnly && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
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
            aria-invalid={Boolean(problem)}
            data-testid="policy-country-input"
            className="w-48 rounded-lg border border-border bg-white px-2.5 py-1.5 font-mono text-[13px] text-ink-950 uppercase placeholder:font-sans placeholder:normal-case placeholder:text-ink-400 focus:border-ink-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={add}
            disabled={text.trim() === ''}
            data-testid="policy-country-add"
            className="btn-press flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-[12.5px] font-medium text-ink-800 enabled:hover:bg-ink-50 disabled:opacity-50"
          >
            <Plus size={13} /> Add
          </button>
          {problem && (
            <span role="alert" className="text-[12px] text-declined" data-testid="policy-country-error">
              {problem}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
