// The team spec server: one small service every member's deck connects to as a client.
// docs/team-specs.md owns the contract. Dependency-free, one process, one JSON file per shared spec
// at <data>/specs/<member>/<task>.json, members in <data>/members.json (token hashes only).
// The identity of a caller is the member their Bearer token belongs to and nothing the request says.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { isScene } from '../server/specs.mjs';

export const TASK = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const MEMBER = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const DIAGRAM = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_BODY = 24 * 1024 * 1024;
const MAX_TEXT = 200 * 1024;
const MAX_DIAGRAM = 1024 * 1024;
const MAX_DIAGRAMS = 20;
const MAX_COMMENT = 1500;
const MAX_COMMENTS = 500;
const SPEC_STATES = ['draft', 'awaiting', 'approved'];
const TEST_STATES = ['none', 'na', 'draft', 'awaiting', 'approved'];

class Refusal extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const hashToken = (token) => createHash('sha256').update(token).digest('hex');

const isText = (v, max, min = 0) => typeof v === 'string' && v.length >= min && Buffer.byteLength(v) <= max;

// Rebuilds the bundle from the allowed keys only, so nothing a client adds is stored or served.
function cleanBundle(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Refusal(400, 'the bundle must be an object');
  if (!isText(b.title, 200, 1)) throw new Refusal(400, 'the bundle needs a title');
  const project = b.project ?? null;
  const issue = b.issue ?? null;
  if (project !== null && !isText(project, 100)) throw new Refusal(400, 'invalid project');
  if (issue !== null && (!isText(issue, 500) || !/^https:\/\//.test(issue))) throw new Refusal(400, 'invalid issue link');
  const files = {};
  for (const k of ['spec', 'testing', 'report']) {
    if (!isText(b.files?.[k], MAX_TEXT)) throw new Refusal(400, `files.${k} must be text of at most ${MAX_TEXT} bytes`);
    files[k] = b.files[k];
  }
  if (!Array.isArray(b.diagrams) || b.diagrams.length > MAX_DIAGRAMS) throw new Refusal(400, `diagrams must be a list of at most ${MAX_DIAGRAMS}`);
  const seen = new Set();
  const diagrams = b.diagrams.map((d) => {
    if (!DIAGRAM.test(d?.id ?? '') || seen.has(d.id) || !isText(d.title, 200) || !isText(d.content, MAX_DIAGRAM) || !isScene(d.content)) throw new Refusal(400, 'a drawing is invalid');
    seen.add(d.id);
    return { id: d.id, title: d.title, content: d.content };
  });
  const names = b.tests?.files ?? [];
  if (!Array.isArray(names) || names.length > 200 || !names.every((n) => isText(n, 300, 1))) throw new Refusal(400, 'tests.files must be a list of file names');
  if (!SPEC_STATES.includes(b.states?.spec) || !TEST_STATES.includes(b.states?.tests)) throw new Refusal(400, 'invalid approval states');
  return { title: b.title, project, issue, files, diagrams, tests: { files: names }, states: { spec: b.states.spec, tests: b.states.tests } };
}

export async function startTeamServer({ dataDir, host = '127.0.0.1', port = 0 } = {}) {
  if (!dataDir) throw new Error('startTeamServer needs a dataDir');
  const specFile = (owner, task) => join(dataDir, 'specs', owner, `${task}.json`);
  const readJson = async (file, fallback) => {
    try {
      return JSON.parse(await readFile(file, 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') return fallback;
      throw e;
    }
  };
  // Every write goes through one chain, and lands as write-then-rename, so a reader never sees half a file.
  let chain = Promise.resolve();
  const chained = (fn) => {
    const next = chain.then(fn);
    chain = next.catch(() => {});
    return next;
  };
  const store = async (file, doc) => {
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(`${file}.tmp`, JSON.stringify(doc));
    await rename(`${file}.tmp`, file);
  };

  async function who(req) {
    const m = /^Bearer ([\x21-\x7e]+)$/.exec(req.headers.authorization ?? '');
    if (!m) return null;
    const want = Buffer.from(hashToken(m[1]), 'hex');
    const { members = [] } = await readJson(join(dataDir, 'members.json'), {});
    let found = null;
    for (const mem of members) {
      const have = Buffer.from(String(mem.hash), 'hex');
      if (have.length === want.length && timingSafeEqual(have, want) && !mem.revoked) found = mem;
    }
    return found && { member: found.name, admin: found.admin === true };
  }

  async function body(req) {
    let size = 0;
    const chunks = [];
    for await (const c of req) {
      size += c.length;
      if (size > MAX_BODY) throw new Refusal(413, 'request body too large');
      chunks.push(c);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    } catch {
      throw new Refusal(400, 'body must be JSON');
    }
  }

  const summary = (d) => ({ owner: d.owner, task: d.task, title: d.bundle.title, project: d.bundle.project, issue: d.bundle.issue, status: d.status, rev: d.rev, states: d.bundle.states, commentCount: d.comments.length, updatedAt: d.updatedAt });
  const load = async (owner, task) => (MEMBER.test(owner) && TASK.test(task) ? readJson(specFile(owner, task), null) : null);
  // A withdrawn spec is the owner's alone.
  const visible = (d, me) => d && (d.status === 'shared' || d.owner === me.member);

  async function listAll(me) {
    const items = [];
    let owners = [];
    try {
      owners = await readdir(join(dataDir, 'specs'));
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    for (const owner of owners.filter((o) => MEMBER.test(o))) {
      for (const f of (await readdir(join(dataDir, 'specs', owner))).filter((n) => n.endsWith('.json'))) {
        const d = await readJson(join(dataDir, 'specs', owner, f), null);
        if (d && visible(d, me)) items.push(summary(d));
      }
    }
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async function route(req, me, segs) {
    const [, v1, kind, a, b2, c] = segs; // ['', 'v1', 'specs', ...]
    const m = req.method;
    if (v1 !== 'v1') throw new Refusal(404, 'not found');
    if (kind === 'me' && segs.length === 3 && m === 'GET') return [200, me];
    if (kind !== 'specs') throw new Refusal(404, 'not found');
    if (segs.length === 3 && m === 'GET') return [200, { items: await listAll(me) }];
    const dec = (s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        throw new Refusal(400, 'malformed path');
      }
    };
    const task = a && dec(a);
    // Publish and withdraw act in the caller's own namespace, whatever else the request says.
    if (segs.length === 4 && m === 'PUT') {
      if (!TASK.test(task)) throw new Refusal(400, 'invalid task id');
      const doc = await body(req);
      const bundle = cleanBundle(doc?.bundle);
      return chained(async () => {
        const old = await load(me.member, task);
        if (old && doc.baseRev !== old.rev) throw new Refusal(409, 'the server copy changed since you last read it');
        const next = { owner: me.member, task, rev: randomBytes(6).toString('hex'), status: 'shared', bundle, comments: old?.comments ?? [], updatedAt: new Date().toISOString() };
        await store(specFile(me.member, task), next);
        return [200, { rev: next.rev }];
      });
    }
    if (segs.length === 5 && a && b2 === 'withdraw' && m === 'POST') {
      if (!TASK.test(task)) throw new Refusal(400, 'invalid task id');
      return chained(async () => {
        const d = await load(me.member, task);
        if (!d) throw new Refusal(404, 'no such spec');
        await store(specFile(me.member, task), { ...d, status: 'withdrawn' });
        return [200, { ok: true }];
      });
    }
    // Reads, comments and deletes name the owner too: /v1/specs/<owner>/<task>[/comments].
    if (a && b2 && (segs.length === 5 || (segs.length === 6 && c === 'comments'))) {
      const owner = task;
      const t = dec(b2);
      if (!TASK.test(t) || !MEMBER.test(owner)) throw new Refusal(404, 'no such spec');
      if (segs.length === 5 && m === 'GET') {
        const d = await load(owner, t);
        if (!visible(d, me)) throw new Refusal(404, 'no such spec');
        return [200, { owner, task: t, status: d.status, rev: d.rev, bundle: d.bundle, comments: d.comments }];
      }
      if (segs.length === 5 && m === 'DELETE') {
        if (owner !== me.member && !me.admin) throw new Refusal(403, 'only the owner or an admin may delete a spec');
        return chained(async () => {
          if (!(await load(owner, t))) throw new Refusal(404, 'no such spec');
          await unlink(specFile(owner, t));
          return [200, { ok: true }];
        });
      }
      if (segs.length === 6 && m === 'POST') {
        const doc = await body(req);
        const text = typeof doc?.text === 'string' ? doc.text.trim() : '';
        if (!text || text.length > MAX_COMMENT) throw new Refusal(400, `a comment is 1 to ${MAX_COMMENT} characters`);
        if (doc.stage !== 'spec' && doc.stage !== 'tests') throw new Refusal(400, 'stage must be spec or tests');
        return chained(async () => {
          const d = await load(owner, t);
          if (!visible(d, me)) throw new Refusal(404, 'no such spec');
          if (d.comments.length >= MAX_COMMENTS) throw new Refusal(400, `a spec holds at most ${MAX_COMMENTS} comments`);
          const comment = { id: randomBytes(6).toString('hex'), author: me.member, stage: doc.stage, text, at: new Date().toISOString() };
          await store(specFile(owner, t), { ...d, comments: [...d.comments, comment] });
          return [201, { comment }];
        });
      }
    }
    throw new Refusal(404, 'not found');
  }

  const server = createServer(async (req, res) => {
    const send = (status, doc) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.end(JSON.stringify(doc));
    };
    try {
      const path = new URL(req.url, 'http://team.invalid').pathname;
      if (path === '/healthz' && req.method === 'GET') return send(200, { ok: true });
      // Authentication comes first and answers every failure alike, so a guesser learns nothing.
      const me = await who(req);
      if (!me) return send(401, { error: 'unauthorized' });
      const [status, doc] = await route(req, me, path.split('/'));
      send(status, doc);
    } catch (e) {
      if (e instanceof Refusal) return send(e.status, { error: e.message });
      console.error(`team server: ${e.stack ?? e}`);
      send(500, { error: 'internal error' });
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const bound = server.address().port;
  const shown = host.includes(':') ? `[${host}]` : host;
  return { port: bound, url: `http://${shown}:${bound}`, close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections?.(); }) };
}
