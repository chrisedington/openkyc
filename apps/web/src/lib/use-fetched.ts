import { useReloadable } from './use-reloadable.ts';

export type Fetched<T> = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; data: T };

/** What a page reads once from `path`, as one of three states, with `retry` to read it again. */
export function useFetched<T>(path: string): { state: Fetched<T>; retry: () => void } {
  const { data, failed, reload } = useReloadable<T>(path);
  if (data !== null) return { state: { status: 'ready', data }, retry: reload };
  return { state: { status: failed ? 'failed' : 'loading' }, retry: reload };
}
