import { Plus, X } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { MAX_JUDGE_MODELS, type TextModelProvider } from '@openkyc/core/browser';
import { exampleId } from './model-format.ts';
import { ModelPicker } from './ModelPicker.tsx';
import { freshJudgeKey, type JudgeRow } from './types.ts';
import type { ModelList } from './useModelList.ts';

/** The models a text-model provider asks to judge, up to three. A blank row is dropped on save. */
export function JudgingModels(props: {
  provider: TextModelProvider;
  rows: JudgeRow[];
  onChange: (rows: JudgeRow[]) => void;
  error?: string;
  list: ModelList;
}) {
  const { provider, rows, list } = props;
  const helpId = useId();
  const full = rows.length >= MAX_JUDGE_MODELS;
  const root = useRef<HTMLDivElement>(null);
  // Where the keyboard goes once the rows have changed: a row's field, or the button that adds one.
  // Read after every render, since the row it names exists only once the new rows are drawn.
  const focusNext = useRef<number | 'add' | null>(null);
  useEffect(() => {
    const next = focusNext.current;
    if (next === null) return;
    focusNext.current = null;
    const target =
      next === 'add'
        ? root.current?.querySelector<HTMLElement>('[data-judge-add]')
        : root.current?.querySelectorAll<HTMLElement>('li input')[next];
    target?.focus();
  });

  const add = () => {
    focusNext.current = rows.length;
    props.onChange([...rows, { key: freshJudgeKey(rows), value: '' }]);
  };
  // The row that takes the removed one's place gets the keyboard, so it is not dropped at the top of the page.
  const remove = (index: number) => {
    focusNext.current = rows.length > 1 ? Math.min(index, rows.length - 2) : 'add';
    props.onChange(rows.filter((_, i) => i !== index));
  };

  return (
    <div ref={root} className="space-y-1.5" data-testid={`provider-judges-${provider}`}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[12px] font-medium text-ink-800">Judging models</span>
        <span className="font-mono text-[11px] text-ink-500 tabular-nums">
          {rows.length} of {MAX_JUDGE_MODELS}
        </span>
      </div>
      <p id={helpId} className="text-[12px] leading-relaxed text-ink-500">
        Each one answers the yes-or-no questions inside the checks of every case. With several judges, the
        most cautious answer counts.
      </p>
      {rows.length > 0 && (
        <ul className="space-y-1.5">
          {rows.map((row, index) => (
            <li key={row.key} className="flex items-start gap-1.5">
              <ModelPicker
                value={row.value}
                label={`Judging model ${index + 1}`}
                describedBy={helpId}
                example={exampleId(provider)}
                onChange={(value) =>
                  props.onChange(rows.map((r) => (r.key === row.key ? { ...r, value } : r)))
                }
                list={list.state}
                onUse={list.load}
                testId={`provider-judge-${provider}-${index}`}
              />
              <button
                type="button"
                aria-label={`Remove judging model ${index + 1}`}
                onClick={() => remove(index)}
                data-testid={`provider-judge-remove-${provider}-${index}`}
                className="btn-press grid size-8 shrink-0 place-items-center rounded-lg text-ink-500 transition-colors hover:bg-declined-soft hover:text-declined"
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
          onClick={add}
          data-judge-add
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
