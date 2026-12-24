// Reads and writes this home's own records through the existing bin tools.
// The deck never parses data/backlog.md or state/ files itself and never invents
// a second task system: the queue is the backlog, the messages are the inbox.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import { ADO_REF, canonicalAdoUrl } from './forge-urls.mjs';
import { createHolds } from './holds.mjs';
import { createDeliverables } from './deliverables.mjs';
import { createReviews } from './reviews.mjs';
import { createSpecs } from './specs.mjs';
import { createTeam } from './team.mjs';
import { careOf } from './care.mjs';
import { prReady, workerSummary } from './summaries.mjs';
import { workerUsage } from './usage.mjs';

const SNAPSHOT_TTL_MS = 15_000; // fm-fleet-snapshot.sh can take several seconds on a busy home
const INBOX_TTL_MS = 3_000;
const MAX_NOTE_CHARS = 4000;
const MAX_ANSWER_CHARS = 500;

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function run(cmd, args, { env = {}, input = '', timeout = 30_000, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      cmd,
      args,
      { cwd, env: { ...process.env, ...env }, timeout, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) return reject(Object.assign(new Error((stderr || err.message).trim().slice(0, 2000)), { code: err.code, stdout }));
        resolve(stdout);
      },
    );
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

const GH_REF = /https:\/\/github\.com\/[^\s/]+\/[^\s/]+\/(?:issues|pull)\/\d+/gi;
/** Lower-cased GitHub and Azure DevOps issue, pull request and work item URLs a backlog record or worker mentions in its title, body or links. */
export function refsOf(r, extra = []) {
  const text = [r?.title, ...(r?.links ?? []), ...(r?.body_lines ?? []), ...extra].filter(Boolean).join('\n');
  return [...new Set([...(text.match(GH_REF) ?? []), ...(text.match(ADO_REF) ?? []).map(canonicalAdoUrl)].map((u) => u.toLowerCase()))];
}

const str = (v) => (typeof v === 'string' && v !== '' ? v : null);

/** Project the snapshot onto the few fields the pages need; never forward paths. */
export function projectFleet(snap) {
  const records = snap.backlog?.records ?? [];
  const card = (r) => ({
    id: r.id,
    title: r.title ?? r.raw ?? r.id,
    repo: str(r.repo),
    kind: str(r.kind),
    since: str(r.since),
    blockedBy: str(r.blocked_by),
    blockedReason: str(r.blocked_reason),
    holdReason: str(r.hold_reason),
    holdUntil: str(r.hold_until),
    holdAgeDays: Number.isFinite(r.hold_age_days) ? r.hold_age_days : null,
    // A spec's approval is given on its Spec page (merge-as-approval for a reviewed spec), never by a quick answer here.
    specId: /^[A-Za-z0-9._-]+-spec-approval$/.test(r.id ?? '') ? r.id.slice(0, -'-spec-approval'.length) : null,
    holdOptions: (Array.isArray(r.hold_options) ? r.hold_options : []).filter((o) => str(o?.label) && str(o?.answer) && !(o.label === 'Approve spec' && /-spec-approval$/.test(r.id ?? ''))).map((o) => ({ label: o.label, answer: o.answer })),
    excerpt: str(r.body_excerpt),
    refs: refsOf(r),
  });

  const queued = records.filter((r) => r.structured && r.state === 'queued');
  const running = records.filter((r) => r.structured && r.state === 'in_flight');
  // Newest first, by when the hold was set (falling back to when the task was added).
  const heldAt = (r) => str(r.hold_set) ?? str(r.since) ?? '';
  // A captain hold waits on the owner whether its work is still queued or already In flight.
  const decisions = [...queued, ...running].filter((r) => r.captain_actionable).sort((a, b) => heldAt(b).localeCompare(heldAt(a))).map(card);
  // Set aside: any other held queued item, and an In flight one whose captain hold (the only kind with a bucket) is not live.
  const deferred = queued.filter((r) => r.hold_reason && !r.captain_actionable).length + running.filter((r) => r.hold_bucket && !r.captain_actionable).length;
  const queue = queued.filter((r) => !r.hold_reason).map(card);

  const generatedMs = Date.parse(snap.generated) || Date.now();
  const workers = (snap.tasks ?? []).map((t) => {
    const last = t.paths?.status_log?.last_event;
    const age = Number.isFinite(last?.age_seconds) ? last.age_seconds : null;
    return {
      id: t.id,
      title: t.backlog?.title ?? t.id,
      repo: str(t.backlog?.repo) ?? str(t.project),
      kind: str(t.kind),
      harness: str(t.harness),
      care: careOf({ kind: str(t.kind), mode: str(t.mode), yolo: str(t.yolo) }),
      state: t.current_state?.state ?? 'unknown',
      detail: str(t.current_state?.detail),
      pr: str(t.pr?.url),
      refs: refsOf(t.backlog, [t.pr?.url]),
      lastEvent: last ? { state: str(last.state), note: str(last.note), at: age === null ? null : new Date(generatedMs - age * 1000).toISOString() } : null,
      questions: (t.hints?.open_decisions ?? []).map((d) => ({ key: d.key ?? null, summary: d.summary ?? '' })),
    };
  });

  const prs = workers
    .filter(prReady)
    .map((w) => ({ id: w.id, title: w.title, repo: w.repo, url: w.pr, care: w.care }));
  // A question Quartermaster already put to the owner as a held decision (id "<task>-<key>") is answered there, with its buttons.
  // A repeated tests approval is held as "<task>-tests-approval-2" and so on, and still carries the "tests-approval" question.
  const heldIds = new Set(decisions.flatMap((d) => [d.id, d.id.replace(/(-tests-approval)-\d+$/, '$1')]));
  // A hold on the worker's own item does not say which question it carries, so all of that worker's wait behind its card.
  const questions = workers
    .filter((w) => !heldIds.has(w.id))
    .flatMap((w) => w.questions.filter((q) => !(q.key && heldIds.has(`${w.id}-${q.key}`))).map((q) => ({ workerId: w.id, workerTitle: w.title, ...q })));

  return {
    generated: snap.generated,
    home: basename(snap.fm_home ?? ''),
    waiting: { decisions, questions, prs, deferred },
    workers,
    queue,
  };
}

