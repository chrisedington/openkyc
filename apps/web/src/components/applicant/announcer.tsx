import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

const AnnounceContext = createContext<(message: string) => void>(() => undefined);

/**
 * The applicant flow's one status region, read out by screen readers. It stays on the page for the
 * whole flow: a region added together with its text is often not read, and each component having
 * its own would add and remove them as screens change. Every message is a new node, so the same
 * words said twice are read twice.
 */
export function Announcer(props: { children: ReactNode }) {
  const [said, setSaid] = useState({ message: '', count: 0 });
  const announce = useCallback(
    (message: string) => setSaid((last) => ({ message, count: last.count + 1 })),
    [],
  );
  return (
    <AnnounceContext value={announce}>
      {props.children}
      <div role="status" className="sr-only" data-testid="applicant-announcer">
        <span key={said.count}>{said.message}</span>
      </div>
    </AnnounceContext>
  );
}

/** Reads a message out through the flow's status region. */
export function useAnnounce(): (message: string) => void {
  return useContext(AnnounceContext);
}

/**
 * Reads `message` out each time it changes. What it was when the screen appeared is not news, as
 * after a reload. Null, or the component leaving the screen, empties the region, so nothing out of
 * date waits there for someone reading the page through.
 */
export function useAnnounceChange(message: string | null): void {
  const announce = useAnnounce();
  const seen = useRef(message);
  useEffect(() => {
    if (message !== seen.current) announce(message ?? '');
    seen.current = message;
  }, [message, announce]);
  useEffect(() => () => announce(''), [announce]);
}
