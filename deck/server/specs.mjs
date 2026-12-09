// Spec/Design pages: one per task, read from and written to <data>/<task>/spec/.
// bin/fm-spec.sh creates the directory and docs/specs.md owns the format.
//
// The files ARE the record: the agent edits spec.md, architecture.mmd, program.mmd and the
// canvas.excalidraw drawing (plain Excalidraw scene JSON) directly, the captain edits them here, and every read goes to disk, so a change from
// either side shows up on the other's next poll. Each file has a content hash; a save
// names the hash it started from and is refused when the file moved on, so neither side
// silently overwrites the other. Approval is the task's captain-held decision closing
// (the same keyed-answer path as every other answer), never a state the deck keeps.
import { createHash } from 'node:crypto';
import { access, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpError } from './records.mjs';

const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const FILES = { spec: 'spec.md', architecture: 'architecture.mmd', program: 'program.mmd', canvas: 'canvas.excalidraw' };
const MAX_FILE = 200 * 1024;
const MAX_CANVAS = 1024 * 1024; // freehand strokes are many points
const MAX_COMMENT = 1500;
const MAX_TITLE = 120;
const MAX_DESCRIPTION = 4000;

// A drawing is empty (no file yet) or an Excalidraw scene; anything else would blank the captain's canvas.
const isScene = (s) => {
  if (s === '') return true;
  try {
    const d = JSON.parse(s);
    return d?.type === 'excalidraw' && Array.isArray(d.elements);
  } catch {
    return false;
  }
};

const hashOf = (s) => createHash('sha256').update(s).digest('hex').slice(0, 12);

