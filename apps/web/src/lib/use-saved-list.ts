import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from './api.ts';

export type SavedListLoad = 'loading' | 'failed' | 'ready';

/**
 * The saved versions an editor works from, read from `path`, and whether they have loaded. An editor
 * waits for `ready`: one shown before then would start from a built-in starter, whose policy or
 * questionnaire this workspace does not have, so publishing it would be refused. `pick` must keep
 * its identity between renders, such as a function declared outside the component.
 */
export function useSavedList<R, T>(path: string, pick: (response: R) => T[]) {
  const [list, setList] = useState<T[]>([]);
  const [load, setLoad] = useState<SavedListLoad>('loading');
  const mounted = useRef(true);

  const fetchList = useCallback(
    () =>
      apiFetch<R>(path)
        .then((response) => {
          if (!mounted.current) return;
          setList(pick(response));
          setLoad('ready');
        })
        .catch(() => {
          if (mounted.current) setLoad('failed');
        }),
    [path, pick],
  );

  useEffect(() => {
    mounted.current = true;
    void fetchList();
    return () => {
      mounted.current = false;
    };
  }, [fetchList]);

  /** Reads the list again, after it could not be read. */
  const reload = () => {
    setLoad('loading');
    return fetchList();
  };

  return { list, setList, load, reload };
}
