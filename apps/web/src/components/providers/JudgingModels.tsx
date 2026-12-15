import { Plus, X } from 'lucide-react';
import { useRef } from 'react';
import { MAX_JUDGE_MODELS } from '@openkyc/core/browser';
import type { JudgeRow } from './types.ts';

const FIELD =
  'w-full rounded-lg border border-border bg-white px-3 py-1.5 font-mono text-[12px] text-ink-900 transition-colors placeholder:text-ink-400 hover:border-border-strong focus:border-brand disabled:bg-ink-50 disabled:text-ink-500';

/** The models a text-model provider asks to judge, up to three. A blank row is dropped on save. */
export function JudgingModels(props: {
  provider: string;
  rows: JudgeRow[];
  onChange: (rows: JudgeRow[]) => void;
  error?: string;
}) {
  const { provider, rows } = props;
  const added = useRef(0);
  const full = rows.length >= MAX_JUDGE_MODELS;
  return (
    <div className="space-y-1.5" data-testid={`provider-judges-${provider}`}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[12px] font-medium text-ink-800">Judging models</span>
        <span className="font-mono text-[11px] text-ink-400 tabular-nums">
          {rows.length} of {MAX_JUDGE_MODELS}
        </span>
      </div>
      <p className="text-[12px] leading-relaxed text-ink-500">
        Each one answers the judgment questions for every case. With other judges, the most cautious answer
        counts.
      </p>
      {rows.length > 0 && (
        <ul className="space-y-1.5">
          {rows.map((row, index) => (
            <li key={row.key} className="flex items-center gap-1.5">
              <input
                type="text"
                value={row.value}
                aria-label={`Judging model ${index + 1}`}
                placeholder="Model id, e.g. openai/gpt-4o-mini"
                onChange={(e) =>
                  props.onChange(rows.map((r) => (r.key === row.key ? { ...r, value: e.target.value } : r)))
                }
                data-testid={`provider-judge-${provider}-${index}`}
                className={FIELD}
              />
              <button
                type="button"
                aria-label={`Remove judging model ${index + 1}`}
                onClick={() => props.onChange(rows.filter((r) => r.key !== row.key))}
                data-testid={`provider-judge-remove-${provider}-${index}`}
                className="btn-press grid size-8 shrink-0 place-items-center rounded-lg text-ink-400 transition-colors hover:bg-ink-50 hover:text-ink-800"
              >
                <X size={14} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {props.error && (
        <p
          role="alert"
          className="text-[12px] text-declined"
          data-testid={`provider-judges-error-${provider}`}
        >
          {props.error}
        </p>
      )}
      {!full && (
        <button
          type="button"
          onClick={() => {
            added.current += 1;
            props.onChange([...rows, { key: `new-${added.current}`, value: '' }]);
          }}
          data-testid={`provider-judge-add-${provider}`}
          className="btn-press inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] font-medium text-brand transition-colors hover:bg-brand-soft"
        >
          <Plus size={13} aria-hidden />
          Add a judging model
        </button>
      )}
    </div>
  );
}
