import { useCallback, useEffect, useRef, useState } from 'react';

export interface Resource<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  refresh: () => void;
}

/** Fetch JSON now and then every `intervalMs` while the tab is visible. */
export function useResource<T>(path: string | null, intervalMs = 10_000): Resource<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Bumped by every load and on cleanup, so only the newest request may apply its result.
  const latest = useRef(0);

  const load = useCallback(async () => {
    if (!path) return;
    const mine = ++latest.current;
    const current = () => mine === latest.current;
    try {
      const res = await fetch(path, { headers: { accept: 'application/json' } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `request failed (${res.status})`);
      if (!current()) return;
      setData(body as T);
      setError(null);
    } catch (e) {
      if (!current()) return;
      // fetch() rejects with a TypeError when the server cannot be reached at all.
      setError(e instanceof TypeError ? "Can't reach the deck. Check that bin/fm-deck.sh status shows it running." : e instanceof Error ? e.message : String(e));
    } finally {
      if (current()) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    setData(null);
    setError(null);
    setLoading(!!path);
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, intervalMs);
    const onVisible = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      latest.current++;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load, intervalMs]);

  return { data, error, loading, refresh: () => void load() };
}

export async function postJson<T>(path: string, body: unknown, method: 'POST' | 'PUT' = 'POST'): Promise<T> {
  const res = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error ?? `request failed (${res.status})`);
  return out as T;
}
