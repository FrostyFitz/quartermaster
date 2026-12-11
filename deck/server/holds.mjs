// Captain-held tasks: is one still open, and record the owner's words that close it.
// Shared by the Review page's answer buttons and the Waiting page's reply and drop.
// The one keyed-answer intake (bin/fm-captain-hold.sh answers) does the recording;
// this is only the channel that feeds it.
import { HttpError, run } from './records.mjs';

const OPEN_TTL_MS = 5_000;
// A list asks about every item's decisions at once; this many lookup processes at a time keeps that quick without a spawn storm.
const MAX_LOOKUPS = 8;

export function createHolds({ bin, env, exec = run }) {
  // Is the captain-held task still open? 0 open, 1 closed, 3 gone, else unknown.
  const openCache = new Map();
  let running = 0;
  const waiting = [];
  async function lookup(task) {
    if (running >= MAX_LOOKUPS) await new Promise((go) => waiting.push(go));
    running += 1;
    try {
      return await exec(bin('fm-captain-hold.sh'), ['open', task, '--distinguish-absent'], { env, timeout: 20_000 });
    } finally {
      running -= 1;
      waiting.shift()?.();
    }
  }
  function state(task) {
    const hit = openCache.get(task);
    if (hit && Date.now() - hit.at < OPEN_TTL_MS) return hit.p;
    const p = lookup(task)
      .then(() => 'open')
      .catch((e) => (e.code === 1 ? 'closed' : e.code === 3 ? 'gone' : 'unknown'));
    openCache.set(task, { at: Date.now(), p });
    return p;
  }

  /** Close `task` with `answer` (one line); `mode` is 'done' or 'release'. Throws 409/502 when it is not recorded. */
  async function record({ task, answer, label, mode = 'done', source }) {
    if ((await state(task)) !== 'open') {
      openCache.delete(task);
      throw new HttpError(409, 'this decision is no longer open');
    }
    const line = [task, answer, label, mode === 'release' ? 'release' : 'done'].join('\t');
    let out;
    try {
      out = await exec(bin('fm-captain-hold.sh'), ['answers', '--any-origin', '--source', source], { env, input: line + '\n', timeout: 60_000 });
    } catch (e) {
      throw new HttpError(502, `answer not recorded: ${(e.stdout || e.message).trim().slice(0, 300)}`);
    }
    openCache.delete(task);
    if (!out.includes(`closed: ${task}`)) throw new HttpError(409, `answer not recorded: ${out.trim().slice(0, 300)}`);
  }

  return { state, record };
}
