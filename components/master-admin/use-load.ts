"use client";
import { useCallback, useEffect, useState } from "react";

export interface LoadState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
  setData: (v: T) => void;
}

/** Loading / error / success for one async call. `key` changes (or reload()) re-run `fn`. */
export function useLoad<T>(fn: () => Promise<T>, key: string): LoadState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    // Fetch-on-mount pattern: the loading flag must flip when the key changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setError(null);
    fn().then((d) => live && setData(d)).catch((e) => live && setError(e instanceof Error ? e.message : "Something went wrong.")).finally(() => live && setLoading(false));
    return () => { live = false; };
    // `fn` is intentionally not a dependency: callers pass a fresh closure every render; `key` identifies the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, n]);
  const reload = useCallback(() => setN((x) => x + 1), []);
  return { data, loading, error, reload, setData };
}
