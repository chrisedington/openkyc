import {
  describeFailure,
  DecisionModelUnavailableError,
  type DecisionModelAdapter,
  type JudgmentFailure,
} from '@openkyc/adapters';

/** A decision model's judgment, or which models could not give one. */
export type Judged<T> = { ok: true; judgment: T } | { ok: false; failures: JudgmentFailure[] };

/**
 * Asks the decision model one question. A failure becomes a finding rather than an error: the check
 * that asked goes to a person with DECISION_MODEL_UNAVAILABLE, and the rest of the investigation
 * goes on. Only model ids and the error's class reach the log; a model's error can quote its input.
 */
export async function judge<T>(
  model: DecisionModelAdapter,
  ask: (model: DecisionModelAdapter) => Promise<T>,
): Promise<Judged<T>> {
  try {
    return { ok: true, judgment: await ask(model) };
  } catch (error) {
    const failures =
      error instanceof DecisionModelUnavailableError
        ? error.failures
        : [describeFailure(model.descriptor.id, error)];
    console.warn(JSON.stringify({ event: 'agent.judgment_unavailable', failures }));
    return { ok: false, failures };
  }
}

export const JUDGMENT_UNAVAILABLE_WARNING = 'A decision model did not answer; make this judgment yourself.';
