import { useCallback, useEffect, useState } from 'react';

const SHOWN_MS = 1600;

export interface CopyResult {
  /** Which of the things on the screen was copied. */
  id: string;
  ok: boolean;
}

/** Copies text and remembers, for a moment, what was copied or that the browser refused. */
export function useCopy() {
  const [copied, setCopied] = useState<CopyResult | null>(null);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = useCallback(async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied({ id, ok: true });
    } catch {
      setCopied({ id, ok: false });
    }
  }, []);

  return { copied, copy };
}
