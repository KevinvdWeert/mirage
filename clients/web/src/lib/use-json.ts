"use client";

import { useCallback, useEffect, useState } from "react";

/** Read JSON from our own server, again every `every` milliseconds when given. */
export function useJson<T>(url: string, every?: number): { data: T | null; error: string | null; reload: () => void } {
  const [result, setResult] = useState<{ url: string; data: T | null; error: string | null }>({ url, data: null, error: null });
  const [round, setRound] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    const load = async () => {
      try {
        const response = await fetch(url, { signal: abort.signal });
        const body = await response.json().catch(() => null) as (T & { error?: string }) | null;
        if (!response.ok || body === null) throw new Error(body?.error ?? "This could not be loaded.");
        setResult({ url, data: body, error: null });
      } catch (cause) {
        // Keep what is shown when a refresh fails.
        if (!abort.signal.aborted) setResult((current) => ({ url, data: current.url === url ? current.data : null, error: cause instanceof Error ? cause.message : "This could not be loaded." }));
      }
    };
    void load();
    const timer = every ? setInterval(() => void load(), every) : undefined;
    return () => { abort.abort(); clearInterval(timer); };
  }, [url, every, round]);
  const reload = useCallback(() => setRound((value) => value + 1), []);
  return result.url === url ? { data: result.data, error: result.error, reload } : { data: null, error: null, reload };
}
