import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';

/**
 * A search box whose search lives in the address, so a reload, a shared link and Back all keep it.
 * `text` is what the box shows as it is typed; `search` is what to ask the server for, which follows
 * once typing pauses. The address is replaced, not added to, so Back leaves the page rather than
 * undoing the search a letter at a time. When the address changes from outside, as a link to the
 * same page does, the box follows it.
 */
export function useUrlSearch(param = 'q', pauseMs = 250) {
  const [params, setParams] = useSearchParams();
  const search = params.get(param) ?? '';
  // What is being typed, when it differs from the address: the address holds the text trimmed.
  const [draft, setDraft] = useState<string | null>(null);
  const [seen, setSeen] = useState(search);
  if (seen !== search) {
    setSeen(search);
    if (draft !== null && draft.trim() !== search) setDraft(null);
  }

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  // The setter reads the address as it was when it was made, and the write below runs after a
  // pause: it uses the newest one, so a filter chosen during the pause is not written away.
  const latest = useRef(setParams);
  useEffect(() => {
    latest.current = setParams;
  });
  const write = (value: string) =>
    latest.current(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(param, value);
        else next.delete(param);
        return next;
      },
      { replace: true },
    );

  const setText = (value: string) => {
    setDraft(value);
    clearTimeout(timer.current);
    // Clearing the box shows everything at once; there is nothing to wait for.
    if (value.trim() === '') write('');
    else timer.current = setTimeout(() => write(value.trim()), pauseMs);
  };

  return { text: draft ?? search, search, setText };
}
