import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, ApiError } from '../../lib/api.ts';
import type { ActiveApplicantPayload, ApplicantPayload } from './flow.ts';

/** `missing`: the link names no verification. `failed`: it could not be asked, which is not the same. */
export type LoadState = 'loading' | 'ready' | 'missing' | 'failed';

/** A dropped request on a phone usually works a moment later: ask again before saying anything. */
const RETRY_WAITS_MS = [600, 1_800];

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Asks the server for the flow, again after a pause if it could not be reached. `gone`: no such link. */
async function askServer(
  token: string,
  wanted: () => boolean,
): Promise<{ flow: ApplicantPayload } | { gone: boolean }> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return { flow: await apiFetch<ApplicantPayload>(`/api/applicant/${token}`) };
    } catch (error) {
      const gone = error instanceof ApiError && error.status === 404;
      const waitMs = RETRY_WAITS_MS[attempt];
      if (gone || waitMs === undefined || !wanted()) return { gone };
      await wait(waitMs);
    }
  }
}

/**
 * The flow as the server has it, and the one way to ask for it again. A refresh that fails is
 * retried, then reported as `stale` with nothing thrown, so no caller leaves a rejection unhandled
 * and the page can offer another try. Answers that arrive out of order never replace a newer one.
 */
export function useApplicantFlow(token: string | undefined, onFirstLoad: (flow: ApplicantPayload) => void) {
  const [flow, setFlow] = useState<ApplicantPayload | null>(null);
  const [load, setLoad] = useState<LoadState>('loading');
  const [stale, setStale] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const newest = useRef(0);
  const shown = useRef(true);
  const loaded = useRef(onFirstLoad);
  useEffect(() => {
    loaded.current = onFirstLoad;
  });

  const ask = useCallback(
    (first: boolean): Promise<ApplicantPayload | null> => {
      if (!token) return Promise.resolve(null);
      const mine = ++newest.current;
      const current = () => shown.current && mine === newest.current;
      return askServer(token, current).then((asked) => {
        const answer = 'flow' in asked ? asked.flow : null;
        if (!current()) return answer;
        setRefreshing(false);
        if (answer) {
          setFlow(answer);
          setLoad('ready');
          setStale(false);
          if (first) loaded.current(answer);
        } else if ('gone' in asked && asked.gone) {
          setFlow(null);
          setLoad('missing');
        } else if (first) setLoad('failed');
        else setStale(true);
        return answer;
      });
    },
    [token],
  );

  useEffect(() => {
    shown.current = true;
    void ask(true);
    return () => {
      shown.current = false;
    };
  }, [ask]);

  /** Asks again; resolves with the flow, or null when it could not be asked (`stale` says so). */
  const refresh = useCallback(() => {
    setRefreshing(true);
    return ask(false);
  }, [ask]);
  /** Starts over after a first load that failed. */
  const reload = useCallback(() => {
    setLoad('loading');
    void ask(true);
  }, [ask]);

  /**
   * Records what the server has just confirmed in another answer, such as an upload it stored,
   * so the step can go on even if the refresh that follows is slow or fails.
   */
  const note = useCallback((change: (flow: ActiveApplicantPayload) => ActiveApplicantPayload) => {
    setFlow((current) => (current?.state === 'awaiting_applicant' ? change(current) : current));
  }, []);

  return { flow, load, stale, refreshing, refresh, reload, note };
}
