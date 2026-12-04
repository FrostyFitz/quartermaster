// Captain-held tasks: is one still open, and record the owner's words that close it.
// Shared by the Review page's answer buttons and the Waiting page's reply and drop.
// The one keyed-answer intake (bin/fm-captain-hold.sh answers) does the recording;
// this is only the channel that feeds it.
import { HttpError, run } from './records.mjs';

const OPEN_TTL_MS = 5_000;

export function createHolds({ bin, env, exec = run }) {
  // Is the captain-held task still open? 0 open, 1 closed, 3 gone, else unknown.
  const openCache = new Map();
  function state(task) {
    const hit = openCache.get(task);
    if (hit && Date.now() - hit.at < OPEN_TTL_MS) return hit.p;
    const p = exec(bin('fm-captain-hold.sh'), ['open', task, '--distinguish-absent'], { env, timeout: 20_000 })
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
