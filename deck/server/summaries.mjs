// Three plain lines per worker card (why / what happened / next), built from records that already exist:
// the task's brief, its status events and the snapshot's current state. No model calls, nothing written.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const MAX_LINE = 180;
const clip = (s, n = MAX_LINE) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const plain = (s) => s.replace(/[`*_>#]+/g, '').replace(/\s+/g, ' ').trim();

/** First sentence of the brief's "Captain's intent" section, or null. */
export function whyFromBrief(text) {
  const m = /^##\s+Captain'?s intent\s*\n([\s\S]*?)(?=^#{1,2}\s|(?![\s\S]))/im.exec(text ?? '');
  const body = plain((m?.[1] ?? '').split(/\n\s*\n/).find((p) => p.trim()) ?? '');
  if (!body) return null;
  return clip(/^.*?[.!?](?=\s|$)/.exec(body)?.[0] ?? body);
}

const VERB = {
  working: 'Working',
  done: 'Finished',
  failed: 'Failed',
  blocked: 'Stuck',
  paused: 'Waiting',
  'needs-decision': 'Asked',
  resolved: 'Answered',
};

/** Status lines like `done [at=1] [key=x]: note` -> "Finished: note", oldest first; unknown verbs are skipped. */
export function eventsFromStatus(text, limit = 3) {
  const out = [];
  for (const line of (text ?? '').split('\n')) {
    const m = /^([a-z-]+)((?:\s*\[[^\]]*\])*):\s*(.+)$/.exec(line.trim());
    if (!m || !VERB[m[1]]) continue;
    const note = clip(plain(m[3]), 140);
    const prev = out[out.length - 1];
    if (prev && prev.startsWith(`${VERB[m[1]]}:`)) out.pop(); // a repeated verb replaces its predecessor
    out.push(`${VERB[m[1]]}: ${note}`);
  }
  return out.slice(-limit);
}

/** Ready = the worker's last report is `done` and its current state does not contradict it. */
export const prReady = (w) => Boolean(w.pr) && w.lastEvent?.state === 'done' && !['working', 'failed', 'blocked'].includes(w.state);

/** The badge and the Next line, both from the worker's current state so they always agree. */
export function nextStep(w) {
  if (w.questions?.length) return { badge: 'Waiting on you', tone: 'warn', next: 'Waiting on your answer to its question.' };
  if (prReady(w)) return { badge: 'PR ready', tone: 'ok', next: 'Pull request is ready for you to review and merge.' };
  if (w.state === 'working') return { badge: 'Working', tone: 'accent', next: w.pr ? 'Still working; a pull request is open.' : 'Still working.' };
  if (w.state === 'failed') return { badge: 'Failed', tone: 'danger', next: 'Failed; Quartermaster needs to look at it.' };
  if (w.state === 'blocked') return { badge: 'Stuck', tone: 'danger', next: 'Stuck; waiting for Quartermaster to help.' };
  if (w.state === 'paused' || w.state === 'parked') return { badge: 'Waiting', tone: 'warn', next: 'Waiting on something outside the worker.' };
  if (w.lastEvent?.state === 'done') return { badge: 'Finished', tone: 'ok', next: 'Finished.' };
  return { badge: 'Stopped', tone: 'neutral', next: 'Not running right now.' };
}

const read = (p) => readFile(p, 'utf8').catch(() => '');

export async function workerSummary({ home, w }) {
  const [brief, status] = await Promise.all([read(join(home, 'data', w.id, 'brief.md')), read(join(home, 'state', `${w.id}.status`))]);
  const why = whyFromBrief(brief);
  const { badge, tone, next } = nextStep(w);
  // A Why that only repeats the card title says nothing, so it is left out.
  return { why: why && why.toLowerCase().replace(/[.\s]+$/, '') !== w.title.toLowerCase().replace(/[.\s]+$/, '') ? why : null, happened: eventsFromStatus(status), next, badge, tone };
}
