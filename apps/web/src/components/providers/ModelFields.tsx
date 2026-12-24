import { AlertTriangle, CheckCircle2, RotateCw, Sparkles } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { RECOMMENDED_MODELS, type RecommendedModels, type TextModelProvider } from '@openkyc/core/browser';
import { Field } from './Field.tsx';
import { JudgingModels } from './JudgingModels.tsx';
import { exampleId } from './model-format.ts';
import { ModelPicker } from './ModelPicker.tsx';
import type { JudgeRow } from './types.ts';
import { useModelList } from './useModelList.ts';

const listOf = (names: readonly string[]) =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/** The summary model and the judging models of one text-model provider, chosen from its list. */
export function ModelFields(props: {
  provider: TextModelProvider;
  providerName: string;
  summary: string;
  onSummary: (value: string) => void;
  judges: JudgeRow[];
  onJudges: (rows: JudgeRow[]) => void;
  judgesError?: string;
  /** Whether anything is changed and not yet saved. */
  dirty: boolean;
  /** Read the provider's list now, so saved models show by name, rather than when a field is used. */
  readAtOnce: boolean;
}) {
  const { provider, readAtOnce } = props;
  const list = useModelList(provider, props.providerName);
  const { load } = list;
  useEffect(() => {
    if (readAtOnce) load();
  }, [readAtOnce, load]);
  const preset = RECOMMENDED_MODELS[provider];
  // Set by the recommended setup, and cleared by the next change made by hand.
  const [filled, setFilled] = useState(false);
  const onSummary = (value: string) => {
    setFilled(false);
    props.onSummary(value);
  };
  const onJudges = (rows: JudgeRow[]) => {
    setFilled(false);
    props.onJudges(rows);
  };
  const summaryId = useId();
  const summaryHelpId = useId();

  const fill = (setup: RecommendedModels) => {
    list.load();
    props.onSummary(setup.summary);
    props.onJudges(setup.judges.map((value) => ({ key: `recommended-${value}-${Date.now()}`, value })));
    setFilled(true);
  };
  // The setup's own words hold only while the fields still hold it: a discard, or a change made by
  // hand, ends them.
  const holdsPreset =
    preset !== undefined &&
    props.summary.trim() === preset.summary &&
    props.judges.length === preset.judges.length &&
    props.judges.every((row, i) => row.value.trim() === preset.judges[i]);
  // A recommended model still in a field that the loaded list lacks, however it got there.
  const chosen = new Set([props.summary, ...props.judges.map((r) => r.value)].map((v) => v.trim()));
  const listed = list.state.status === 'ready' ? new Set(list.state.models.map((m) => m.id)) : null;
  const missing =
    preset && listed
      ? [...new Set([preset.summary, ...preset.judges])].filter((id) => chosen.has(id) && !listed.has(id))
      : [];

  return (
    <div className="space-y-3.5">
      {preset && (
        <div
          className="flex flex-col gap-2.5 rounded-lg bg-brand-soft/60 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
          data-testid={`provider-recommended-${provider}`}
        >
          <p className="flex items-start gap-2 text-[12.5px] leading-relaxed text-ink-800">
            <Sparkles size={14} className="mt-0.5 shrink-0 text-brand" aria-hidden />
            <span>
              Recommended: {preset.names[preset.summary]} writes the summary, and{' '}
              {listOf(preset.judges.map((id) => preset.names[id] ?? id))} judge.
            </span>
          </p>
          <button
            type="button"
            onClick={() => fill(preset)}
            data-testid={`provider-recommended-use-${provider}`}
            className="btn-press shrink-0 self-start rounded-lg border border-border bg-white px-3 py-1.5 text-[12px] font-medium text-ink-900 transition-colors hover:border-border-strong hover:bg-ink-50 sm:self-auto"
          >
            Use the recommended setup
          </button>
        </div>
      )}
      {filled && holdsPreset && (
        <p
          role="status"
          className="fade-in flex items-center gap-1.5 text-[12.5px] text-approved"
          data-testid={`provider-recommended-filled-${provider}`}
        >
          <CheckCircle2 size={13} aria-hidden />
          {props.dirty
            ? 'Recommended models filled in. Save to use them.'
            : 'The recommended models are saved.'}
        </p>
      )}
      {missing.length > 0 && (
        <p
          role="alert"
          className="fade-in flex items-start gap-1.5 rounded-lg bg-review-soft px-3 py-2 text-[12.5px] leading-relaxed text-review"
          data-testid={`provider-recommended-missing-${provider}`}
        >
          <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
          <span>
            {props.providerName} does not list {listOf(missing)} today. Choose another model in its place
            before you save.
          </span>
        </p>
      )}
      {list.state.status === 'error' && (
        <p
          className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-ink-500"
          data-testid={`provider-models-unavailable-${provider}`}
        >
          <span>{list.state.message}</span>
          <button
            type="button"
            onClick={list.retry}
            data-testid={`provider-models-retry-${provider}`}
            className="btn-press inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-brand transition-colors hover:bg-brand-soft"
          >
            <RotateCw size={11} aria-hidden /> Try again
          </button>
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Summary model"
          htmlFor={summaryId}
          helpId={summaryHelpId}
          help="Writes the summary reviewers read at the top of each case. It decides nothing. Leave empty if this provider only judges."
        >
          <ModelPicker
            inputId={summaryId}
            describedBy={summaryHelpId}
            value={props.summary}
            onChange={onSummary}
            list={list.state}
            onUse={list.load}
            example={exampleId(provider)}
            testId={`provider-model-${provider}`}
          />
        </Field>
      </div>
      <JudgingModels
        provider={provider}
        rows={props.judges}
        onChange={onJudges}
        error={props.judgesError}
        list={list}
      />
    </div>
  );
}
