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
  // Every request gets a number. A response applies unless a newer one already did, so a slow answer is never thrown
  // away just because a newer request went out while it was on its way; `gen` ends it when the path changes or the page leaves.
  const sent = useRef(0);
  const applied = useRef(0);
  const gen = useRef(0);
  const inFlight = useRef(0);

  const load = useCallback(async (poll = false) => {
    if (!path) return;
    // A poll does not pile on top of a request that has not come back yet.
    if (poll && inFlight.current > 0) return;
    const mine = ++sent.current;
    const g = gen.current;
    const current = () => g === gen.current && mine > applied.current;
    inFlight.current++;
    try {
      const res = await fetch(path, { headers: { accept: 'application/json' } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `request failed (${res.status})`);
      if (!current()) return;
      applied.current = mine;
      setData(body as T);
      setError(null);
      setLoading(false);
    } catch (e) {
      if (!current()) return;
      // fetch() rejects with a TypeError when the server cannot be reached at all.
      setError(e instanceof TypeError ? "Can't reach the deck. Check that bin/fm-deck.sh status shows it running." : e instanceof Error ? e.message : String(e));
      setLoading(false);
    } finally {
      if (g === gen.current) inFlight.current--;
    }
  }, [path]);

  useEffect(() => {
    setData(null);
    setError(null);
    setLoading(!!path);
    applied.current = 0;
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load(true);
    }, intervalMs);
    const onVisible = () => document.visibilityState === 'visible' && void load(true);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      gen.current++;
      inFlight.current = 0;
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
