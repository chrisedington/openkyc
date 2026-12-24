import { useCallback, useEffect, useRef, useState } from 'react';

/** One page from an endpoint that pages by cursor. */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

interface Loaded<T> extends Page<T> {
  ok: true;
  /** How many pages are loaded: only the first refreshes itself. */
  pages: number;
}
type Outcome<T> = Loaded<T> | { ok: false };

/**
 * A list read a page at a time. `key` names what is asked for (the filters and search): when it
 * changes, the first page loads again, and the last results stay on screen, `refreshing`, until it
 * lands. A page that lands after the key changed is dropped, so one search's rows never join
 * another's.
 */
export function usePagedList<T>(key: string, fetchPage: (cursor?: string) => Promise<Page<T>>) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; outcome: Outcome<T> } | null>(null);
  const [more, setMore] = useState<{ key: string; state: 'loading' | 'failed' } | null>(null);
  const fullKey = `${key}|${attempt}`;
  // The next page is asked for with the first page's cursor, so the first page stays as it is until
  // the next one lands: a refresh in between would put rows of two different moments in one list.
  const paging = useRef(0);

  useEffect(() => {
    let active = true;
    fetchPage().then(
      (page) => {
        if (active) setResult({ key: fullKey, outcome: { ok: true, ...page, pages: 1 } });
      },
      () => {
        if (active) setResult({ key: fullKey, outcome: { ok: false } });
      },
    );
    return () => {
      active = false;
    };
  }, [fetchPage, fullKey]);

  /** The answer for what is asked now; null while it loads. */
  const current = result?.key === fullKey ? result.outcome : null;
  /** The rows on screen: the current answer's, or the last one's while a new one loads. */
  const shown = result?.outcome.ok ? result.outcome : null;
  const refreshing = shown !== null && result?.key !== fullKey;
  const moreState = more?.key === fullKey ? more.state : 'idle';

  const loadMore = async () => {
    const cursor = current?.ok ? current.nextCursor : null;
    if (!cursor || moreState === 'loading') return;
    const startedKey = fullKey;
    setMore({ key: startedKey, state: 'loading' });
    paging.current += 1;
    try {
      const page = await fetchPage(cursor);
      setResult((prev) =>
        prev?.key === startedKey && prev.outcome.ok
          ? {
              key: startedKey,
              outcome: {
                ok: true,
                items: [...prev.outcome.items, ...page.items],
                nextCursor: page.nextCursor,
                pages: prev.outcome.pages + 1,
              },
            }
          : prev,
      );
      setMore(null);
    } catch {
      setMore({ key: startedKey, state: 'failed' });
    } finally {
      paging.current -= 1;
    }
  };

  /** Loads the first page again: after an error, or once something was added. */
  const reload = () => setAttempt((n) => n + 1);

  /** Changes the loaded rows where they stand, so whoever is paging keeps their place. */
  const update = (change: (items: T[]) => T[]) =>
    setResult((prev) =>
      prev?.outcome.ok
        ? { key: prev.key, outcome: { ...prev.outcome, items: change(prev.outcome.items) } }
        : prev,
    );

  /**
   * Fetches the first page again in place, unless more pages are loaded or being loaded, or the
   * ask changed.
   */
  const refreshFirstPage = useCallback(() => {
    if (paging.current > 0) return;
    fetchPage().then(
      (page) =>
        setResult((prev) =>
          paging.current === 0 && prev?.key === fullKey && prev.outcome.ok && prev.outcome.pages === 1
            ? { key: fullKey, outcome: { ok: true, ...page, pages: 1 } }
            : prev,
        ),
      () => undefined,
    );
  }, [fetchPage, fullKey]);

  return { current, shown, refreshing, more: moreState, loadMore, reload, update, refreshFirstPage };
}
