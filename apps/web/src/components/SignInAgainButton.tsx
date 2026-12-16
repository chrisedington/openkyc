import { useLocation, useNavigate } from 'react-router';

/**
 * Opens the sign-in page, with a way back to this page, for someone whose sign-in is too old to
 * confirm them. The session in use stays until a new sign-in replaces it, so someone whose emailed
 * code does not arrive can still use the console.
 */
export function SignInAgainButton({ testId, className }: { testId: string; className: string }) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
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
