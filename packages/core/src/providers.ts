import { z } from 'zod';

/** A text-model provider can also answer the decision-model questions, with up to this many of its models. */
export const MAX_JUDGE_MODELS = 3;

/**
 * The models, by the provider's own ids, that a text-model provider asks for the decision-model
 * judgments. Empty means the provider only writes summaries. Stored in the provider's settings.
 */
export const JudgeModelIdsSchema = z
  .array(z.string().trim().min(1, 'Enter a model id.').max(200, 'At most 200 characters.'))
  .max(MAX_JUDGE_MODELS, `At most ${MAX_JUDGE_MODELS} models.`)
  .refine((ids) => new Set(ids).size === ids.length, 'List each model once.');
