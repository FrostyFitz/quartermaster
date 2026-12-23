// The save queue behind one editable spec file, with no React in it so node can test it.
// Edits wait out a short pause, then go to the server one at a time, each naming the hash the
// previous save returned; the newest draft is never dropped until what the server holds is it.
export const SAVE_AFTER_MS = 700;

export interface Saver {
  edit: (text: string, server: { content: string; hash: string }) => void;
  flush: () => Promise<void>; // save the newest draft now (leaving the page)
  keepMine: (hash: string) => void; // retry the held draft against the file's current hash
  reset: () => void; // drop the draft
  readonly busy: boolean; // a save is queued, waiting out its pause, or in flight
  readonly conflict: boolean; // the server refused: the file moved on
  readonly error: string | null;
  acked: Set<string>; // hashes this saver wrote, so a refresh showing one is not the agent's change
}

export function createSaver(put: (content: string, baseHash: string) => Promise<{ hash: string }>, changed: () => void, delay = SAVE_AFTER_MS): Saver {
  let latest: string | null = null; // newest draft text
  let saved: string | null = null; // text the server holds, as far as this saver knows
  let base = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | null = null;
  const s = { conflict: false, error: null as string | null, acked: new Set<string>() };

  const drain = async () => {
    try {
      while (latest !== null && latest !== saved && !s.conflict) {
        const text = latest;
        try {
          const { hash } = await put(text, base);
          base = hash;
          saved = text;
          s.acked.add(hash);
          s.error = null;
        } catch (e) {
          const err = e as { status?: number; message?: string };
          if (err.status === 409) s.conflict = true;
          s.error = err.message ?? String(e);
          return;
        }
        changed();
      }
    } finally {
      changed();
    }
  };
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    running ??= drain().then(() => {
      running = null;
      changed();
    });
    return running;
  };

  return {
    edit(text, server) {
      if (latest === null) {
        base = server.hash;
        saved = server.content;
        s.conflict = false;
      }
      latest = text;
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), delay);
    },
    flush,
    keepMine(hash) {
      base = hash;
      s.conflict = false;
      s.error = null;
      void flush();
    },
    reset() {
      clearTimeout(timer);
      timer = undefined;
      latest = saved = null;
      s.conflict = false;
      s.error = null;
    },
    get busy() {
      return timer !== undefined || running !== null;
    },
    get conflict() {
      return s.conflict;
    },
    get error() {
      return s.error;
    },
    acked: s.acked,
  };
}

/** The confirm text for leaving while the draft is not on the server yet (waiting, saving, or held); null when nothing is at risk. */
export const leaveWarning = (name: string, dirty: boolean) => (dirty ? `Your edit to ${name} is not saved. Leave and discard it?` : null);
