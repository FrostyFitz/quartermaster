// Captain-held tasks: is one still open, and record the owner's words that close it.
// Shared by the Review page's answer buttons and the Waiting page's reply and drop.
// The one keyed-answer intake (bin/fm-captain-hold.sh answers) does the recording;
// this is only the channel that feeds it.
import { HttpError, run } from './records.mjs';

const OPEN_TTL_MS = 5_000;
// Lookups made within this window go out as one `open-many` process, so a list costs one lookup however long it is.
const BATCH_MS = 15;
// A command line holds this many task ids at most; a longer list goes out as several batches.
const MAX_BATCH = 200;

export function createHolds({ bin, env, exec = run, ttlMs = OPEN_TTL_MS }) {
  // Is the captain-held task still open? 'open', 'closed', 'gone' (no longer in the backlog, and not archived as answered), else 'unknown'.
  // A value older than ttlMs is still returned at once while a fresh one is fetched, so a slow lookup never blanks a page.
  const cache = new Map(); // task -> { at, value }
  const inflight = new Map(); // task -> Promise<value>, one per task while a lookup is out or queued
  let queued = new Map(); // task -> resolve
  let timer = null;

  async function lookup(tasks) {
    let found = new Map();
    try {
      const out = await exec(bin('fm-captain-hold.sh'), ['open-many', ...tasks], { env, timeout: 20_000 });
      found = new Map(out.split('\n').map((l) => l.split('\t')).filter((p) => p.length === 2));
    } catch {
      /* each task below becomes unknown, or keeps its last known value */
    }
    return new Map(
      tasks.map((t) => {
        const v = found.get(t);
        const known = v === 'open' || v === 'closed' || v === 'gone';
        const value = known ? v : (cache.get(t)?.value ?? 'unknown');
        cache.set(t, { at: known ? Date.now() : 0, value });
        return [t, value];
      }),
    );
  }

  function flush() {
    timer = null;
    const batch = queued;
    queued = new Map();
    const tasks = [...batch.keys()];
    for (let i = 0; i < tasks.length; i += MAX_BATCH) {
      const part = tasks.slice(i, i + MAX_BATCH);
      const done = lookup(part);
      for (const t of part) done.then((values) => batch.get(t)(values.get(t)));
    }
  }

  function fetchFresh(task) {
    if (inflight.has(task)) return inflight.get(task);
    const p = new Promise((resolve) => queued.set(task, resolve));
    inflight.set(task, p);
    p.then(() => inflight.delete(task));
    timer ??= setTimeout(flush, BATCH_MS);
    return p;
  }

  function state(task) {
    const hit = cache.get(task);
    if (hit && Date.now() - hit.at < ttlMs) return Promise.resolve(hit.value);
    const fresh = fetchFresh(task);
    return hit && hit.value !== 'unknown' ? Promise.resolve(hit.value) : fresh; // stale but known: answer now, the refresh lands in the cache
  }

  /**
   * Answer the hold on `task` with `answer` (one line). `mode` 'release' lifts the hold; otherwise the task is closed,
   * unless it is In flight, when only the hold is lifted so running work is never marked done.
   * Returns the answered hold's identity. Throws 409/502 when it is not recorded.
   */
  async function record({ task, answer, label, mode, source }) {
    cache.delete(task);
    // Succeeds only for an open captain hold, printing what tells it from earlier holds on the same task.
    let hold;
    try {
      hold = (await exec(bin('fm-captain-hold.sh'), ['open', task, '--identity'], { env, timeout: 20_000 })).trim();
    } catch {
      throw new HttpError(409, 'this decision is no longer open');
    }
    const line = [task, answer, label, mode === 'release' ? 'release' : 'release-started'].join('\t');
    let out;
    try {
      out = await exec(bin('fm-captain-hold.sh'), ['answers', '--any-origin', '--source', source], { env, input: line + '\n', timeout: 60_000 });
    } catch (e) {
      throw new HttpError(502, `answer not recorded: ${(e.stdout || e.message).trim().slice(0, 300)}`);
    }
    cache.delete(task);
    if (!out.includes(`closed: ${task}`)) throw new HttpError(409, `answer not recorded: ${out.trim().slice(0, 300)}`);
    return hold;
  }

  /** A hold was closed outside this process (bin/fm-spec.sh approve|settle): drop what was cached about it. */
  const forget = (task) => cache.delete(task);

  return { state, record, forget };
}
