import type { ReactNode } from 'react';
import { Logo } from './Logo.tsx';

/** The quiet, centred card that signed-out and between-workspace pages sit in. */
export function AuthFrame({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-ink-50/60 px-4 py-10">
      <div className="surface-float fade-in w-full max-w-md p-8" data-testid={testId}>
        <Logo className="h-7 w-auto" />
        {children}
      </div>
    </div>
  );
}
