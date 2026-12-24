import { useCallback, useRef, useState } from 'react';
import type { TextModelList, TextModelOption } from '@openkyc/core/browser';
import { apiFetch, ApiError } from '../../lib/api.ts';

// Answers whose message says what to do; anything else gets the general one below.
const SAID_BY_SERVER = new Set(['models_unavailable', 'models_off', 'models_not_offered']);

export type ModelListState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; models: TextModelOption[] }
  | { status: 'error'; message: string };

export interface ModelList {
  state: ModelListState;
  /** Reads the list the first time something needs it; later calls change nothing. */
  load: () => void;
  /** Reads it again after it failed. */
  retry: () => void;
}

/**
 * The models one provider offers, read when a picker is first used or the recommended setup is
 * filled in, and shared by every picker in the row.
 */
export function useModelList(provider: string, providerLabel: string): ModelList {
  const [state, setState] = useState<ModelListState>({ status: 'idle' });
  const asked = useRef(false);
  // Each read takes the next number and only the newest may answer, so a slow first read cannot
  // put its failure over the list a later try brought.
  const latest = useRef(0);
  const read = useCallback(() => {
    asked.current = true;
    const request = ++latest.current;
    setState({ status: 'loading' });
    apiFetch<TextModelList>(`/api/v1/providers/${encodeURIComponent(provider)}/models`).then(
      (list) => {
        if (request === latest.current) setState({ status: 'ready', models: list.models });
      },
      (error: unknown) => {
        if (request !== latest.current) return;
        setState({
          status: 'error',
          message:
            error instanceof ApiError && SAID_BY_SERVER.has(error.code)
              ? error.message
              : `${providerLabel}'s list of models did not load. Type a model id instead.`,
        });
      },
    );
  }, [provider, providerLabel]);
  const load = useCallback(() => {
    if (!asked.current) read();
  }, [read]);
  return { state, load, retry: read };
}
