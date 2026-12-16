import { Check, CornerDownLeft, Loader2 } from 'lucide-react';
import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import { matchingModels, type TextModelOption } from '@openkyc/core/browser';
import { StatusChip } from '../StatusChip.tsx';
import { FIELD_CLASS } from './Field.tsx';
import { chosenModel, modelDetails } from './model-format.ts';
import type { ModelListState } from './useModelList.ts';

// Enough to scroll through; typing narrows the rest.
const SHOWN = 60;

const NO_MODELS: readonly TextModelOption[] = [];

type Choice = { kind: 'typed'; id: string } | { kind: 'model'; model: TextModelOption };

/**
 * A model id field that offers the provider's models as it is typed in: an ARIA combobox with a
 * listbox. What is typed is the value, so an id the list does not have can still be saved, and
 * while the list cannot be read the field is a plain one. A listed model shows by name while the
 * field is not being edited, with its id beside it and its context and price beneath.
 */
export function ModelPicker(props: {
  value: string;
  onChange: (value: string) => void;
  list: ModelListState;
  /** Asks for the list; called when the field is first used. */
  onUse: () => void;
  testId: string;
  /** A model id the provider takes, shown as an example while the list cannot be searched. */
  example: string;
  /** The ids of the elements that name and describe the field, or its name when nothing on screen does. */
  labelledBy?: string;
  label?: string;
  describedBy?: string;
  inputId?: string;
}) {
  const listId = useId();
  const optionId = (index: number) => `${listId}-option-${index}`;
  const [open, setOpen] = useState(false);
  // Null until something is typed: the list then shows every model, the current one first.
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const [editing, setEditing] = useState(false);
  const chosenId = useId();

  const { list } = props;
  const listable = list.status !== 'error';
  const typed = props.value.trim();
  const models = list.status === 'ready' ? list.models : NO_MODELS;
  const current = chosenModel(models, typed);
  const describedBy = [props.describedBy, current && chosenId].filter(Boolean).join(' ') || undefined;
  // Shown by name until the field is edited; the value stays the id either way.
  const byName = current !== undefined && !editing;

  const choices = useMemo<Choice[]>(() => {
    const found = matchingModels(models, query ?? '');
    const ordered = query === null && current ? [current, ...found.filter((m) => m !== current)] : found;
    const offerTyped = query !== null && typed !== '' && list.status === 'ready' && !current;
    return [
      ...(offerTyped ? [{ kind: 'typed', id: typed } as const] : []),
      ...ordered.slice(0, SHOWN).map((model) => ({ kind: 'model', model }) as const),
    ];
  }, [models, query, current, typed, list.status]);
  const matched = query === null ? models.length : matchingModels(models, query).length;

  const show = (from: string | null) => {
    props.onUse();
    setQuery(from);
    setActive(from === null && current ? 0 : -1);
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    setQuery(null);
    setActive(-1);
  };
  const choose = (choice: Choice) => {
    props.onChange(choice.kind === 'model' ? choice.model.id : choice.id);
    close();
  };
  const move = (index: number) => {
    const count = choices.length;
    if (count === 0) return;
    const next = (index + count) % count;
    setActive(next);
    document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!listable) return;
    const navigating = open && active >= 0;
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        e.preventDefault();
        if (!open) show(null);
        else move(e.key === 'ArrowDown' ? active + 1 : active < 0 ? choices.length - 1 : active - 1);
        break;
      }
      case 'Home':
      case 'End':
        // Moves through the list once an option is picked out; otherwise through the text.
        if (navigating) {
          e.preventDefault();
          move(e.key === 'Home' ? 0 : choices.length - 1);
        }
        break;
      case 'Enter': {
        if (!open) break;
        // Never sends the form from an open list.
        e.preventDefault();
        const choice = choices[active];
        if (choice) choose(choice);
        else close();
        break;
      }
      case 'Escape':
        if (open) {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
        break;
      case 'Tab':
        close();
        break;
    }
  };

  const expanded = open && listable;
  return (
    <div className="min-w-0 flex-1">
      <div className="relative">
        <input
          id={props.inputId}
          type="text"
          role={listable ? 'combobox' : undefined}
          aria-expanded={listable ? expanded : undefined}
          aria-controls={listable ? listId : undefined}
          aria-autocomplete={listable ? 'list' : undefined}
          aria-activedescendant={expanded && active >= 0 ? optionId(active) : undefined}
          aria-labelledby={props.labelledBy}
          aria-label={props.label}
          aria-describedby={describedBy}
          autoComplete="off"
          spellCheck={false}
          value={props.value}
          placeholder={listable ? 'Search models or type an id' : `Model id, e.g. ${props.example}`}
          onFocus={() => {
            setEditing(true);
            props.onUse();
          }}
          onClick={() => !open && listable && show(null)}
          onBlur={() => {
            setEditing(false);
            close();
          }}
          onKeyDown={onKeyDown}
          onChange={(e) => {
            props.onChange(e.target.value);
            if (listable) show(e.target.value);
          }}
          data-testid={props.testId}
          className={`${FIELD_CLASS} ${byName ? 'text-transparent!' : ''}`}
        />
        {byName && (
          // What the field holds, for the eye; a screen reader hears the id and the line beneath.
          <span
            aria-hidden
            data-testid={`${props.testId}-chosen`}
            className="pointer-events-none absolute inset-0 flex items-center gap-2 overflow-hidden px-[13px] forced-colors:hidden"
          >
            <span className="max-w-[70%] shrink-0 truncate text-[12.5px] font-medium text-ink-950">
              {current.name}
            </span>
            <span className="min-w-0 truncate font-mono text-[11px] text-ink-500">{current.id}</span>
          </span>
        )}
        {listable && (
          <div
            hidden={!expanded}
            className="surface-float fade-in absolute inset-x-0 top-full z-20 mt-1 overflow-hidden border border-border"
            data-testid={`${props.testId}-popup`}
            // Keeps the field focused while the list is scrolled or clicked.
            onMouseDown={(e) => e.preventDefault()}
          >
            {!expanded ? null : list.status !== 'ready' ? (
              <p role="status" className="flex items-center gap-2 px-3 py-2.5 text-[12.5px] text-ink-500">
                <Loader2 size={13} className="animate-spin" aria-hidden />
                Loading the models…
              </p>
            ) : (
              choices.length === 0 && (
                <p role="status" className="px-3 py-2.5 text-[12.5px] text-ink-500">
                  {models.length === 0
                    ? 'The provider lists no models.'
                    : 'No model matches. Clear the field to see them all.'}
                </p>
              )
            )}
            <ul
              role="listbox"
              id={listId}
              aria-label="Models"
              className="max-h-72 overflow-y-auto overscroll-contain p-1"
            >
              {expanded &&
                choices.map((choice, index) => (
                  <li
                    key={choice.kind === 'model' ? choice.model.id : 'typed'}
                    id={optionId(index)}
                    role="option"
                    aria-selected={index === active}
                    onMouseMove={() => index !== active && setActive(index)}
                    onClick={() => choose(choice)}
                    data-testid={
                      choice.kind === 'model'
                        ? `${props.testId}-option-${choice.model.id}`
                        : `${props.testId}-use-typed`
                    }
                    className={`cursor-pointer rounded-lg px-2.5 py-2 ${index === active ? 'bg-ink-50' : ''}`}
                  >
                    {choice.kind === 'typed' ? (
                      <span className="flex items-center gap-2 text-[12.5px] text-ink-800">
                        <CornerDownLeft size={13} className="shrink-0 text-ink-500" aria-hidden />
                        <span className="min-w-0 truncate">
                          Use <span className="font-mono text-[12px] text-ink-950">{choice.id}</span> as typed
                        </span>
                      </span>
                    ) : (
                      <ModelOption
                        model={choice.model}
                        current={choice.model === current}
                        unsuitable={choice.model.structuredOutput === false}
                      />
                    )}
                  </li>
                ))}
            </ul>
            {expanded && choices.some((c) => c.kind === 'model' && c.model.structuredOutput === false) && (
              <p
                className="border-t border-border px-3 py-1.5 text-[11.5px] text-ink-500"
                data-testid={`${props.testId}-unsuitable-note`}
              >
                Unsuitable models cannot answer in the fixed shape OpenKYC asks for, so they cannot judge or
                write the summary.
              </p>
            )}
            {expanded && matched > SHOWN && (
              <p className="border-t border-border px-3 py-1.5 text-[11.5px] text-ink-500">
                {SHOWN} of {matched.toLocaleString()} shown. Type to narrow the list.
              </p>
            )}
          </div>
        )}
      </div>
      {current && (
        <p
          id={chosenId}
          className="mt-1 truncate text-[11.5px] text-ink-500 tabular-nums"
          data-testid={`${props.testId}-details`}
        >
          <span className="sr-only">{current.name}. </span>
          {modelDetails(current)}
        </p>
      )}
    </div>
  );
}

function ModelOption(props: { model: TextModelOption; current: boolean; unsuitable: boolean }) {
  const { model } = props;
  const details = modelDetails(model);
  return (
    <span className="flex items-start gap-2">
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <span className={`text-[12.5px] text-ink-950 ${props.current ? 'font-semibold' : 'font-medium'}`}>
            {model.name}
          </span>
          {props.unsuitable && (
            <StatusChip tone="review" size="xs">
              Unsuitable
            </StatusChip>
          )}
        </span>
        <span className="block truncate font-mono text-[11px] text-ink-500">{model.id}</span>
        {details && <span className="block text-[11px] text-ink-500 tabular-nums">{details}</span>}
      </span>
      {props.current && (
        <>
          <Check size={14} className="mt-0.5 shrink-0 text-brand" aria-hidden />
          <span className="sr-only">(chosen)</span>
        </>
      )}
    </span>
  );
}
