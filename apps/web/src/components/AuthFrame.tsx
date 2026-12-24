import { useEffect, type ReactNode } from 'react';
import { Logo } from './Logo.tsx';

/**
 * The quiet, centred card that signed-out and between-workspace pages sit in. `title` names the
 * page in the browser tab while it shows.
 */
export function AuthFrame({
  children,
  testId,
  title,
}: {
  children: ReactNode;
  testId: string;
  title?: string;
}) {
  useEffect(() => {
    if (!title) return;
    const before = document.title;
    document.title = `${title} · OpenKYC`;
    return () => {
      document.title = before;
    };
  }, [title]);
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-ink-50/60 px-4 py-10">
      <main className="surface-float fade-in w-full max-w-md p-6 sm:p-8" data-testid={testId}>
        <Logo className="h-7 w-auto" />
        {children}
      </main>
    </div>
  );
}
