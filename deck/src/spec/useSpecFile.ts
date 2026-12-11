// One editable spec file shared between the captain's browser and the agent's disk edits.
// The text shown is the captain's draft while they are typing, else whatever the server has.
// A draft saves on a short pause through a queue (saver.ts) that sends one save at a time, naming
// the hash the last one returned; if the agent changed the file meanwhile the draft is held back
// (`conflict`) and the captain chooses a side. Leaving the page saves what is pending first.
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { guardLeaving } from '../lib/navigate';
import { createSaver } from './saver';

export interface SpecFile {
  text: string;
  dirty: boolean; // typed here and not yet on the server
  conflict: boolean; // the agent changed the file while the draft was open
  error: string | null;
  edit: (text: string) => void;
  takeTheirs: () => void;
  keepMine: () => void;
}

export function useSpecFile(id: string, name: string, server: { content: string; hash: string } | undefined, onSaved: () => void): SpecFile {
  const [draft, setDraft] = useState<string | null>(null);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const live = useRef({ server, onSaved });
  live.current = { server, onSaved };
  const saver = useMemo(
    () =>
      createSaver(async (content, baseHash) => {
        const res = await fetch(`/api/specs/${encodeURIComponent(id)}/files/${name}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ content, baseHash }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(new Error(body.error ?? `save failed (${res.status})`), { status: res.status });
        live.current.onSaved();
        return body;
      }, rerender),
    [id, name],
  );

  // Leaving the page (or the file changing) saves the pending draft. A draft that cannot be saved (held after a
  // conflict, or after a failed save) asks before leaving in the app; any unsaved draft asks before the tab closes.
  const unsaved = useRef(false);
  const stuck = useRef(false);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (unsaved.current) e.preventDefault();
    };
    addEventListener('beforeunload', warn);
    const unguard = guardLeaving(() => (stuck.current ? `Your edit to ${name} is not saved. Leave and discard it?` : null));
    return () => {
      removeEventListener('beforeunload', warn);
      unguard();
      if (stuck.current) saver.reset();
      else void saver.flush();
    };
  }, [saver, name]);

  // Once the server holds exactly the draft and nothing is still being saved, follow the server again.
  useEffect(() => {
    if (draft !== null && server?.content === draft && !saver.busy) {
      saver.reset();
      setDraft(null);
    }
  });

  const conflict = draft !== null && saver.conflict;
  const dirty = draft !== null && server?.content !== draft;
  unsaved.current = dirty;
  stuck.current = dirty && (saver.conflict || saver.error !== null);

  return {
    text: draft ?? server?.content ?? '',
    dirty,
    conflict,
    error: saver.error,
    edit: (text) => {
      if (!server) return;
      saver.edit(text, server);
      setDraft(text);
    },
    takeTheirs: () => {
      saver.reset();
      setDraft(null);
    },
    keepMine: () => {
      if (server) saver.keepMine(server.hash);
    },
  };
}
