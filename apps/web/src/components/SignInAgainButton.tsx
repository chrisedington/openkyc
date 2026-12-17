import { useLocation, useNavigate } from 'react-router';

/**
 * Opens the sign-in page, with a way back to this page, for someone whose sign-in is too old to
 * confirm them. The session in use stays until a new sign-in passes its first factor, so someone
 * whose emailed code does not arrive can still use the console. For someone with an authenticator
 * app it ends there, as the app is asked for: Better Auth clears the session cookie at that step.
 */
export function SignInAgainButton({
  testId,
  className,
  newTab,
}: {
  testId: string;
  className: string;
  newTab?: boolean;
}) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  if (newTab) {
    return (
      <a href="/login" target="_blank" rel="noopener" data-testid={testId} className={className}>
        Sign in again
      </a>
    );
  }
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={() => navigate(`/login?next=${encodeURIComponent(pathname + search)}`)}
      className={className}
    >
      Sign in again
    </button>
  );
}
