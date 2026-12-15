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

/**
 * The model for one investigation. After its first failure it is not asked again: each later
 * question fails at once with the same failures, so a model that hangs costs one timeout per
 * investigation rather than one per question.
 */
export function askUntilFirstFailure(model: DecisionModelAdapter): DecisionModelAdapter {
  let failed: DecisionModelUnavailableError | null = null;
  const guard =
    <A, T>(ask: (input: A) => Promise<T>) =>
    async (input: A): Promise<T> => {
      if (failed) throw failed;
      try {
        return await ask(input);
      } catch (error) {
        failed =
          error instanceof DecisionModelUnavailableError
            ? error
            : new DecisionModelUnavailableError([describeFailure(model.descriptor.id, error)]);
        throw failed;
      }
    };
  return {
    descriptor: model.descriptor,
    judgingModels: model.judgingModels,
    judgeScreeningMatch: guard((input) => model.judgeScreeningMatch(input)),
    judgeDocumentQuality: guard((input) => model.judgeDocumentQuality(input)),
    judgeBusinessActivity: guard((input) => model.judgeBusinessActivity(input)),
    judgeAdverseMedia: guard((input) => model.judgeAdverseMedia(input)),
  };
}

/** Tells the reviewer which models could not judge and why, so a missing key is seen on the case. */
export function judgmentUnavailableWarning(failures: readonly JudgmentFailure[]): string {
  const byModel = new Map(failures.map((f) => [f.modelId, f]));
  const parts = [...byModel.values()].map((f) =>
    f.notSetUp ? `${f.modelId} is not set up (${f.notSetUp})` : `${f.modelId} did not answer`,
  );
  return `Decision model ${parts.join('; ')}. Make this judgment yourself.`;
}
