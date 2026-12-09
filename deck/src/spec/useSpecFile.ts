// One editable spec file shared between the captain's browser and the agent's disk edits.
// The text shown is the captain's draft while they are typing, else whatever the server has.
// A draft saves on a short pause, naming the hash it started from; if the agent changed the
// file meanwhile the draft is held back (`conflict`) and the captain chooses a side.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SpecFileName } from '../lib/types';

const SAVE_AFTER_MS = 700;

export interface SpecFile {
  text: string;
  dirty: boolean; // typed here and not yet on the server
  conflict: boolean; // the agent changed the file while the draft was open
  error: string | null;
  edit: (text: string) => void;
  takeTheirs: () => void;
  keepMine: () => void;
}

export function useSpecFile(id: string, name: SpecFileName, server: { content: string; hash: string } | undefined, onSaved: () => void): SpecFile {
  const [draft, setDraft] = useState<string | null>(null);
  const [base, setBase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const live = useRef({ draft, base, server, onSaved });
  live.current = { draft, base, server, onSaved };

  const conflict = draft !== null && !!server && server.hash !== base && server.content !== draft;
  const dirty = draft !== null && server?.content !== draft;

  const save = useCallback(async () => {
    const { draft: text, base: baseHash, server: s } = live.current;
    if (text === null || !s || s.hash !== baseHash) return;
    try {
      const res = await fetch(`/api/specs/${encodeURIComponent(id)}/files/${name}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: text, baseHash }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `save failed (${res.status})`);
      setBase(body.hash);
      setError(null);
      live.current.onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [id, name]);

  // Once the server holds exactly the draft, the draft has done its job: follow the server again.
  useEffect(() => {
    if (draft !== null && server?.content === draft) setDraft(null);
  }, [draft, server?.content]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const schedule = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), SAVE_AFTER_MS);
  };
  return {
    text: draft ?? server?.content ?? '',
    dirty,
    conflict,
    error,
    edit: (text) => {
      if (draft === null && server) setBase(server.hash);
      setDraft(text);
      schedule();
    },
    takeTheirs: () => {
      clearTimeout(timer.current);
      setDraft(null);
      setError(null);
    },
    keepMine: () => {
      if (server) setBase(server.hash);
      setError(null);
      // The base only updates on the next render, so save from there.
      setTimeout(() => void save(), 0);
    },
  };
}
