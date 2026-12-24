import type { WorkflowDefinition } from '@openkyc/core/browser';
import { freshId } from './ids.ts';
import { STEP_OPTIONS, type StepOption } from './words.ts';

/**
 * The steps a flow can have, each switched on or off: first what the applicant does, then the checks
 * that run on their own. A step for the other kind of subject shows only while the flow has it on.
 */
export function StepToggles(props: {
  workflow: WorkflowDefinition;
  /** The flow as published, to tell a step added here from one the flow already had. */
  published: WorkflowDefinition;
  onChange: (next: WorkflowDefinition) => void;
}) {
  const { workflow, published, onChange } = props;
  const stepOf = (option: StepOption) => workflow.steps.find((step) => step.kind === option.kind);
  const offered = STEP_OPTIONS.filter(
    (option) => !option.only || option.only === workflow.subjectType || stepOf(option)?.enabled,
  );

  const toggle = (option: StepOption) => {
    const step = stepOf(option);
    if (!step) {
      const taken = new Set(workflow.steps.map((s) => s.id));
      const id = taken.has(`s-${option.kind}`) ? freshId(`s-${option.kind}-`, taken) : `s-${option.kind}`;
      return onChange({
        ...workflow,
        steps: [
          ...workflow.steps,
          {
            id,
            kind: option.kind,
            label: option.label,
            enabled: true,
            required: true,
            interactive: option.interactive,
          },
        ],
      });
    }
    // A step switched on here and off again was never in the flow: taking it out leaves no change.
    const addedHere = !published.steps.some((s) => s.id === step.id);
    onChange({
      ...workflow,
      steps:
        step.enabled && addedHere
          ? workflow.steps.filter((s) => s.id !== step.id)
          : workflow.steps.map((s) => (s.id === step.id ? { ...s, enabled: !s.enabled } : s)),
    });
  };

  const group = (title: string, options: readonly StepOption[]) =>
    options.length > 0 && (
      <div>
        <p className="text-[12.5px] font-medium text-ink-600">{title}</p>
        <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
          {options.map((option) => {
            const on = stepOf(option)?.enabled === true;
            return (
              <button
                key={option.kind}
                type="button"
                role="switch"
                aria-checked={on}
                data-testid={`workflow-step-${option.kind}`}
                onClick={() => toggle(option)}
                className={`btn-press flex items-start justify-between gap-3 rounded-xl border p-3.5 text-left transition-colors disabled:cursor-default ${
                  on
                    ? 'border-brand/40 bg-brand-soft/50 enabled:hover:bg-brand-soft/80'
                    : 'border-border bg-white enabled:hover:border-ink-300 enabled:hover:bg-ink-50'
                }`}
              >
                <span className="min-w-0">
                  <span className="block font-medium text-ink-950">{option.label}</span>
                  <span className="mt-0.5 block text-[12.5px] leading-relaxed text-ink-600">
                    {option.desc}
                  </span>
                </span>
                <span
                  aria-hidden
                  className={`mt-0.5 flex h-6 w-10 shrink-0 items-center rounded-full transition-colors duration-200 ease-[var(--ease-out)] ${
                    on ? 'bg-brand' : 'bg-ink-200'
                  }`}
                >
                  <span
                    className={`size-5 rounded-full bg-white shadow-[0_1px_3px_rgb(11_21_23/0.2)] transition-transform duration-200 ease-[var(--ease-out)] ${
                      on ? 'translate-x-[18px]' : 'translate-x-0.5'
                    }`}
                  />
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );

  return (
    <div className="mt-3 space-y-4">
      {group(
        'Steps the applicant goes through',
        offered.filter((option) => option.interactive),
      )}
      {group(
        'Checks that run on their own',
        offered.filter((option) => !option.interactive),
      )}
    </div>
  );
}
