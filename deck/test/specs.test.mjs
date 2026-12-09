import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createRecords } from '../server/records.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const dist = mkdtempSync(join(tmpdir(), 'deck-dist-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>deck</title>');

describe('spec pages', () => {
  let ctx;
  const specDir = () => join(ctx.fixture.home, 'data', 'sso-login', 'spec');
  const spec = (...args) => execFileSync(join(ROOT, 'bin', 'fm-spec.sh'), args, { env: ctx.fixture.env, stdio: 'pipe' }).toString();
  const finish = () => {
    // What the worker does: replace the starter text, record the issue.
    writeFileSync(join(specDir(), 'spec.md'), '# Add SSO\n\n## What changes\nLogin goes through the identity provider.\n');
    writeFileSync(join(specDir(), 'architecture.mmd'), 'flowchart LR\n  Browser --> App --> IdP\n');
    writeFileSync(join(specDir(), 'program.mmd'), 'sequenceDiagram\n  App->>IdP: redirect\n');
    spec('issue', 'sso-login', 'https://github.com/acme/webapp/issues/7');
  };

  before(async () => {
    const fixture = makeHome();
    const deck = await startServer({ records: createRecords({ root: ROOT, home: fixture.home, env: fixture.env }), distDir: dist, host: '127.0.0.1', port: 0 });
    const origin = `http://127.0.0.1:${deck.port}`;
    ctx = {
      deck, fixture, origin,
      get: (p) => fetch(origin + p),
      send: (method, p, body, headers = { origin }) => fetch(origin + p, { method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }),
    };
    spec('init', 'sso-login', '--title', 'Add single sign-on', '--project', 'webapp');
  });
  after(() => ctx.deck.close());

  test('a fresh spec is a draft and cannot be published or approved while it is a template', async () => {
    const list = await (await ctx.get('/api/specs')).json();
    assert.deepEqual(list.items.map((i) => [i.id, i.state]), [['sso-login', 'draft']]);
    assert.equal(list.open, 0);
    assert.throws(() => spec('check', 'sso-login'), /TODO\(spec\)/);
    const res = await ctx.send('POST', '/api/specs/sso-login/approve', { rev: 'x' });
    assert.equal(res.status, 409);
  });

  test('check refuses a missing issue and a non-diagram, then passes; comment carries both diagrams', () => {
    finish();
    writeFileSync(join(specDir(), 'program.mmd'), 'just some words\n');
    assert.throws(() => spec('check', 'sso-login'), /Mermaid diagram keyword/);
    writeFileSync(join(specDir(), 'program.mmd'), '%% calls\nsequenceDiagram\n  App->>IdP: redirect\n');
    assert.match(spec('check', 'sso-login'), /ok:/);
    const body = spec('comment', 'sso-login');
    assert.match(body, /^<!-- qm-spec:sso-login -->/);
    assert.equal(body.match(/```mermaid/g).length, 2);
    assert.match(body, /Login goes through the identity provider/);
  });

  test('request holds one Approve spec decision for the captain, and a repeat changes nothing', async () => {
    assert.match(spec('request', 'sso-login'), /awaiting approval: sso-login-spec-approval/);
    assert.match(spec('request', 'sso-login'), /already awaiting/);
    const fleet = await (await ctx.get('/api/fleet')).json();
    const d = fleet.waiting.decisions.find((x) => x.id === 'sso-login-spec-approval');
    assert.deepEqual(d.holdOptions.map((o) => o.label), ['Approve spec']);
    const one = await (await ctx.get('/api/specs/sso-login')).json();
    assert.equal(one.state, 'awaiting');
    assert.equal(one.issue, 'https://github.com/acme/webapp/issues/7');
    assert.equal((await (await ctx.get('/api/specs')).json()).open, 1);
  });

  test('the captain saves an edit that the agent then sees on disk; a stale save is refused', async () => {
    const a = await (await ctx.get('/api/specs/sso-login')).json();
    const edited = a.files.spec.content + '\n## Acceptance\n- Sign-in works\n';
    const ok = await ctx.send('PUT', '/api/specs/sso-login/files/spec', { content: edited, baseHash: a.files.spec.hash });
    assert.equal(ok.status, 200);
    assert.equal(readFileSync(join(specDir(), 'spec.md'), 'utf8'), edited);
    // The agent edits the file on disk; the captain's next read sees it.
    writeFileSync(join(specDir(), 'architecture.mmd'), 'flowchart LR\n  Browser --> App --> IdP --> Directory\n');
    const b = await (await ctx.get('/api/specs/sso-login')).json();
    assert.match(b.files.architecture.content, /Directory/);
    assert.notEqual(b.rev, a.rev);
    // A save built on the old hash loses to the agent's newer file.
    const stale = await ctx.send('PUT', '/api/specs/sso-login/files/architecture', { content: 'flowchart LR\n  X --> Y\n', baseHash: a.files.architecture.hash });
    assert.equal(stale.status, 409);
    assert.match(readFileSync(join(specDir(), 'architecture.mmd'), 'utf8'), /Directory/);
    assert.equal((await ctx.send('PUT', '/api/specs/sso-login/files/..%2Fspec.json', { content: 'x', baseHash: 'y' })).status, 404);
    assert.equal((await ctx.send('PUT', '/api/specs/sso-login/files/spec', { content: 'x', baseHash: a.files.spec.hash }, {})).status, 403);
  });

  test('the drawing: an agent-written scene shows up, a captain save round-trips, a stale or malformed save is refused, and approval covers it', async () => {
    const file = join(specDir(), 'canvas.excalidraw');
    const empty = await (await ctx.get('/api/specs/sso-login')).json();
    assert.equal(empty.files.canvas.content, '');
    // The agent draws by writing the scene file.
    const agent = JSON.stringify({ type: 'excalidraw', version: 2, elements: [{ type: 'rectangle', id: 'a', x: 0, y: 0, width: 80, height: 40, label: { text: 'App' } }] });
    writeFileSync(file, agent);
    const a = await (await ctx.get('/api/specs/sso-login')).json();
    assert.equal(a.files.canvas.content, agent);
    assert.notEqual(a.rev, empty.rev);
    // The captain's save names what they saw and lands on disk.
    const mine = JSON.stringify({ type: 'excalidraw', version: 2, elements: [{ type: 'ellipse', id: 'b' }] });
    const ok = await ctx.send('PUT', '/api/specs/sso-login/files/canvas', { content: mine, baseHash: a.files.canvas.hash });
    assert.equal(ok.status, 200);
    assert.equal(readFileSync(file, 'utf8'), mine);
    // The agent redraws; a save built on the captain's earlier view is refused and the agent's file survives.
    writeFileSync(file, agent);
    const stale = await ctx.send('PUT', '/api/specs/sso-login/files/canvas', { content: mine, baseHash: (await ok.json()).hash });
    assert.equal(stale.status, 409);
    assert.equal(readFileSync(file, 'utf8'), agent);
    // Anything that is not a scene would blank the canvas, so it is refused.
    const now = await (await ctx.get('/api/specs/sso-login')).json();
    for (const bad of ['not json', '{"type":"other","elements":[]}', '{"type":"excalidraw"}']) {
      assert.equal((await ctx.send('PUT', '/api/specs/sso-login/files/canvas', { content: bad, baseHash: now.files.canvas.hash })).status, 400);
    }
    assert.equal(readFileSync(file, 'utf8'), agent);
    // Approval names a revision that includes the drawing: an edit to it alone makes the old revision stale.
    writeFileSync(file, mine);
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/approve', { rev: now.rev })).status, 409);
    writeFileSync(file, agent);
  });

  test('asking for changes files a note for Quartermaster and leaves the approval open', async () => {
    const res = await ctx.send('POST', '/api/specs/sso-login/changes', { comment: 'Add a rollback step.', requestId: 'req-spec-1' });
    assert.equal(res.status, 201);
    const inbox = await (await ctx.get('/api/inbox')).json();
    assert.ok(inbox.pending.some((n) => /Spec feedback for task sso-login/.test(n.text ?? n.body ?? JSON.stringify(n)) && /Add a rollback step/.test(JSON.stringify(n))));
    assert.equal((await (await ctx.get('/api/specs/sso-login')).json()).state, 'awaiting');
  });

  test('approve refuses a stale revision, then records the answer through the hold and closes it', async () => {
    const cur = await (await ctx.get('/api/specs/sso-login')).json();
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/approve', { rev: 'stale' })).status, 409);
    const res = await ctx.send('POST', '/api/specs/sso-login/approve', { rev: cur.rev });
    assert.equal(res.status, 200);
    const after = await (await ctx.get('/api/specs/sso-login')).json();
    assert.equal(after.state, 'approved');
    const shown = execFileSync(join(ROOT, 'bin', 'fm-tasks-axi.sh'), ['show', 'sso-login-spec-approval', '--full'], { env: ctx.fixture.env }).toString();
    assert.match(shown, new RegExp(`Spec approved \\(revision ${cur.rev}\\)`));
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/approve', { rev: cur.rev })).status, 409);
    assert.throws(() => spec('request', 'sso-login'), /no longer open/);
  });

  test('a new spec from the page: draft saved with the captain\'s files, one note sent, bad requests refused with nothing saved', async () => {
    const before = await (await ctx.get('/api/specs')).json();
    assert.deepEqual(before.projects, ['webapp', 'storefront', 'notes']);
    const scene = JSON.stringify({ type: 'excalidraw', version: 2, elements: [{ type: 'rectangle', id: 'r', x: 0, y: 0, width: 50, height: 30 }] });
    const ok = await ctx.send('POST', '/api/specs', {
      project: 'webapp', title: 'Export to CSV', description: 'Let me download the report.\nAs CSV.',
      files: { spec: '# Export to CSV\n\nMy words.\n', architecture: 'flowchart LR\n  A --> B\n', program: '', canvas: scene },
    });
    assert.equal(ok.status, 201);
    const { id, warning } = await ok.json();
    assert.equal(id, 'export-to-csv');
    assert.equal(warning, undefined);
    const dir = join(ctx.fixture.home, 'data', id, 'spec');
    assert.equal(JSON.parse(readFileSync(join(dir, 'spec.json'), 'utf8')).draft, true);
    assert.equal(readFileSync(join(dir, 'spec.md'), 'utf8'), '# Export to CSV\n\nMy words.\n');
    assert.equal(readFileSync(join(dir, 'canvas.excalidraw'), 'utf8'), scene);
    assert.match(readFileSync(join(dir, 'program.mmd'), 'utf8'), /TODO\(spec\)/); // left empty: starter
    const one = await (await ctx.get(`/api/specs/${id}`)).json();
    assert.deepEqual([one.state, one.queued, one.project, one.title], ['draft', true, 'webapp', 'Export to CSV']);
    // Exactly one note for Quartermaster, naming the title, project and where the draft is.
    const notes = (await (await ctx.get('/api/inbox')).json()).pending.filter((n) => JSON.stringify(n).includes('Export to CSV'));
    assert.equal(notes.length, 1);
    assert.match(JSON.stringify(notes[0]), /project webapp/);
    assert.ok(JSON.stringify(notes[0]).includes(dir));
    // The captain keeps editing the draft before dispatch, like any spec.
    const saved = await ctx.send('PUT', `/api/specs/${id}/files/spec`, { content: 'edited\n', baseHash: one.files.spec.hash });
    assert.equal(saved.status, 200);
    // The same title again is a second draft, never an overwrite.
    const again = await (await ctx.send('POST', '/api/specs', { project: 'webapp', title: 'Export to CSV' })).json();
    assert.equal(again.id, 'export-to-csv-2');
    assert.equal(readFileSync(join(dir, 'spec.md'), 'utf8'), 'edited\n');

    const count = async () => (await (await ctx.get('/api/specs')).json()).items.length;
    const n = await count();
    const noteCount = async () => (await (await ctx.get('/api/inbox')).json()).pending.length;
    const notesBefore = await noteCount();
    for (const bad of [
      { project: 'nope', title: 'X' },
      { project: 'webapp', title: '   ' },
      { title: 'No project' },
      { project: 'webapp', title: 'Bad drawing', files: { canvas: 'not json' } },
      { project: 'webapp', title: 'Bad file name', files: { 'spec.json': 'x' } },
    ]) {
      assert.equal((await ctx.send('POST', '/api/specs', bad)).status, 400, JSON.stringify(bad));
    }
    assert.equal((await ctx.send('POST', '/api/specs', { project: 'webapp', title: 'Forged' }, {})).status, 403);
    assert.equal(await count(), n);
    assert.equal(await noteCount(), notesBefore);
    assert.throws(() => spec('draft', 'export-to-csv', '--title', 'again'), /already exists/);
  });

  test('ids that are not specs are plain 404s', async () => {
    assert.equal((await ctx.get('/api/specs/nope')).status, 404);
    assert.equal((await ctx.get('/api/specs/..%2Fetc')).status, 404);
  });
});
