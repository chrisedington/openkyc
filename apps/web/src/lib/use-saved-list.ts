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
  // Each request takes the next number; only the latest may set state. Cleanup moves the number on
  // too, so a request started before it (as StrictMode's double setup does) can never land.
  const latest = useRef(0);

  const fetchList = useCallback(() => {
    const request = ++latest.current;
    return apiFetch<R>(path)
      .then((response) => {
        if (request !== latest.current) return;
        setList(pick(response));
        setLoad('ready');
      })
      .catch(() => {
        if (request === latest.current) setLoad('failed');
      });
  }, [path, pick]);

  useEffect(() => {
    void fetchList();
    return () => {
      latest.current += 1;
    };
  }, [fetchList]);

  /** Reads the list again, after it could not be read. */
  const reload = () => {
    setLoad('loading');
    return fetchList();
  };

  /**
   * Reads the list again where it stands, such as on coming back to the tab: another admin may have
   * published a newer version meanwhile. A read that fails keeps what is shown.
   */
  const refresh = useCallback(() => {
    if (load !== 'ready') return;
    const request = ++latest.current;
    apiFetch<R>(path).then(
      (response) => {
        if (request === latest.current) setList(pick(response));
      },
      () => undefined,
    );
  }, [load, path, pick]);

  /** Changes the list in place, after a publish. A refresh still on its way would undo it, so it is dropped. */
  const update = useCallback((change: (rows: T[]) => T[]) => {
    latest.current += 1;
    setList(change);
  }, []);

  return { list, setList: update, load, reload, refresh };
}
