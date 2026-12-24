import { ApiError } from '../../lib/api.ts';
import { UNREACHABLE } from '../../lib/auth-errors.ts';

/**
 * Why a change did not go through, in words to show: the server's own sentence when it wrote one,
 * `fallback` when it only gave a status, and the connection when nothing answered.
 */
export function failureWords(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return UNREACHABLE;
  return error.message.startsWith('Request failed (') ? fallback : error.message;
}

/**
 * Runs a change, and rejects with the words to show when it fails. One refused for want of a recent
 * confirmation also puts the person on the banner that asks for it.
 */
export async function attempt<T>(
  run: () => Promise<T>,
  fallback: string,
  onStepUpNeeded?: () => void,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ApiError && error.code === 'step_up_required') onStepUpNeeded?.();
    throw new Error(failureWords(error, fallback), { cause: error });
  }
}
