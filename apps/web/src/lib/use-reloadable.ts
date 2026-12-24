import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from './api.ts';

/**
 * A list a card reads, and reads again after each change to it. What was read last stays on screen
 * while the next read is on its way, so a row does not blink out and back; `failed` is true once a
 * read fails, until the next one starts. `update` applies a change the server has already made, so
 * the row goes at once and does not wait on the next read. With no `path` nothing is read.
 */
export function useReloadable<T>(path: string | null): {
  data: T | null;
  failed: boolean;
  reload: () => void;
  update: (change: (data: T) => T) => void;
} {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  // Each read has a name, so a later read of the same path is a new one to the effect below.
  const read = path === null ? null : `${path}|${version}`;

  useEffect(() => {
    if (path === null || read === null) return;
    let active = true;
    apiFetch<T>(path).then(
      (next) => {
        if (active) setData(next);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [path, read]);

  const reload = useCallback(() => {
    setFailed(false);
    setVersion((v) => v + 1);
  }, []);

  const update = useCallback(
    (change: (data: T) => T) => {
      setData((held) => (held === null ? held : change(held)));
      reload();
    },
    [reload],
  );

  return { data, failed, reload, update };
}
