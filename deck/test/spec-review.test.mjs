// A spec reviewed as a pull request in a separate specs repository: showing its comments, posting the owner's,
// batching edits into commits, and approving by merge. The specs repository is acme/specs, served by fake-gh.mjs;
// the real bin/fm-spec.sh publish/approve/settle (their own shell tests cover them) are stood in for by `exec` here.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createRecords, run } from '../server/records.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const dist = mkdtempSync(join(tmpdir(), 'deck-dist-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>deck</title>');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PR = 'https://github.com/acme/specs/pull/12';

describe('spec review on GitHub', () => {
  let ctx;
  const specDir = () => join(ctx.fixture.home, 'data', 'sso-login', 'spec');
  const specJson = () => JSON.parse(readFileSync(join(specDir(), 'spec.json'), 'utf8'));
  const scene = (...elements) => JSON.stringify({ type: 'excalidraw', version: 2, elements });
  const box = (id, label, x = 0) => ({ type: 'rectangle', id, x, y: 0, width: 120, height: 60, label: { text: label } });
  const bin = (name, ...args) => execFileSync(join(ROOT, 'bin', name), args, { env: ctx.fixture.env, stdio: 'pipe' }).toString();
  // What the stand-ins for fm-spec.sh publish|approve|settle were asked to do, in order, and how the next one should go.
  let calls;
  let outcome;
  const closeHold = (id) => execFileSync(join(ROOT, 'bin', 'fm-captain-hold.sh'), ['answers', '--any-origin', '--source', 'test'], {
    env: ctx.fixture.env, input: `${id}-spec-approval\tSpec approved by the merge\tApprove spec\tdone\n`, stdio: 'pipe',
  });
  // A finished spec for `id`, already linked to the specs repository's PR and waiting on the owner.
  const setup = (id, title) => {
    const dir = join(ctx.fixture.home, 'data', id, 'spec');
    bin('fm-spec.sh', 'init', id, '--title', title, '--project', 'webapp');
    writeFileSync(join(dir, 'spec.md'), '# Add SSO\n\n## What changes\nLogin goes through the identity provider.\n');
    writeFileSync(join(dir, 'testing.md'), 'One test per redirect branch.\n');
    writeFileSync(join(dir, 'architecture.excalidraw'), scene(box('b', 'Browser'), box('a', 'App', 300)));
    writeFileSync(join(dir, 'program.excalidraw'), scene(box('r', 'redirect')));
    bin('fm-spec.sh', 'issue', id, 'https://github.com/acme/webapp/issues/7');
    const j = JSON.parse(readFileSync(join(dir, 'spec.json'), 'utf8'));
    writeFileSync(join(dir, 'spec.json'), JSON.stringify({ ...j, review: { repo: 'acme/specs', branch: `spec/${id}`, number: 12, url: PR } }, null, 2));
    bin('fm-spec.sh', 'request', id);
  };
  const ghLog = () => (existsSync(ctx.fixture.ghLog) ? readFileSync(ctx.fixture.ghLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  const ghWrites = () => ghLog().filter((c) => c.args[0] !== 'api' || c.args[1] !== 'graphql');
  const approvalNotes = async (id) => (await (await ctx.get('/api/inbox')).json()).pending.filter((n) => JSON.stringify(n).includes(`backlog item ${id}-spec-approval`));
  const review = async () => (await (await ctx.get('/api/specs/sso-login')).json()).review;
  const post = (body, on) => ctx.send('POST', '/api/specs/sso-login/review/comments', { body, on });

  before(async () => {
    const fixture = makeHome();
    Object.assign(fixture.env, { DECK_SPEC_REVIEW_TTL_MS: '0', DECK_SPEC_SYNC_MS: '60' }); // no cache, a short edit-batching wait
    writeFileSync(join(fixture.home, 'config', 'spec-repo'), 'acme/specs\n');
    const exec = async (cmd, args, opts) => {
      if (cmd.endsWith('fm-spec.sh') && ['publish', 'approve', 'settle'].includes(args[0])) {
        calls.push(args.join(' '));
        appendFileSync(fixture.ghLog, `${JSON.stringify({ args: [`(fm-spec.sh ${args[0]})`] })}\n`);
        if (outcome.fail) throw Object.assign(new Error(outcome.fail), { stdout: outcome.fail });
        if (args[0] !== 'publish') closeHold(args[1]);
        return '';
      }
      return run(cmd, args, opts);
    };
    const deck = await startServer({ records: createRecords({ root: ROOT, home: fixture.home, env: fixture.env, exec }), distDir: dist, host: '127.0.0.1', port: 0 });
    const origin = `http://127.0.0.1:${deck.port}`;
    ctx = {
      deck, fixture, origin,
      get: (p) => fetch(origin + p, { headers: { connection: 'close' } }),
      send: (method, p, body, headers = { origin }) => fetch(origin + p, { method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }),
    };
    setup('sso-login', 'Add single sign-on');
  });
  after(() => ctx.deck.close());
  beforeEach(() => { calls = []; outcome = {}; ctx.fixture.env.FAKE_GH_SPEC_STATE = 'OPEN'; });

  test('a spec with a PR shows its link and state, and the PR comments land where they were made', async () => {
    const r = await review();
    assert.equal(r.url, PR);
    assert.equal(r.repo, 'acme/specs');
    assert.equal(r.state, 'open');
    const line = r.threads.find((t) => t.kind === 'line' && t.file === 'spec.md');
    assert.equal(line.line, 4);
    assert.equal(line.quote, 'Login goes through the identity provider.');
    assert.equal(line.id, '501');
    assert.deepEqual(line.comments.map((c) => [c.author, c.body]), [['li', 'Which provider do we mean?'], ['fitz', 'Okta.']]);
    const tests = r.threads.find((t) => t.kind === 'line' && t.file === 'testing.md');
    assert.equal(tests.line, 1);
    assert.equal(tests.resolved, true);
    const arch = r.threads.find((t) => t.kind === 'diagram' && t.diagram === 'architecture');
    assert.equal(arch.comments[0].body, 'The app should talk to the identity provider, not the browser.', 'the Deck marker is not shown');
    const prog = r.threads.find((t) => t.kind === 'diagram' && t.diagram === 'program');
    assert.equal(prog.comments[0].body, 'Name the callback handler.', 'a leading [drawing] tag is not shown');
    const general = r.threads.filter((t) => t.kind === 'general').map((t) => t.comments[0].body);
    assert.ok(general.includes('Overall this looks good.'));
    assert.ok(general.some((b) => b.includes('Not a drawing this spec has.')), 'a tag naming no drawing stays a general comment');
  });

  test('a spec with no PR offers one only when it has a repository, and a local spec shows nothing', async () => {
    const fresh = await (await ctx.send('POST', '/api/specs', { project: 'webapp', title: 'Second idea', files: { testing: 'N/A: x' } })).json();
    const shown = await (await ctx.get(`/api/specs/${fresh.id}`)).json();
    assert.equal(shown.review.state, 'none');
    assert.equal(shown.review.repo, 'acme/specs');
    const local = await (await ctx.send('POST', '/api/specs', { project: 'webapp', title: 'Private idea', local: true, files: { testing: 'N/A: x' } })).json();
    assert.equal(JSON.parse(readFileSync(join(ctx.fixture.home, 'data', local.id, 'spec', 'spec.json'), 'utf8')).local, true);
    assert.equal((await (await ctx.get(`/api/specs/${local.id}`)).json()).review, null);
    writeFileSync(join(ctx.fixture.home, 'data', 'projects.md'), '- webapp [no-mistakes specs=none] - the web app\n- storefront - the shop\n');
    const list = await (await ctx.get('/api/specs')).json();
    assert.deepEqual(list.specRepos, { storefront: 'acme/specs' }, 'New spec offers "keep local" only for a project that has a repository');
    writeFileSync(join(ctx.fixture.home, 'data', 'projects.md'), '- webapp - the web app\n- storefront - the shop\n');
  });

  test('a line comment pushes the pending edits first, then posts to the PR with the path, line and head commit', async () => {
    const res = await post('Name the provider here.', { kind: 'line', file: 'spec.md', line: 4 });
    assert.equal(res.status, 201);
    assert.deepEqual(calls, ['publish sso-login']);
    const log = ghLog();
    const at = (pred) => log.findIndex(pred);
    const publish = at((c) => c.args[0] === '(fm-spec.sh publish)');
    const api = at((c) => c.args.join(' ').includes('repos/acme/specs/pulls/12/comments') && !c.args.join(' ').includes('/replies'));
    assert.ok(publish >= 0 && api > publish, 'the edits reach the PR before the comment does');
    const joined = log[api].args.join(' ');
    assert.match(joined, /path=webapp\/sso-login\/spec\.md/);
    assert.match(joined, /line=4/);
    assert.match(joined, /commit_id=abc12def/);
    assert.match(joined, /body=Name the provider here\./);
  });

  test('a drawing comment is a whole-PR comment that carries the marker; a spec-wide one does not', async () => {
    assert.equal((await post('Add a retry arrow.', { kind: 'diagram', diagram: 'architecture' })).status, 201);
    assert.equal((await post('Ship it after the tests.', { kind: 'general' })).status, 201);
    const comments = ghWrites().filter((c) => c.args[0] === 'pr' && c.args[1] === 'comment');
    assert.equal(comments.length, 2);
    for (const c of comments) assert.deepEqual(c.args.slice(2, 5), ['12', '-R', 'acme/specs']);
    assert.equal(comments[0].stdin, '<!-- qm-diagram:architecture -->\nAdd a retry arrow.');
    assert.equal(comments[1].stdin, 'Ship it after the tests.');
    const bad = await post('x', { kind: 'diagram', diagram: 'no-such-drawing' });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /drawing/);
  });

  test('a reply posts into the thread it answers', async () => {
    assert.equal((await post('Agreed, Okta.', { kind: 'reply', thread: '501' })).status, 201);
    const reply = ghWrites().find((c) => c.args.join(' ').includes('repos/acme/specs/pulls/12/comments/501/replies'));
    assert.ok(reply, 'no reply call');
    assert.match(reply.args.join(' '), /body=Agreed, Okta\./);
  });

  test('empty and oversized comments, an unknown thread and a line outside the file are refused with a reason, and nothing is posted', async () => {
    const before = ghWrites().length;
    const cases = [
      [{ body: '   ', on: { kind: 'general' } }, /comment/],
      [{ body: 'x'.repeat(1501), on: { kind: 'general' } }, /1500/],
      [{ body: 'hi', on: { kind: 'line', file: 'spec.md', line: 999 } }, /line 999/],
      [{ body: 'hi', on: { kind: 'line', file: 'secrets.md', line: 1 } }, /spec\.md|testing\.md/],
      [{ body: 'hi', on: { kind: 'reply', thread: '12345' } }, /thread/],
    ];
    for (const [b, re] of cases) {
      const res = await post(b.body, b.on);
      assert.equal(res.status, 400, JSON.stringify(b.on));
      assert.match((await res.json()).error, re);
    }
    assert.equal(ghWrites().length, before, 'a refused comment reached GitHub');
  });

  test('a failed push shows gh\'s own reason and the comment is not posted', async () => {
    outcome = { fail: 'remote: protected branch hook declined' };
    const before = ghWrites().length;
    const posted = () => ghWrites().filter((c) => c.args.join(' ').includes('pulls/12/comments')).length;
    const postedBefore = posted();
    const res = await post('hi', { kind: 'line', file: 'spec.md', line: 4 });
    assert.ok(res.status >= 400);
    assert.match((await res.json()).error, /protected branch hook declined/);
    assert.equal(posted(), postedBefore);
    assert.equal(ghWrites().length, before + 1, 'only the marker for the failed publish');
  });

  test('saves from the Deck are batched into one publish, and a failed publish shows its message until the next one works', async () => {
    const save = async (file, content) => {
      const cur = await (await ctx.get('/api/specs/sso-login')).json();
      const hash = cur.files[file].hash;
      return ctx.send('PUT', `/api/specs/sso-login/files/${file}`, { content, baseHash: hash });
    };
    for (const n of [1, 2, 3]) assert.equal((await save('testing', `One test per redirect branch, edit ${n}.\n`)).status, 200);
    assert.equal((await review()).sync.state, 'pending');
    await wait(400);
    assert.deepEqual(calls, ['publish sso-login'], 'three saves made one publish');
    assert.equal((await review()).sync.state, 'synced');
    outcome = { fail: 'push rejected: the specs branch moved' };
    assert.equal((await save('testing', 'One more edit.\n')).status, 200);
    await wait(400);
    const r = await review();
    assert.equal(r.sync.state, 'failed');
    assert.match(r.sync.error, /push rejected: the specs branch moved/);
    outcome = {};
    const again = await ctx.send('POST', '/api/specs/sso-login/review/publish', {});
    assert.equal(again.status, 200);
    assert.equal((await review()).sync.state, 'synced');
  });

  test('closing the PR without merging is shown as not an approval and leaves the approval open', async () => {
    ctx.fixture.env.FAKE_GH_SPEC_STATE = 'CLOSED';
    const r = await review();
    assert.equal(r.state, 'closed');
    assert.equal((await (await ctx.get('/api/specs/sso-login')).json()).state, 'awaiting');
    assert.deepEqual(calls, [], 'a closed PR must not settle the approval');
  });

  test('approving a spec with an open PR runs approve, which merges it and closes the hold; a stale revision is refused first', async () => {
    const cur = await (await ctx.get('/api/specs/sso-login')).json();
    const stale = await ctx.send('POST', '/api/specs/sso-login/approve', { rev: 'stale' });
    assert.equal(stale.status, 409);
    assert.deepEqual(calls, []);
    outcome = { fail: 'Pull request is not mergeable: required review is missing' };
    const refused = await ctx.send('POST', '/api/specs/sso-login/approve', { rev: cur.rev });
    assert.ok(refused.status >= 400);
    assert.match((await refused.json()).error, /required review is missing/);
    assert.equal((await (await ctx.get('/api/specs/sso-login')).json()).state, 'awaiting');
    outcome = {};
    const ok = await ctx.send('POST', '/api/specs/sso-login/approve', { rev: cur.rev });
    assert.equal(ok.status, 200);
    assert.deepEqual(calls.slice(-1), ['approve sso-login']);
    assert.equal((await (await ctx.get('/api/specs/sso-login')).json()).state, 'approved');
    assert.equal((await approvalNotes('sso-login')).length, 1, 'Quartermaster gets exactly one note for the approval');
  });

  test('a PR merged by someone else is settled once and the spec shows as approved', async () => {
    setup('api-keys', 'Add API keys');
    ctx.fixture.env.FAKE_GH_SPEC_STATE = 'MERGED';
    assert.equal((await (await ctx.get('/api/specs/api-keys')).json()).review.state, 'merged');
    await wait(300);
    await ctx.get('/api/specs/api-keys');
    await wait(300);
    assert.deepEqual(calls, ['settle api-keys']);
    assert.equal((await (await ctx.get('/api/specs/api-keys')).json()).state, 'approved');
    assert.equal((await approvalNotes('api-keys')).length, 1, 'Quartermaster gets exactly one note for the merge');
  });
});