export function createRecords({ root, home, exec = run, env: extraEnv = {}, claudeProjects }) {
  const bin = (name) => join(root, 'bin', name);
  const env = { ...extraEnv, FM_HOME: home };

  // The name shown in the top bar: the configured agent name, else the home's folder name.
  let homeName = null;
  async function displayName(fallback) {
    if (homeName === null) {
      try {
        const out = await exec('python3', [join(root, 'bin', 'fm-agent-config-read.py'), join(home, 'config', 'agent.md')], { timeout: 5_000 });
        homeName = /^name\t(.+)$/m.exec(out)?.[1]?.trim() || '';
      } catch {
        homeName = '';
      }
    }
    return homeName || fallback;
  }

  // Stale-while-revalidate: the first call waits, later calls answer from cache.
  let snap = null;
  let snapAt = 0;
  let inflight = null;
  let lastError = null;
  function refresh() {
    inflight ??= exec(bin('fm-fleet-snapshot.sh'), ['--json'], { env, timeout: 60_000 })
      .then(async (out) => {
        const raw = JSON.parse(out);
        const next = projectFleet(raw);
        // Only a worker whose recorded harness is claude has a Claude Code transcript to read.
        await Promise.all(next.workers.map(async (w, i) => {
          const t = raw.tasks?.[i];
          w.summary = await workerSummary({ home, w });
          w.usage = t?.harness === 'claude' ? await workerUsage(t.paths?.worktree?.path, claudeProjects) : null;
        }));
        next.home = await displayName(next.home);
        snap = next;
        snapAt = Date.now();
        lastError = null;
        return snap;
      })
      .catch((e) => {
        lastError = e;
        throw e;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  }
  // A decision that backs a review's questions carries that review's id, so the Waiting page can show the
  // questions instead of whole-task buttons.
  async function withReviews(f) {
    const backing = await reviews.holdMap().catch(() => new Map());
    return { ...f, waiting: { ...f.waiting, decisions: f.waiting.decisions.map((d) => ({ ...d, review: backing.get(d.id) ?? null })) } };
  }
  async function fleet() {
    if (!snap) return withReviews(await refresh());
    if (Date.now() - snapAt > SNAPSHOT_TTL_MS) refresh().catch(() => {});
    return withReviews({ ...snap, stale: lastError ? lastError.message : null });
  }

  const shapeReceipts = (raw) => ({ generated: raw.generated, pending: raw.pending ?? [], handled: raw.handled ?? [], replies: raw.replies ?? [] });
  let inbox = null;
  let inboxAt = 0;
  // `fresh` skips the cache; `all` also lifts the default bounds, for a caller that must find a specific older note's reply.
  async function receipts({ fresh = false, all = false } = {}) {
    if (all) return shapeReceipts(JSON.parse(await exec(bin('fm-inbox.sh'), ['receipts', '--all-pending', '--all-handled'], { env, timeout: 15_000 })));
    if (!fresh && inbox && Date.now() - inboxAt < INBOX_TTL_MS) return inbox;
    const raw = JSON.parse(await exec(bin('fm-inbox.sh'), ['receipts'], { env, timeout: 15_000 }));
    inbox = shapeReceipts(raw);
    inboxAt = Date.now();
    return inbox;
  }

  async function sendNote(text, requestId) {
    text = typeof text === 'string' ? text.trim() : '';
    if (!text || text.length > MAX_NOTE_CHARS) throw new HttpError(400, `message must be 1-${MAX_NOTE_CHARS} characters`);
    const args = ['note', '--json'];
    if (requestId !== undefined) {
      if (typeof requestId !== 'string' || !/^[A-Za-z0-9._-]{1,80}$/.test(requestId)) throw new HttpError(400, 'invalid requestId');
      args.push('--request-id', requestId);
    }
    args.push('-');
    let raw;
    try {
      raw = await exec(bin('fm-inbox.sh'), args, { env, input: text, timeout: 15_000 });
    } catch (e) {
      // Exit 3 means saved but not yet announced: the note is durable, so report it as sent.
      if (e.code !== 3 || !e.stdout) throw new HttpError(502, `message not sent: ${e.message}`);
      raw = e.stdout;
    }
    let out;
    try {
      out = JSON.parse(raw);
    } catch {
      throw new HttpError(502, 'message not sent: unreadable reply from the inbox');
    }
    inboxAt = 0;
    return { id: out.id, outcome: out.outcome };
  }

  const holds = createHolds({ bin, env, exec });

  // Tell Quartermaster an owner's decision was recorded, so it acts on it; the deck never spawns or types into workers.
  // The request id names the hold answered (the task alone when the caller recorded none), so a replay is one note
  // and a later question on the same task is another; a failed note leaves the recorded answer standing.
  async function notifyDecision({ task, hold, label, answer, from }) {
    const requestId = hold === undefined
      ? `decision-${task}`.slice(0, 80)
      : `${`decision-${task}`.slice(0, 63)}-${createHash('sha256').update(`${task}\n${hold}`).digest('hex').slice(0, 16)}`;
    const text = [
      `The owner answered the decision held on backlog item ${task} from ${from}, and the answer is recorded; act on it (start the work it unblocks; if the item is In flight, relay the answer to the worker waiting on it).`,
      `Option or reply: ${label}`,
      `Recorded answer: ${answer}`,
    ].join('\n');
    const note = await sendNote(text, requestId).then(() => ({}), () => ({ notified: false, warning: 'Your answer is recorded, but Quartermaster could not be notified; ask it to act on it.' }));
    await refresh().catch(() => {}); // so the Waiting page's next read no longer lists the closed decision
    return note;
  }
  const reviews = createReviews({ home, env, sendNote, receipts, holds, notifyDecision });
  const specs = createSpecs({ home, env, liveEnv: () => ({ ...extraEnv, FM_HOME: home }), exec, bin, sendNote, holds, notifyDecision });

  const team = createTeam({ env, liveEnv: () => ({ ...extraEnv, FM_HOME: home }), exec, repos: specs.repos });

  // Reply to a decision held for the owner, or drop it: either way the words answer the hold (holds.record says what closes).
  async function answerDecision(task, text, drop, option) {
    if (typeof task !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(task)) throw new HttpError(400, 'unknown decision');
    // The intake keeps one line of up to 512 characters, so say so rather than cut the words short.
    let chosen = null;
    if (option === 'Approve spec' && !drop && /-spec-approval$/.test(task)) throw new HttpError(409, 'approve a spec on its Spec page, where its review is read and merged');
    if (typeof option === 'string' && !drop) {
      // The answer words come from the hold's own stored options, never from the browser.
      const decision = (await fleet()).waiting.decisions.find((d) => d.id === task);
      // One button must never close a held task that carries several questions; they are answered one by one.
      if (decision?.review) throw new HttpError(400, 'this decision has several questions; answer them one by one');
      chosen = decision?.holdOptions.find((o) => o.label === option);
      if (!chosen) throw new HttpError(400, 'unknown option for this decision');
    }
    const answer = drop ? 'Drop this; no longer needed.' : chosen ? chosen.answer : typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
    if (!answer || answer.length > MAX_ANSWER_CHARS) throw new HttpError(400, `the reply must be 1-${MAX_ANSWER_CHARS} characters`);
    const label = drop ? 'Dropped' : chosen ? `Chose “${chosen.label}”` : 'Replied';
    const hold = await holds.record({ task, answer, label, source: 'the Quartermaster deck, Waiting on you' });
    const note = await notifyDecision({ task, hold, label, answer, from: 'the deck\'s Waiting on you page' });
    await refresh().catch(() => {}); // so the page's next read no longer lists the closed decision
    return { ok: true, answer, ...note };
  }
  const deliverables = createDeliverables({ home, env });
  return { fleet, receipts, sendNote, refresh, reviews, specs, team, deliverables, answerDecision };
}
