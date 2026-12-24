import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api.ts';
import { UNREACHABLE } from '../../lib/auth-errors.ts';
import { attempt, failureWords } from './failures.ts';

describe('failureWords', () => {
  it('keeps the sentence the server wrote', () => {
    const refused = new ApiError(409, 'last_owner', 'A workspace needs at least one owner.');
    expect(failureWords(refused, 'Try again.')).toBe('A workspace needs at least one owner.');
  });

  it('uses the fallback when the server gave only a status', () => {
    const bare = new ApiError(400, 'validation_error', 'Request failed (400)');
    expect(failureWords(bare, 'Give the key a name.')).toBe('Give the key a name.');
  });

  it('says the server was not reached when nothing answered', () => {
    expect(failureWords(new TypeError('Failed to fetch'), 'Try again.')).toBe(UNREACHABLE);
  });
});

describe('attempt', () => {
  it('returns what the change returned', async () => {
    await expect(attempt(() => Promise.resolve('done'), 'Try again.')).resolves.toBe('done');
  });

  it('asks for confirmation when that is what the change lacked, and says so', async () => {
    const onStepUpNeeded = vi.fn();
    const refused = new ApiError(403, 'step_up_required', 'Confirm it is you to continue.');
    await expect(attempt(() => Promise.reject(refused), 'Try again.', onStepUpNeeded)).rejects.toThrow(
      'Confirm it is you to continue.',
    );
    expect(onStepUpNeeded).toHaveBeenCalledOnce();
  });

  it('does not ask for confirmation over any other refusal', async () => {
    const onStepUpNeeded = vi.fn();
    const refused = new ApiError(403, 'owner_only', 'Only an owner can add, change or remove an owner.');
    await expect(attempt(() => Promise.reject(refused), 'Try again.', onStepUpNeeded)).rejects.toThrow(
      'Only an owner can add, change or remove an owner.',
    );
    expect(onStepUpNeeded).not.toHaveBeenCalled();
  });
});
