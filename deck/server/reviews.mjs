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
import { HttpError } from './records.mjs';

const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
const SEVERITY_RANK = { high: 0, medium: 1, low: 2 };
const MAX_QUOTE = 1500;
const MAX_QUESTION = 1500;
const MAX_NOTE_ANSWERS = 3000;

const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));

export function createReviews({ home, env, sendNote, receipts, holds, notifyDecision }) {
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
      // Prototype-free, so a question id like "constructor" is never an inherited property that looks answered.
      const obj = (v) => Object.assign(Object.create(null), v && typeof v === 'object' ? v : {});
      return { threads: Array.isArray(r.threads) ? r.threads : [], answers: obj(r.answers), questionAnswers: obj(r.questionAnswers) };
    } catch {
      return { threads: [], answers: Object.create(null), questionAnswers: Object.create(null) };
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

  async function summarize(id) {
    const item = await load(id);
    const states = await Promise.all([...(item.decisions ?? []).map((d) => d.task), ...(item.hold ? [item.hold] : [])].map((t) => holds.state(t)));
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
    const found = await Promise.all(
      names.filter((n) => ID.test(n)).map((id) =>
        // One unreadable item must not hide the others.
        summarize(id).catch(() => null),
      ),
    );
    const items = found.filter(Boolean);
    items.sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
    return { items, open: items.reduce((n, i) => n + i.decisionsOpen, 0) };
  }

  // Which review item, if any, a held task backs: the Waiting page uses it to show that item's questions.
  async function holdMap() {
    const map = new Map();
    let names = [];
    try {
      names = await readdir(root);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    for (const id of names.filter((n) => ID.test(n))) {
      try {
        const item = await load(id);
        if (item.hold && item.questions?.length) map.set(item.hold, id);
      } catch {
        // One unreadable item must not hide the others.
      }
    }
    return map;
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
        state: await holds.state(d.task),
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
      hold: item.hold ? { task: item.hold, state: await holds.state(item.hold) } : null,
      questions: (item.questions ?? []).map((q) => {
        const a = responses.questionAnswers[q.id];
        return { ...q, chosen: a ? { label: a.label, at: a.at } : null };
      }),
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
    const hold = await holds.record({ task, answer: chosen.answer, label: chosen.label, mode: chosen.mode, source: `the Quartermaster deck, review ${id}` });
    await updateResponses(id, (r) => {
      r.answers[task] = { label: chosen.label, at: new Date().toISOString() };
    });
    return { ok: true, ...(await notifyDecision({ task, hold, label: chosen.label, answer: chosen.answer, from: `the deck's review ${id}` })) };
  }

  // One held task covers all of an item's questions. It closes when the last question is answered or the
  // captain says done; the hold's own answer is a short line (the keyed-answer path caps it), so the full
  // per-question answers go to Quartermaster in the one note the deck sends for a recorded decision.
  async function closeQuestions(id, item, { questionAnswers }) {
    const total = item.questions.length;
    const done = item.questions.filter((q) => questionAnswers[q.id]);
    const left = item.questions.filter((q) => !questionAnswers[q.id]).map((q) => q.id);
    let line = `Answered ${done.length} of ${total} review questions`;
    if (left.length) line += `; unanswered: ${left.join(', ')}`;
    line = line.slice(0, 480);
    const hold = await holds.record({ task: item.hold, answer: line, label: 'Answered the review questions', source: `the Quartermaster deck, review ${id}` });
    // The note must fit sendNote's 4,000 characters with its header, so list answers up to a budget and point to the rest.
    const lines = done.map((q) => `${q.id}: ${q.question} -> ${questionAnswers[q.id].answer}`);
    const kept = [];
    let size = line.length;
    for (const l of lines) {
      if (size + l.length + 1 > MAX_NOTE_ANSWERS) break;
      kept.push(l);
      size += l.length + 1;
    }
    const cut = lines.length - kept.length;
    const tail = cut ? [`${cut} more ${cut === 1 ? 'answer' : 'answers'} not shown here; the full answers are in data/reviews/${id}/responses.json.`] : [];
    const full = [line, ...kept, ...tail].join('\n');
    return { closed: true, ...(await notifyDecision({ task: item.hold, hold, label: 'Answered the review questions', answer: full, from: `the deck's review ${id}` })) };
  }

  async function answerQuestion(id, { question, option } = {}) {
    const item = await load(id);
    const q = item.questions?.find((x) => x.id === question);
    const chosen = Number.isInteger(option) ? q?.options[option] : undefined;
    if (!chosen) throw new HttpError(400, 'unknown question or option');
    if ((await holds.state(item.hold)) !== 'open') throw new HttpError(409, 'these questions are no longer open');
    const r = await updateResponses(id, (x) => {
      x.questionAnswers[q.id] = { label: chosen.label, answer: chosen.answer, at: new Date().toISOString() };
    });
    if (item.questions.every((x) => r.questionAnswers[x.id])) return { ok: true, ...(await closeQuestions(id, item, r)) };
    return { ok: true, closed: false };
  }

  async function finishQuestions(id) {
    const item = await load(id);
    if (!item.questions) throw new HttpError(400, 'this item has no questions');
    const r = await readResponses(id);
    if (!item.questions.some((x) => r.questionAnswers[x.id])) throw new HttpError(400, 'answer at least one question first');
    return { ok: true, ...(await closeQuestions(id, item, r)) };
  }

  return { list, get, screen, ask, answer, answerQuestion, finishQuestions, holdMap };
}
