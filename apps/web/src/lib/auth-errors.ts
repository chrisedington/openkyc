/** What the auth client hands back when a sign-in step is refused. */
export interface AuthProblem {
  code?: string | undefined;
  message?: string | undefined;
  status?: number | undefined;
}

/** Said when a request never reached the server, whatever it was for. */
export const UNREACHABLE = 'We could not reach the server. Check your connection and try again.';

const WORDS: Record<string, string> = {
  INVALID_OTP: 'That code is not right. Check it and try again.',
  OTP_EXPIRED: 'That code has run out. Send a new one.',
  TOO_MANY_ATTEMPTS: 'Too many wrong codes. Send a new one and try again.',
  INVALID_EMAIL_OR_PASSWORD: 'The email or password is not right.',
  INVALID_CODE: 'That code is not right. Check the app and try again.',
  INVALID_BACKUP_CODE: 'That recovery code is not correct, or was used already.',
  INVALID_TWO_FACTOR_COOKIE: 'This sign-in took too long. Go back and start it again.',
};

const LIBRARY_DEFAULTS = new Set(['Too many requests. Please try again later.']);

/**
 * A refused sign-in step in the console's own words, or null when there is nothing to say: closing
 * the passkey sheet is a choice, not an error. The server's own sentence is kept when it wrote one
 * for the person (a wait named in minutes); the auth library's terse defaults are replaced.
 */
export function authProblem(problem: AuthProblem, fallback: string): string | null {
  if (problem.code === 'AUTH_CANCELLED') return null;
  const known = problem.code ? WORDS[problem.code] : undefined;
  if (known) return known;
  // A wait the server named in its own words is kept; the library's stock sentence is not.
  const stock = !problem.message || LIBRARY_DEFAULTS.has(problem.message);
  if (problem.status === 429 && stock) return 'Too many tries. Wait a minute, then try again.';
  return problem.message ?? fallback;
}

/** What an OAuth sign-in said in `?error=` when it sent the person back. */
export function oauthProblem(code: string): string {
  if (code === 'signup_disabled' || code === 'unable_to_create_user') {
    return 'That Google account has no access here. Ask an admin to invite its address, then sign in again.';
  }
  if (code === 'access_denied') return 'Google sign-in was cancelled.';
  return 'Google sign-in did not finish. Try again, or sign in another way.';
}
