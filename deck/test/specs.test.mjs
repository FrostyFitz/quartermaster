import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
  const scene = (...elements) => JSON.stringify({ type: 'excalidraw', version: 2, elements });
  const box = (id, label, x = 0) => ({ type: 'rectangle', id, x, y: 0, width: 120, height: 60, label: { text: label } });
  const finish = () => {
    // What the worker does: replace the starter text and drawings, record the issue.
    writeFileSync(join(specDir(), 'spec.md'), '# Add SSO\n\n## What changes\nLogin goes through the identity provider.\n');
    writeFileSync(join(specDir(), 'testing.md'), 'One test per redirect branch: a login with no session goes to the provider; a callback with a bad state is refused.\n');
    writeFileSync(join(specDir(), 'architecture.excalidraw'), scene(box('b', 'Browser'), box('a', 'App', 300), { type: 'arrow', x: 0, y: 0, width: 1, height: 1, start: { id: 'b' }, end: { id: 'a' } }));
    writeFileSync(join(specDir(), 'program.excalidraw'), scene(box('r', 'redirect')));
    spec('issue', 'sso-login', 'https://github.com/acme/webapp/issues/7');
  };

  before(async () => {
    const fixture = makeHome();
    const deck = await startServer({ records: createRecords({ root: ROOT, home: fixture.home, env: fixture.env }), distDir: dist, host: '127.0.0.1', port: 0 });
    const origin = `http://127.0.0.1:${deck.port}`;
    ctx = {
      deck, fixture, origin,
      // A fresh connection each time: this file runs slow shell commands in the server's own process, and under load an idle kept-alive socket can be reset meanwhile.
      get: (p) => fetch(origin + p, { headers: { connection: 'close' } }),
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

  test('check refuses an empty or malformed drawing and a missing issue, then passes; comment attaches every drawing as an image', () => {
    finish();
    writeFileSync(join(specDir(), 'program.excalidraw'), scene());
    assert.throws(() => spec('check', 'sso-login'), /nothing drawn/);
    writeFileSync(join(specDir(), 'program.excalidraw'), 'not json');
    assert.throws(() => spec('check', 'sso-login'), /nothing drawn, or is not an Excalidraw scene/);
    writeFileSync(join(specDir(), 'program.excalidraw'), scene(box('r', 'redirect')));
    assert.match(spec('check', 'sso-login'), /ok:/);
    const out = spawnSync(join(ROOT, 'bin', 'fm-spec.sh'), ['comment', 'sso-login'], { env: ctx.fixture.env });
    const body = out.stdout.toString();
    assert.match(body, /^<!-- qm-spec:sso-login -->/);
    assert.match(body, /Login goes through the identity provider/);
    assert.ok(body.includes('### Architecture\n\n![Architecture](./architecture.svg)'));
    assert.ok(body.includes('### Program design\n\n![Program design](./program.svg)'));
    assert.doesNotMatch(body, /mermaid|"elements"/);
    const svg = readFileSync(join(specDir(), 'post', 'architecture.svg'), 'utf8');
    assert.match(svg, /^<svg /);
    assert.ok(svg.includes('>Browser<') && svg.includes('>App<'));
    assert.match(out.stderr.toString(), /gh-axi issue comment 7 -R acme\/webapp --body-file comment\.md --attach \.\/architecture\.svg --attach \.\/program\.svg/);
  });

  test('request holds one Approve spec decision for the captain, and a repeat changes nothing', async () => {
    assert.match(spec('request', 'sso-login'), /awaiting approval: sso-login-spec-approval/);
    assert.match(spec('request', 'sso-login'), /already awaiting/);
    const fleet = await (await ctx.get('/api/fleet')).json();
    const d = fleet.waiting.decisions.find((x) => x.id === 'sso-login-spec-approval');
    assert.deepEqual(d.holdOptions.map((o) => o.label), [], 'Approve spec is answered on the Spec page, not here');
    assert.equal(d.specId, 'sso-login');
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
    writeFileSync(join(specDir(), 'architecture.excalidraw'), scene(box('d', 'Directory')));
    const b = await (await ctx.get('/api/specs/sso-login')).json();
    const arch = (x) => x.diagrams.find((d) => d.id === 'architecture');
    assert.match(arch(b).content, /Directory/);
    assert.notEqual(b.rev, a.rev);
    // A save built on the old hash loses to the agent's newer file.
    const stale = await ctx.send('PUT', '/api/specs/sso-login/files/architecture', { content: scene(box('x', 'X')), baseHash: arch(a).hash });
    assert.equal(stale.status, 409);
    assert.match(readFileSync(join(specDir(), 'architecture.excalidraw'), 'utf8'), /Directory/);
    assert.equal((await ctx.send('PUT', '/api/specs/sso-login/files/..%2Fspec.json', { content: 'x', baseHash: 'y' })).status, 404);
    assert.equal((await ctx.send('PUT', '/api/specs/sso-login/files/spec', { content: 'x', baseHash: a.files.spec.hash }, {})).status, 403);
  });

  test('a spec holds several drawings: add, save, stale and malformed saves, reorder, rename, remove, and approval covers all of it', async () => {
    const get = async () => (await ctx.get('/api/specs/sso-login')).json();
    const base = await get();
    assert.deepEqual(base.diagrams.map((d) => [d.id, d.title, d.required]), [['architecture', 'Architecture', true], ['program', 'Program design', true]]);
    // Add a second (third) drawing: an empty scene file, last in the order, titled as typed.
    const added = await ctx.send('POST', '/api/specs/sso-login/diagrams', { title: 'Login flow' });
    assert.equal(added.status, 201);
    const { id: flow } = await added.json();
    assert.equal(flow, 'login-flow');
    assert.ok(existsSync(join(specDir(), 'login-flow.excalidraw')));
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/diagrams', { title: 'Login Flow' })).status, 201); // same slug: a second one, never an overwrite
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/diagrams', { title: '   ' })).status, 400);
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/diagrams', { title: 'x'.repeat(61) })).status, 400);
    const a = await get();
    assert.deepEqual(a.diagrams.map((d) => d.id), ['architecture', 'program', 'login-flow', 'login-flow-2']);
    assert.notEqual(a.rev, base.rev);
    // The captain's save to it lands on disk; a save built on an older hash is refused and the agent's file survives.
    const mine = scene(box('m', 'Mine'));
    const ok = await ctx.send('PUT', `/api/specs/sso-login/files/${flow}`, { content: mine, baseHash: a.diagrams[2].hash });
    assert.equal(ok.status, 200);
    const file = join(specDir(), `${flow}.excalidraw`);
    assert.equal(readFileSync(file, 'utf8'), mine);
    const theirs = scene(box('t', 'Theirs'));
    writeFileSync(file, theirs);
    assert.equal((await ctx.send('PUT', `/api/specs/sso-login/files/${flow}`, { content: mine, baseHash: (await ok.json()).hash })).status, 409);
    assert.equal(readFileSync(file, 'utf8'), theirs);
    // Anything that is not a scene would blank the canvas, a name that is not a drawing is a 404.
    const now = await get();
    for (const bad of ['not json', '{"type":"other","elements":[]}', '{"type":"excalidraw"}']) {
      assert.equal((await ctx.send('PUT', `/api/specs/sso-login/files/${flow}`, { content: bad, baseHash: now.diagrams[2].hash })).status, 400);
    }
    assert.equal((await ctx.send('PUT', '/api/specs/sso-login/files/nope', { content: scene(), baseHash: '' })).status, 404);
    assert.equal(readFileSync(file, 'utf8'), theirs);
    // Approval names a revision covering every drawing: an edit to any one of them makes the old one stale.
    for (const [name, content] of [['program', scene(box('r2', 'changed'))], [flow, mine]]) {
      const before = await get();
      writeFileSync(join(specDir(), `${name}.excalidraw`), content);
      assert.equal((await ctx.send('POST', '/api/specs/sso-login/approve', { rev: before.rev })).status, 409, name);
    }
    // Reorder and rename go through the layout, which refuses a stale or incomplete one.
    const l0 = await get();
    const titles = Object.fromEntries(l0.diagrams.map((d) => [d.id, d.title]));
    const order = [flow, 'architecture', 'program', 'login-flow-2'];
    const moved = await ctx.send('PUT', '/api/specs/sso-login/layout', { order, titles: { ...titles, [flow]: 'Sign-in flow' }, baseHash: l0.layout.hash });
    assert.equal(moved.status, 200);
    const l1 = await get();
    assert.deepEqual(l1.diagrams.map((d) => [d.id, d.title]), [[flow, 'Sign-in flow'], ['architecture', 'Architecture'], ['program', 'Program design'], ['login-flow-2', 'Login Flow']]);
    assert.notEqual(l1.rev, l0.rev);
    assert.equal((await ctx.send('PUT', '/api/specs/sso-login/layout', { order, titles, baseHash: l0.layout.hash })).status, 409);
    assert.equal((await ctx.send('PUT', '/api/specs/sso-login/layout', { order: order.slice(1), titles, baseHash: l1.layout.hash })).status, 409);
    assert.equal((await ctx.send('PUT', '/api/specs/sso-login/layout', { order, titles: { ...titles, [flow]: ' ' }, baseHash: l1.layout.hash })).status, 400);
    // fm-spec.sh puts the images in the same order, and skips the drawing with nothing on it.
    assert.deepEqual([...spec('comment', 'sso-login').matchAll(/^### (.+)$/gm)].map((m) => m[1]), ['Sign-in flow', 'Architecture', 'Program design']);
    // A drawing dropped into the folder without touching the manifest still shows, after the listed ones.
    writeFileSync(join(specDir(), 'zzz-notes.excalidraw'), scene(box('z', 'Z')));
    assert.equal((await get()).diagrams.at(-1).id, 'zzz-notes');
    // Remove: the two required drawings stay, a stale one is refused, then it goes from disk and the order.
    const l2 = await get();
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/diagrams/architecture/remove', { baseHash: l2.diagrams[1].hash })).status, 400);
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/diagrams/login-flow-2/remove', { baseHash: 'stale' })).status, 409);
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/diagrams/login-flow-2/remove', { baseHash: l2.diagrams.find((d) => d.id === 'login-flow-2').hash })).status, 200);
    assert.ok(!existsSync(join(specDir(), 'login-flow-2.excalidraw')));
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/diagrams/login-flow-2/remove', { baseHash: 'x' })).status, 404);
    assert.deepEqual((await get()).diagrams.map((d) => d.id), [flow, 'architecture', 'program', 'zzz-notes']);
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/diagrams', { title: 'x' }, {})).status, 403);
    // Put the spec back to what the later tests expect.
    for (const n of ['zzz-notes', flow]) {
      const d = (await get()).diagrams.find((x) => x.id === n);
      assert.equal((await ctx.send('POST', `/api/specs/sso-login/diagrams/${n}/remove`, { baseHash: d.hash })).status, 200);
    }
  });

  test('a spec from before drawings opens: .mmd files read-only, the Sketch as a drawing, and check says what to draw', async () => {
    const old = join(ctx.fixture.home, 'data', 'old-spec', 'spec');
    mkdirSync(old, { recursive: true });
    writeFileSync(join(old, 'spec.json'), JSON.stringify({ schema: 'qm-spec.v1', task: 'old-spec', title: 'Old', project: 'webapp', issue: null, decision: null }));
    writeFileSync(join(old, 'spec.md'), '# Old\n');
    writeFileSync(join(old, 'architecture.mmd'), 'flowchart LR\n  A --> B\n');
    writeFileSync(join(old, 'program.mmd'), 'sequenceDiagram\n  A->>B: hi\n');
    writeFileSync(join(old, 'canvas.excalidraw'), scene(box('s', 'Old sketch')));
    const one = await (await ctx.get('/api/specs/old-spec')).json();
    assert.deepEqual(one.legacy.map((l) => l.name), ['architecture.mmd', 'program.mmd']);
    assert.match(one.legacy[0].content, /A --> B/);
    assert.deepEqual(one.diagrams.map((d) => [d.id, d.title, d.required]), [['canvas', 'Sketch', false]]);
    assert.equal(one.state, 'draft');
    assert.ok((await (await ctx.get('/api/specs')).json()).items.some((i) => i.id === 'old-spec'));
    assert.throws(() => spec('check', 'old-spec'), /testing\.md is missing or empty/);
    writeFileSync(join(old, 'testing.md'), 'N/A: legacy spec\n');
    assert.equal((await (await ctx.get('/api/specs/old-spec')).json()).tests.state, 'na');
    assert.throws(() => spec('check', 'old-spec'), /architecture\.excalidraw is missing/);
    // The sketch is an ordinary drawing now: it saves and approves like any other, and the .mmd files are never written.
    const ok = await ctx.send('PUT', '/api/specs/old-spec/files/canvas', { content: scene(box('s2', 'Edited')), baseHash: one.diagrams[0].hash });
    assert.equal(ok.status, 200);
    assert.equal(readFileSync(join(old, 'architecture.mmd'), 'utf8'), 'flowchart LR\n  A --> B\n');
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
    // This spec needs tests, so approving it authorizes only the tests, not the implementation.
    assert.match(shown, /only the unit tests; do not implement yet/);
    assert.doesNotMatch(shown, /Start the implementation\./);
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/approve', { rev: cur.rev })).status, 409);
    assert.throws(() => spec('request', 'sso-login'), /no longer open/);
  });

  test('the unit tests are approved separately: record, request, revise, approve; an approved test cannot change quietly', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'deck-tests-repo-'));
    const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.email=t@example.com', '-c', 'user.name=t', ...a], { stdio: 'pipe' });
    const inRepo = (...a) => execFileSync(join(ROOT, 'bin', 'fm-spec.sh'), a, { cwd: repo, env: ctx.fixture.env, stdio: 'pipe' }).toString();
    git('init', '-q');
    mkdirSync(join(repo, 'tests'));
    writeFileSync(join(repo, 'tests', 'a.test'), 'assert 1 == 1\n');
    git('add', '.'); git('commit', '-qm', 'tests');
    const get = async () => (await ctx.get('/api/specs/sso-login')).json();
    assert.deepEqual([(await get()).tests.state, (await get()).tests.files], ['none', []]);
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/approve-tests', { rev: (await get()).tests.rev })).status, 409);
    // A worker records tests without a report, then with one: only the second is accepted.
    assert.throws(() => inRepo('tests', 'sso-login', 'tests/a.test'), /test-report\.md/);
    writeFileSync(join(specDir(), 'test-report.md'), '- tests/a.test proves a login with no session goes to the provider\n');
    inRepo('tests', 'sso-login', 'tests/a.test');
    let cur = await get();
    assert.deepEqual([cur.tests.state, cur.tests.files], ['draft', ['tests/a.test']]);
    assert.match(cur.tests.report.content, /goes to the provider/);
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/approve-tests', { rev: cur.tests.rev })).status, 409); // not requested yet
    inRepo('test-review', 'sso-login', 'off');
    inRepo('request', 'sso-login', '--tests');
    cur = await get();
    assert.equal(cur.tests.state, 'awaiting');
    assert.equal(cur.tests.decision, 'sso-login-tests-approval');
    assert.equal((await (await ctx.get('/api/specs')).json()).open, 1);
    // Ask for changes: a note for Quartermaster that says it is about the tests, approval stays open.
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/changes', { stage: 'tests', comment: 'Also test a bad state.', requestId: 'req-tests-1' })).status, 201);
    const notes = (await (await ctx.get('/api/inbox')).json()).pending.filter((n) => /Also test a bad state/.test(JSON.stringify(n)));
    assert.equal(notes.length, 1);
    assert.match(JSON.stringify(notes[0]), /unit tests/);
    // The worker revises the report: the old revision is refused, the new one approves.
    writeFileSync(join(specDir(), 'test-report.md'), '- tests/a.test proves a login with no session goes to the provider\n- and a bad state is refused\n');
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/approve-tests', { rev: cur.tests.rev })).status, 409);
    const fresh = await get();
    assert.notEqual(fresh.tests.rev, cur.tests.rev);
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/approve-tests', { rev: fresh.tests.rev })).status, 200);
    assert.equal((await get()).tests.state, 'approved');
    assert.match(execFileSync(join(ROOT, 'bin', 'fm-tasks-axi.sh'), ['show', 'sso-login-tests-approval', '--full'], { env: ctx.fixture.env }).toString(), new RegExp(`Unit tests approved \\(revision ${fresh.tests.rev}\\)`));
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/approve-tests', { rev: fresh.tests.rev })).status, 409);
    // Approved tests are locked: passing the check needs them unchanged.
    assert.match(inRepo('verify-tests', 'sso-login'), /ok/);
    writeFileSync(join(repo, 'tests', 'a.test'), 'assert True\n');
    git('commit', '-qam', 'weaken');
    assert.throws(() => inRepo('verify-tests', 'sso-login'), /tests\/a\.test/);
    assert.throws(() => inRepo('tests', 'sso-login', 'tests/a.test'), /--amend/);
    // The section itself is a file the captain edits; its name is never a drawing's id.
    const t = await get();
    const saved = await ctx.send('PUT', '/api/specs/sso-login/files/testing', { content: 'N/A: changed my mind\n', baseHash: t.files.testing.hash });
    assert.equal(saved.status, 200);
    assert.equal((await get()).tests.state, 'na');
    const added = await (await ctx.send('POST', '/api/specs/sso-login/diagrams', { title: 'Testing' })).json();
    assert.notEqual(added.id, 'testing');
    assert.equal((await ctx.send('PUT', '/api/specs/sso-login/files/testing', { content: 'x', baseHash: 'stale' })).status, 409);
  });

  test('a new spec from the page: draft saved with the captain\'s files, one note sent, bad requests refused with nothing saved', async () => {
    const before = await (await ctx.get('/api/specs')).json();
    assert.deepEqual(before.projects, ['webapp', 'storefront', 'notes']);
    const drawn = scene({ type: 'rectangle', id: 'r', x: 0, y: 0, width: 50, height: 30 });
    const ok = await ctx.send('POST', '/api/specs', {
      project: 'webapp', title: 'Export to CSV', description: 'Let me download the report.\nAs CSV.',
      files: { spec: '# Export to CSV\n\nMy words.\n', testing: 'A test that the CSV has one row per report line.' },
      diagrams: [{ id: 'architecture', title: 'Architecture', content: drawn }, { id: 'program', title: 'Program design', content: '' }, { title: 'Report layout', content: drawn }],
    });
    assert.equal(ok.status, 201);
    const { id, warning } = await ok.json();
    assert.equal(id, 'export-to-csv');
    assert.equal(warning, undefined);
    const dir = join(ctx.fixture.home, 'data', id, 'spec');
    assert.equal(JSON.parse(readFileSync(join(dir, 'spec.json'), 'utf8')).draft, true);
    assert.equal(readFileSync(join(dir, 'spec.md'), 'utf8'), '# Export to CSV\n\nMy words.\n');
    assert.equal(readFileSync(join(dir, 'testing.md'), 'utf8'), 'A test that the CSV has one row per report line.\n');
    assert.equal(readFileSync(join(dir, 'architecture.excalidraw'), 'utf8'), drawn);
    assert.equal(readFileSync(join(dir, 'report-layout.excalidraw'), 'utf8'), drawn);
    assert.match(readFileSync(join(dir, 'program.excalidraw'), 'utf8'), /TODO\(spec\)/); // left empty: starter
    assert.ok(!existsSync(join(dir, 'architecture.mmd')));
    const one = await (await ctx.get(`/api/specs/${id}`)).json();
    assert.deepEqual(one.diagrams.map((d) => [d.id, d.title]), [['architecture', 'Architecture'], ['program', 'Program design'], ['report-layout', 'Report layout']]);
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
    const again = await (await ctx.send('POST', '/api/specs', { project: 'webapp', title: 'Export to CSV', files: { testing: 'N/A: second draft' } })).json();
    assert.equal(again.id, 'export-to-csv-2');
    assert.equal(readFileSync(join(dir, 'spec.md'), 'utf8'), 'edited\n');

    const count = async () => (await (await ctx.get('/api/specs')).json()).items.length;
    const n = await count();
    const noteCount = async () => (await (await ctx.get('/api/inbox')).json()).pending.length;
    const notesBefore = await noteCount();
    for (const bad of [
      { project: 'nope', title: 'X', files: { testing: 'x' } },
      { project: 'webapp', title: '   ', files: { testing: 'x' } },
      { project: 'webapp', title: 'No testing section' },
      { project: 'webapp', title: 'Blank testing section', files: { testing: '  \n ' } },
      { title: 'No project', files: { testing: 'x' } },
      { project: 'webapp', title: 'Bad drawing', files: { testing: 'x' }, diagrams: [{ title: 'D', content: 'not json' }] },
      { project: 'webapp', title: 'Unnamed drawing', files: { testing: 'x' }, diagrams: [{ title: ' ', content: drawn }] },
    ]) {
      assert.equal((await ctx.send('POST', '/api/specs', bad)).status, 400, JSON.stringify(bad));
    }
    assert.equal((await ctx.send('POST', '/api/specs', { project: 'webapp', title: 'Forged', files: { testing: 'x' } }, {})).status, 403);
    assert.equal(await count(), n);
    assert.equal(await noteCount(), notesBefore);
    assert.throws(() => spec('draft', 'export-to-csv', '--title', 'again'), /already exists/);
  });

  test('a dropped tests-approval hold is not an approval', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'deck-drop-repo-'));
    const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.email=t@example.com', '-c', 'user.name=t', ...a], { stdio: 'pipe' });
    const inRepo = (...a) => execFileSync(join(ROOT, 'bin', 'fm-spec.sh'), a, { cwd: repo, env: ctx.fixture.env, stdio: 'pipe' }).toString();
    git('init', '-q');
    writeFileSync(join(repo, 'a.test'), 'assert 1\n');
    git('add', '.'); git('commit', '-qm', 'tests');
    spec('init', 'drop-case', '--title', 'Drop case', '--project', 'webapp');
    const d = join(ctx.fixture.home, 'data', 'drop-case', 'spec');
    writeFileSync(join(d, 'spec.md'), '# Drop case\n');
    writeFileSync(join(d, 'testing.md'), 'A test.\n');
    for (const n of ['architecture', 'program']) writeFileSync(join(d, `${n}.excalidraw`), scene(box('x', n)));
    writeFileSync(join(d, 'test-report.md'), '- a.test proves a thing\n');
    spec('issue', 'drop-case', 'https://github.com/acme/webapp/issues/9');
    inRepo('tests', 'drop-case', 'a.test');
    inRepo('test-review', 'drop-case', 'off');
    inRepo('request', 'drop-case', '--tests');
    const refused = (...a) => spawnSync(join(ROOT, 'bin', 'fm-spec.sh'), a, { cwd: repo, env: ctx.fixture.env }).stderr.toString();
    assert.match(refused('verify-tests', 'drop-case'), /not approved the recorded tests yet/);
    // The Waiting page's Drop closes the hold with no approval.
    execFileSync(join(ROOT, 'bin', 'fm-captain-hold.sh'), ['answers', '--any-origin', '--source', 'test'], { env: ctx.fixture.env, input: 'drop-case-tests-approval\tDrop this; no longer needed.\tDropped\tdone\n' });
    assert.match(refused('verify-tests', 'drop-case'), /never approved/);
  });

  test('a maximum-length description is kept whole in the draft and the worker-start note still files', async () => {
    const description = 'word '.repeat(800).trim();
    assert.equal(description.length, 3999);
    const res = await ctx.send('POST', '/api/specs', { project: 'webapp', title: 'Long ask', description, files: { testing: 'N/A: docs' } });
    assert.equal(res.status, 201);
    const { id, warning } = await res.json();
    assert.equal(warning, undefined);
    assert.equal(readFileSync(join(ctx.fixture.home, 'data', id, 'spec', 'description.md'), 'utf8').trim(), description);
    const notes = (await (await ctx.get('/api/inbox')).json()).pending.filter((n) => JSON.stringify(n).includes('Long ask'));
    assert.equal(notes.length, 1);
    assert.match(JSON.stringify(notes[0]), /description\.md/);
  });

  // A spec's approvals whose holds have aged out of the live backlog: the archive is the only record left.
  describe('approvals that left the live backlog', () => {
    const archived = (task, mode, label = 'Approve') => `\n## Archived 2026-12-11\n- [x] ${task} - Approve (repo: webapp) (kind: captain) (done 2026-12-11) (hold-kind: captain)\n  Resolution recorded by fm-captain-hold.\n  Resolution mode: ${mode}\n\n  Captain decision:\n  Task: ${task}\n  Answer as shown to the captain: ${label}\n  Answer: Approved.\n\n  Origin: ${task}\n`;
    const gone = (id, archive = '') => {
      const d = join(ctx.fixture.home, 'data', id, 'spec');
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, 'spec.json'), JSON.stringify({ schema: 'qm-spec.v1', task: id, title: id, project: 'webapp', decision: `${id}-spec-approval`, tests_decision: `${id}-tests-approval`, tests: { files: { 'a.test': 'x' } } }));
      writeFileSync(join(d, 'spec.md'), `# ${id}\n`);
      writeFileSync(join(d, 'testing.md'), 'A test.\n');
      if (archive) writeFileSync(join(ctx.fixture.home, 'data', 'done-archive.md'), `# Archive\n${archive}`);
    };
    const shown = async (id) => {
      const one = await (await ctx.get(`/api/specs/${id}`)).json();
      const row = (await (await ctx.get('/api/specs')).json()).items.find((i) => i.id === id);
      return { spec: one.state, tests: one.tests.state, listSpec: row.state, listTests: row.tests.state };
    };

    test('a spec and its tests whose approvals are archived as answered show approved', async () => {
      gone('arch-yes', archived('arch-yes-spec-approval', 'answered') + archived('arch-yes-tests-approval', 'answered', 'Approve tests'));
      assert.deepEqual(await shown('arch-yes'), { spec: 'approved', tests: 'approved', listSpec: 'approved', listTests: 'approved' });
    });

    test('a spec whose approval is archived as released, or was never recorded, shows draft', async () => {
      gone('arch-no', archived('arch-no-spec-approval', 'released') + archived('arch-no-tests-approval', 'released'));
      assert.deepEqual(await shown('arch-no'), { spec: 'draft', tests: 'draft', listSpec: 'draft', listTests: 'draft' });
      gone('arch-never');
      assert.deepEqual(await shown('arch-never'), { spec: 'draft', tests: 'draft', listSpec: 'draft', listTests: 'draft' });
    });
  });

  test('ids that are not specs are plain 404s', async () => {
    assert.equal((await ctx.get('/api/specs/nope')).status, 404);
    assert.equal((await ctx.get('/api/specs/..%2Fetc')).status, 404);
  });
});
