// Review items: the reports, plans and write-ups Quartermaster publishes for the captain
// (bin/fm-review-publish.sh writes them; docs/reviews.md owns the format).
//
// The deck reads review.json and its attachments as they sit under <data>/reviews/<id>/.
// The only thing it writes there is responses.json, a record of what the captain did in
// this item: the questions they asked (with Quartermaster's reply, copied in once it
// arrives so the thread stays with the item) and which decision button they pressed.
// A question is a real inbox note and a decision is a real captain-hold answer; this
// file never replaces either, it only lets the page show them in place.
import { readdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';
import { HttpError, run } from './records.mjs';

const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
const SEVERITY_RANK = { high: 0, medium: 1, low: 2 };
const OPEN_TTL_MS = 5_000;
const MAX_QUOTE = 1500;
const MAX_QUESTION = 1500;

const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));

export function createReviews({ home, bin, env, exec = run, sendNote, receipts }) {
  const dataDir = env.FM_DATA_OVERRIDE ?? process.env.FM_DATA_OVERRIDE ?? join(home, 'data');
  const root = join(dataDir, 'reviews');

  function checkId(id) {
    if (typeof id !== 'string' || !ID.test(id)) throw new HttpError(404, 'no such review');
    return id;
  }

  async function load(id) {
    checkId(id);
    let item;
    try {
      item = await readJson(join(root, id, 'review.json'));
    } catch (e) {
      if (e.code === 'ENOENT') throw new HttpError(404, 'no such review');
      throw new HttpError(500, 'this review item is unreadable');
    }
    if (item?.schema !== 'qm-review.v1' || item.id !== id) throw new HttpError(500, 'this review item is not a v1 review');
    return item;
  }

  // responses.json is read-modify-write from this one process, so writes are chained.
  let writeChain = Promise.resolve();
  async function readResponses(id) {
    try {
      const r = await readJson(join(root, id, 'responses.json'));
      return { threads: Array.isArray(r.threads) ? r.threads : [], answers: r.answers && typeof r.answers === 'object' ? r.answers : {} };
    } catch {
      return { threads: [], answers: {} };
    }
  }
  function updateResponses(id, change) {
    const next = writeChain.then(async () => {
      const r = await readResponses(id);
      const out = (await change(r)) ?? r;
      const file = join(root, id, 'responses.json');
      await writeFile(`${file}.tmp`, JSON.stringify(out, null, 2) + '\n');
      await rename(`${file}.tmp`, file);
      return out;
    });
    writeChain = next.catch(() => {});
    return next;
  }

  // Is the captain-held task behind a decision still open? 0 open, 1 closed, 3 gone, else unknown.
  const openCache = new Map();
  function holdState(task) {
    const hit = openCache.get(task);
    if (hit && Date.now() - hit.at < OPEN_TTL_MS) return hit.p;
    const p = exec(bin('fm-captain-hold.sh'), ['open', task, '--distinguish-absent'], { env, timeout: 20_000 })
      .then(() => 'open')
      .catch((e) => (e.code === 1 ? 'closed' : e.code === 3 ? 'gone' : 'unknown'));
    openCache.set(task, { at: Date.now(), p });
    return p;
  }

  async function summarize(id) {
    const item = await load(id);
    const states = await Promise.all((item.decisions ?? []).map((d) => holdState(d.task)));
    const { threads } = await readResponses(id);
    const counts = { high: 0, medium: 0, low: 0 };
    for (const f of item.findings) counts[f.severity] += 1;
    return {
      id,
      title: item.title,
      kind: item.kind,
      project: item.project ?? null,
      published: item.published,
      findings: counts,
      decisionsOpen: states.filter((s) => s === 'open').length,
      questions: threads.length,
    };
  }

  async function list() {
    let names = [];
    try {
      names = await readdir(root);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    const items = [];
    for (const id of names.filter((n) => ID.test(n))) {
      try {
        items.push(await summarize(id));
      } catch {
        // One unreadable item must not hide the others.
      }
    }
    items.sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
    return { items, open: items.reduce((n, i) => n + i.decisionsOpen, 0) };
  }

  // Copy replies into responses.json the first time they show up, then serve the item from it.
  async function syncReplies(id, responses) {
    if (!responses.threads.some((t) => !t.reply)) return responses;
    const inbox = await receipts({ all: true }).catch(() => null);
    if (!inbox) return responses;
    const replies = new Map([...inbox.pending, ...inbox.handled].filter((n) => n.reply).map((n) => [n.id, n.reply]));
    if (!responses.threads.some((t) => !t.reply && replies.has(t.id))) return responses;
    return updateResponses(id, (r) => {
      for (const t of r.threads) if (!t.reply && replies.has(t.id)) t.reply = { body: replies.get(t.id).body, at: replies.get(t.id).at };
    });
  }

  async function get(id) {
    const item = await load(id);
    let document = null;
    if (item.document) {
      try {
        document = (await readFile(join(root, id, item.document.file), 'utf8')).replace(/\n$/, '');
      } catch {
        throw new HttpError(500, 'this review item is missing its document');
      }
    }
    const responses = await syncReplies(id, await readResponses(id));
    const decisions = await Promise.all(
      (item.decisions ?? []).map(async (d) => ({
        ...d,
        state: await holdState(d.task),
        chosen: responses.answers[d.task] ?? null,
      })),
    );
    const findings = item.findings
      .map((f, i) => ({ f, i }))
      .sort((a, b) => SEVERITY_RANK[a.f.severity] - SEVERITY_RANK[b.f.severity] || a.i - b.i)
      .map(({ f }, n) => ({ ...f, n: n + 1 }));
    return {
      id,
      title: item.title,
      kind: item.kind,
      project: item.project ?? null,
      published: item.published,
      summary: item.summary,
      working: item.working ?? [],
      document,
      screens: (item.screens ?? []).map((s, n) => ({ title: s.title, url: `/api/reviews/${id}/screens/${n}` })),
      findings,
      decisions,
      threads: responses.threads,
    };
  }

  /** Raw bytes of screenshot n, only ever one the item itself lists. */
  async function screen(id, n) {
    const item = await load(id);
    const entry = item.screens?.[Number(n)];
    if (!entry || !/^\d+$/.test(String(n))) throw new HttpError(404, 'no such screen');
    const dir = await realpath(join(root, id));
    let file;
    try {
      file = await realpath(join(dir, entry.file));
    } catch {
      throw new HttpError(404, 'no such screen');
    }
    if (!file.startsWith(dir + sep)) throw new HttpError(404, 'no such screen');
    return { type: IMAGE_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', body: await readFile(file) };
  }

  const anchorText = (a, item) => {
    if (a.kind === 'lines') return a.start === a.end ? `line ${a.start}` : `lines ${a.start}-${a.end}`;
    if (a.kind === 'finding') return `the finding "${item.findings.find((f) => f.id === a.id).title}"`;
    return a.kind === 'section' ? `"${a.name}"` : 'the item as a whole';
  };

  function cleanAnchor(a, item) {
    if (!a || typeof a !== 'object') return { kind: 'general' };
    if (a.kind === 'lines') {
      const s = a.start;
      const e = a.end;
      if (!item.document || !Number.isInteger(s) || !Number.isInteger(e) || s < 1 || e < s) throw new HttpError(400, 'invalid line range');
      return { kind: 'lines', start: s, end: e };
    }
    if (a.kind === 'finding') {
      if (!item.findings.some((f) => f.id === a.id)) throw new HttpError(400, 'unknown finding');
      return { kind: 'finding', id: a.id };
    }
    if (a.kind === 'section' && (a.name === 'Overall read' || a.name === "What's working")) return { kind: 'section', name: a.name };
    return { kind: 'general' };
  }

  async function ask(id, { quote, anchor, question, requestId } = {}) {
    const item = await load(id);
    question = typeof question === 'string' ? question.trim() : '';
    if (!question || question.length > MAX_QUESTION) throw new HttpError(400, `the question must be 1-${MAX_QUESTION} characters`);
    quote = typeof quote === 'string' ? quote.trim().slice(0, MAX_QUOTE) : '';
    if (typeof requestId !== 'string') throw new HttpError(400, 'invalid requestId');
    const where = cleanAnchor(anchor, item);
    const lines = [`Question about the review "${item.title}" (${id}), on ${anchorText(where, item)}:`];
    if (quote) lines.push(...quote.split('\n').map((l) => `> ${l}`));
    lines.push('', question, '', 'Reply with fm-inbox.sh reply; the answer appears under the question in the deck.');
    const note = await sendNote(lines.join('\n'), requestId);
    const thread = { id: note.id, at: new Date().toISOString(), anchor: where, quote, question, reply: null };
    await updateResponses(id, (r) => {
      // A retry of the same request id replays the same note id, so it never adds a second thread.
      if (!r.threads.some((t) => t.id === note.id)) r.threads.push(thread);
    });
    return { id: note.id };
  }

  async function answer(id, { task, option } = {}) {
    const item = await load(id);
    const decision = item.decisions?.find((d) => d.task === task);
    const chosen = Number.isInteger(option) ? decision?.options[option] : undefined;
    if (!chosen) throw new HttpError(400, 'unknown decision or option');
    if ((await holdState(task)) !== 'open') {
      openCache.delete(task);
      throw new HttpError(409, 'this decision is no longer open');
    }
    // The one keyed-answer intake does the recording; this is only the channel that feeds it.
    const line = [task, chosen.answer, chosen.label, chosen.mode === 'release' ? 'release' : 'done'].join('\t');
    let out;
    try {
      out = await exec(bin('fm-captain-hold.sh'), ['answers', '--any-origin', '--source', `the Quartermaster deck, review ${id}`], { env, input: line + '\n', timeout: 60_000 });
    } catch (e) {
      throw new HttpError(502, `answer not recorded: ${(e.stdout || e.message).trim().slice(0, 300)}`);
    }
    openCache.delete(task);
    if (!out.includes(`closed: ${task}`)) throw new HttpError(409, `answer not recorded: ${out.trim().slice(0, 300)}`);
    await updateResponses(id, (r) => {
      r.answers[task] = { label: chosen.label, at: new Date().toISOString() };
    });
    return { ok: true };
  }

  return { list, get, screen, ask, answer };
}
