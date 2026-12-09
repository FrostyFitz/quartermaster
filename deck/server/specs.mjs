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
import { readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpError } from './records.mjs';

const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const FILES = { spec: 'spec.md', architecture: 'architecture.mmd', program: 'program.mmd', canvas: 'canvas.excalidraw' };
const MAX_FILE = 200 * 1024;
const MAX_CANVAS = 1024 * 1024; // freehand strokes are many points
const MAX_COMMENT = 1500;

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

export function createSpecs({ home, env, sendNote, holds, notifyDecision }) {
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
    return { items, open: items.filter((i) => i.state === 'awaiting').length };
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

  return { list, get, save, approve, requestChanges };
}
