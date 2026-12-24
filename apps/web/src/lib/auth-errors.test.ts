import { describe, expect, it } from 'vitest';
import { authProblem, oauthProblem } from './auth-errors.ts';

describe('authProblem', () => {
  it('says nothing when the person closed the passkey sheet', () => {
    expect(authProblem({ code: 'AUTH_CANCELLED', message: 'Auth cancelled' }, 'fallback')).toBeNull();
  });

  it("replaces the auth library's terse codes with the console's words", () => {
    expect(authProblem({ code: 'INVALID_OTP', message: 'Invalid OTP' }, 'fallback')).toBe(
      'That code is not right. Check it and try again.',
    );
    expect(authProblem({ code: 'OTP_EXPIRED', message: 'OTP expired' }, 'fallback')).toBe(
      'That code has run out. Send a new one.',
    );
  });

  it("keeps a wait the server named in its own words, and replaces the library's stock one", () => {
    const named = 'Too many codes were asked for this address in the last hour.';
    expect(authProblem({ status: 429, message: named }, 'fallback')).toBe(named);
    expect(
      authProblem({ status: 429, message: 'Too many requests. Please try again later.' }, 'fallback'),
    ).toBe('Too many tries. Wait a minute, then try again.');
    expect(authProblem({ status: 429 }, 'fallback')).toBe('Too many tries. Wait a minute, then try again.');
  });

  it('falls back when the refusal says nothing', () => {
    expect(authProblem({}, 'The code could not be sent. Try again.')).toBe(
      'The code could not be sent. Try again.',
    );
  });
});

describe('oauthProblem', () => {
  it('tells someone without access to ask for an invitation', () => {
    expect(oauthProblem('signup_disabled')).toContain('invite');
  });

  it('does not show an unknown code to the person', () => {
    expect(oauthProblem('state_mismatch')).not.toContain('state_mismatch');
  });
});