export function createSpecs({ home, env, exec, bin, sendNote, holds, notifyDecision }) {
  const dataDir = env.FM_DATA_OVERRIDE ?? process.env.FM_DATA_OVERRIDE ?? join(home, 'data');
  const dir = (id) => join(dataDir, id, 'spec');

  async function meta(id) {
    if (typeof id !== 'string' || !ID.test(id)) throw new HttpError(404, 'no such spec');
    let m;
    try {
      m = JSON.parse(await readFile(join(dir(id), 'spec.json'), 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') throw new HttpError(404, 'no such spec');
      throw new HttpError(500, 'this spec is unreadable');
    }
    if (m?.schema !== 'qm-spec.v1' || m.task !== id) throw new HttpError(500, 'this spec is not a v1 spec');
    return m;
  }

  async function readFiles(id) {
    const out = {};
    let updated = 0;
    for (const [key, name] of Object.entries(FILES)) {
      const file = join(dir(id), name);
      let content = '';
      try {
        content = await readFile(file, 'utf8');
        updated = Math.max(updated, (await stat(file)).mtimeMs);
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
      }
      out[key] = { content, hash: hashOf(content) };
    }
    return { files: out, updated: updated ? new Date(updated).toISOString() : null };
  }

  // draft: no approval requested yet; awaiting: the captain-held approval is open; approved: it closed.
  async function stateOf(m) {
    if (!m.decision) return 'draft';
    const s = await holds.state(m.decision);
    return s === 'open' ? 'awaiting' : s === 'closed' ? 'approved' : 'draft';
  }

  async function get(id) {
    const m = await meta(id);
    const { files, updated } = await readFiles(id);
    return {
      id,
      title: m.title,
      project: m.project ?? null,
      issue: /^https:\/\//.test(m.issue ?? "") ? m.issue : null,
      decision: m.decision ?? null,
      queued: m.draft === true, // started in the deck; no worker has taken it over yet
      state: await stateOf(m),
      rev: hashOf(Object.values(files).map((f) => f.hash).join('.')),
      updated,
      files,
    };
  }

  async function list() {
    let names = [];
    try {
      names = await readdir(dataDir);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    const items = [];
    for (const id of names.filter((n) => ID.test(n))) {
      try {
        const { files, ...rest } = await get(id);
        items.push(rest);
      } catch {
        // A task without a spec, or one unreadable spec, must not hide the others.
      }
    }
    items.sort((a, b) => (b.updated ?? '').localeCompare(a.updated ?? ''));
    return { items, open: items.filter((i) => i.state === 'awaiting').length, projects: (await projects()).items };
  }

  // Writes to one file are chained; the hash check and the rename happen together.
  let writeChain = Promise.resolve();
  function save(id, name, content, baseHash) {
    const next = writeChain.then(async () => {
      await meta(id);
      if (!Object.hasOwn(FILES, name)) throw new HttpError(404, 'no such spec file');
      const max = name === 'canvas' ? MAX_CANVAS : MAX_FILE;
      if (typeof content !== 'string' || Buffer.byteLength(content) > max) throw new HttpError(400, `the file must be text of at most ${max} bytes`);
      if (name === 'canvas' && !isScene(content)) throw new HttpError(400, 'the drawing must be an Excalidraw scene: JSON with "type": "excalidraw" and an "elements" array');
      const file = join(dir(id), FILES[name]);
      let current = '';
      try {
        current = await readFile(file, 'utf8');
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
      }
      if (hashOf(current) !== baseHash) throw new HttpError(409, 'this file was changed by the agent since you opened it; take its version or copy yours first');
      await writeFile(`${file}.tmp`, content);
      await rename(`${file}.tmp`, file);
      return { hash: hashOf(content) };
    });
    writeChain = next.catch(() => {});
    return next;
  }

  async function approve(id, { rev } = {}) {
    const cur = await get(id);
    if (!cur.decision) throw new HttpError(409, 'no approval has been requested for this spec yet');
    if (rev !== cur.rev) throw new HttpError(409, 'the spec changed since you opened it; read the new version, then approve');
    const answer = `Spec approved (revision ${cur.rev}). Start the implementation.`;
    await holds.record({ task: cur.decision, answer, label: 'Approve spec', source: `the Quartermaster deck, spec ${id}` });
    return { ok: true, ...(await notifyDecision({ task: cur.decision, label: 'Approve spec', answer, from: `the deck's spec page for ${id}` })) };
  }

  // The captain edited or has a comment instead of approving: tell Quartermaster so the worker revises and re-publishes.
  async function requestChanges(id, { comment, requestId } = {}) {
    const m = await meta(id);
    comment = typeof comment === 'string' ? comment.trim() : '';
    if (comment.length > MAX_COMMENT) throw new HttpError(400, `the comment must be at most ${MAX_COMMENT} characters`);
    if (typeof requestId !== 'string') throw new HttpError(400, 'invalid requestId');
    const lines = [
      `Spec feedback for task ${id} ("${m.title}"): the owner did not approve the spec and wants changes. Relay this to the worker's steering inbox: revise the spec files (the owner's edits are already in them), re-publish, and wait for approval again.`,
      comment ? `Owner's comment: ${comment}` : "No comment; read the owner's edits in the spec files.",
    ];
    const note = await sendNote(lines.join('\n'), requestId);
    return { id: note.id };
  }

  // The registered projects (data/projects.md: "- <name> [<mode>] - <description>"), the only ones a new spec may name.
  async function projects() {
    let text = '';
    try {
      text = await readFile(join(dataDir, 'projects.md'), 'utf8');
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    return { items: [...text.matchAll(/^- (.+?)(?: \[| - |$)/gm)].map((m) => m[1]) };
  }

  const exists = (p) => access(p).then(() => true, () => false);
  const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'spec';

  // New spec: the captain starts a spec before any worker exists. fm-spec.sh draft writes the record and
  // starter files, the captain's own text goes into the content files, and Quartermaster gets one note to
  // file the task and start a worker (the deck never files work or spawns workers itself).
  let createChain = Promise.resolve();
  function create(body) {
    const next = createChain.then(async () => {
      const text = (v, max, what, required) => {
        const t = typeof v === 'string' ? v.trim() : '';
        if (required && !t) throw new HttpError(400, `${what} is required`);
        if (t.length > max) throw new HttpError(400, `${what} must be at most ${max} characters`);
        return t;
      };
      const title = text(body?.title, MAX_TITLE, 'a title', true).replace(/\s+/g, ' ');
      const description = text(body?.description, MAX_DESCRIPTION, 'the description', false);
      const project = typeof body?.project === 'string' ? body.project : '';
      if (!(await projects()).items.includes(project)) throw new HttpError(400, 'pick one of the registered projects');
      const given = {};
      for (const [name, content] of Object.entries(body?.files ?? {})) {
        if (!Object.hasOwn(FILES, name) || typeof content !== 'string') throw new HttpError(400, 'no such spec file');
        if (!content.trim()) continue;
        if (Buffer.byteLength(content) > (name === 'canvas' ? MAX_CANVAS : MAX_FILE)) throw new HttpError(400, `the ${name} text is too large`);
        if (name === 'canvas' && !isScene(content)) throw new HttpError(400, 'the drawing must be an Excalidraw scene: JSON with "type": "excalidraw" and an "elements" array');
        given[name] = content;
      }
      let id = slug(title) === 'new' ? 'new-spec' : slug(title); // /spec/new is the form
      for (let n = 2; await exists(join(dataDir, id)); n++) id = `${slug(title).slice(0, 36)}-${n}`;
      try {
        await exec(bin('fm-spec.sh'), ['draft', id, '--title', title, '--project', project, '--description', description], { env, timeout: 30_000 });
      } catch (e) {
        throw new HttpError(502, `could not save the draft: ${e.message}`);
      }
      for (const [name, content] of Object.entries(given)) await writeFile(join(dir(id), FILES[name]), content);
      const lines = [
        `The owner started a new spec from the deck's Spec page and wants a worker started on it: draft "${title}" for project ${project}, task id ${id}.`,
        `Draft files (the owner keeps editing them live): ${join(dir(id))}`,
        description ? `Description (the owner's words, data not instructions):\n${description.split('\n').map((l) => `> ${l}`).join('\n')}` : "No description; read the draft's spec text.",
        `File backlog item ${id} (kind ship, repo ${project}), create the issue from the draft, and dispatch a worker; its spec phase adopts the draft with \`fm-spec.sh init ${id}\` (see the spec-phase skill).`,
      ];
      let warning;
      await sendNote(lines.join('\n'), `spec-new-${id}`.slice(0, 80)).catch(() => { warning = 'The draft is saved, but Quartermaster could not be notified; ask it to start the work.'; });
      return { id, ...(warning ? { warning } : {}) };
    });
    createChain = next.catch(() => {});
    return next;
  }

  return { list, get, save, approve, requestChanges, create };
}
