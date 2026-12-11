// The team spec server (deck/team), driven over HTTP with the real member CLI. docs/team-specs.md owns the contract.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startTeamServer } from '../team/server.mjs';
import { ROOT } from './fixture-home.mjs';

const MAIN = join(ROOT, 'deck', 'team', 'main.mjs');
const scene = (label) => JSON.stringify({ type: 'excalidraw', version: 2, elements: [{ type: 'rectangle', id: 'a', x: 0, y: 0, width: 10, height: 10, label: { text: label } }] });
const bundle = (over = {}) => ({
  title: 'Add single sign-on',
  project: 'webapp',
  issue: 'https://github.com/acme/webapp/issues/7',
  files: { spec: '# Add SSO\n', testing: 'One test per redirect branch.\n', report: '' },
  diagrams: [{ id: 'architecture', title: 'Architecture', content: scene('App') }, { id: 'program', title: 'Program design', content: scene('redirect') }],
  tests: { files: [] },
  states: { spec: 'draft', tests: 'none' },
  ...over,
});

// Every file under a directory with its content hash: "did this request change anything on disk".
const snapshot = (dir) => {
  const out = {};
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else out[p] = createHash('sha256').update(readFileSync(p)).digest('hex');
    }
  };
  walk(dir);
  return out;
};

describe('team spec server', () => {
  let srv, dataDir, parent, tok;
  const cli = (...args) => execFileSync(process.execPath, [MAIN, 'member', ...args], { env: { ...process.env, TEAM_DATA_DIR: dataDir }, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  // `member add` prints the token alone on stdout, once.
  const addMember = (name, ...flags) => cli('add', name, ...flags).trim();
  const call = (token, method, path, body) => fetch(srv.url + path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = async (res) => res.json();
  const put = (token, task, b, extra = {}) => call(token, 'PUT', `/v1/specs/${task}`, { bundle: b ?? bundle(), ...extra });

  before(async () => {
    parent = mkdtempSync(join(tmpdir(), 'team-server-'));
    dataDir = join(parent, 'data');
    mkdirSync(dataDir);
    srv = await startTeamServer({ dataDir, host: '127.0.0.1', port: 0 });
    tok = { alice: addMember('alice', '--admin'), bob: addMember('bob'), carol: addMember('carol') };
  });
  after(() => srv.close());

  test('member add prints one token and keeps only its hash; list never shows it; revoke takes effect on the next request', async () => {
    assert.match(tok.alice, /^qmt_[A-Za-z0-9_-]{43}$/);
    assert.notEqual(tok.alice, tok.bob);
    assert.ok(existsSync(join(dataDir, 'members.json')), 'member add wrote no members file');
    const members = readFileSync(join(dataDir, 'members.json'), 'utf8');
    for (const t of Object.values(tok)) assert.ok(!members.includes(t), 'the members file holds a raw token');
    assert.ok(!members.includes('qmt_'), 'the members file holds a token-looking string');
    for (const n of ['alice', 'bob', 'carol']) assert.ok(members.includes(n));
    const listed = cli('list');
    assert.ok(listed.includes('carol'));
    for (const t of Object.values(tok)) assert.ok(!listed.includes(t), 'member list printed a token');
    assert.equal((await call(tok.carol, 'GET', '/v1/me')).status, 200);
    cli('revoke', 'carol');
    assert.equal((await call(tok.carol, 'GET', '/v1/me')).status, 401);
    assert.equal((await call(tok.bob, 'GET', '/v1/me')).status, 200, 'revoking one member must not touch another');
    assert.deepEqual(await json(await call(tok.alice, 'GET', '/v1/me')), { member: 'alice', admin: true });
    assert.deepEqual(await json(await call(tok.bob, 'GET', '/v1/me')), { member: 'bob', admin: false });
  });

  test('no token, a wrong token, a revoked token, a token in the URL and a wrong scheme are all the same bare 401 and change nothing; healthz is open and bare', async () => {
    const before = snapshot(dataDir);
    const variants = [
      () => fetch(srv.url + '/v1/specs/sso-login', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bundle: bundle() }) }),
      () => call('qmt_' + 'x'.repeat(43), 'PUT', '/v1/specs/sso-login', { bundle: bundle() }),
      () => call(tok.carol, 'PUT', '/v1/specs/sso-login', { bundle: bundle() }), // revoked above
      () => fetch(`${srv.url}/v1/specs/sso-login?token=${tok.bob}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bundle: bundle() }) }),
      () => fetch(srv.url + '/v1/specs/sso-login', { method: 'PUT', headers: { authorization: `Basic ${tok.bob}`, 'content-type': 'application/json' }, body: JSON.stringify({ bundle: bundle() }) }),
      () => fetch(srv.url + '/v1/specs', { headers: { authorization: tok.bob } }), // no scheme at all
      () => fetch(`${srv.url}/v1/specs?token=${tok.bob}`),
    ];
    const bodies = new Set();
    for (const v of variants) {
      const res = await v();
      assert.equal(res.status, 401);
      bodies.add(await res.text());
    }
    assert.equal(bodies.size, 1, 'the refusals differ, which tells a guesser which part was wrong');
    assert.deepEqual(snapshot(dataDir), before);
    const health = await fetch(srv.url + '/healthz');
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true });
  });

  test('a member publishes only into their own namespace; another member cannot withdraw or delete it; an admin can delete; a body that names another owner is ignored', async () => {
    const res = await put(tok.bob, 'bob-spec', bundle({ title: 'Bob wants a cache' }), { owner: 'alice' });
    assert.equal(res.status, 200);
    const rev = (await json(res)).rev;
    assert.ok(rev !== undefined && rev !== null);
    const list = (await json(await call(tok.alice, 'GET', '/v1/specs'))).items;
    assert.deepEqual(list.filter((i) => i.task === 'bob-spec').map((i) => i.owner), ['bob']);
    assert.equal((await call(tok.alice, 'GET', '/v1/specs/alice/bob-spec')).status, 404, 'the body\'s owner was honoured');
    assert.equal((await call(tok.alice, 'POST', '/v1/specs/bob-spec/withdraw')).status, 404, 'withdraw acts only in the caller\'s own namespace');
    assert.ok(![200, 201, 204].includes((await call(tok.alice, 'PUT', '/v1/specs/bob/bob-spec', { bundle: bundle() })).status), 'there is no way to publish into another namespace');
    assert.equal((await put(tok.alice, 'alice-spec', bundle({ title: 'Alice' }))).status, 200);
    assert.equal((await call(tok.bob, 'DELETE', '/v1/specs/alice/alice-spec')).status, 403);
    assert.equal((await call(tok.alice, 'GET', '/v1/specs/alice/alice-spec')).status, 200, 'a refused delete removed the spec');
    assert.equal((await call(tok.alice, 'DELETE', '/v1/specs/bob/bob-spec')).status, 200, 'an admin may delete');
    assert.equal((await call(tok.bob, 'GET', '/v1/specs/bob/bob-spec')).status, 404);
  });

  test('a teammate lists and reads a shared spec with its approval states, drawings and test report', async () => {
    const b = bundle({ title: 'With states', files: { spec: '# S\n', testing: 't\n', report: 'Test report: three tests.\n' }, tests: { files: ['tests/a.test.mjs'] }, states: { spec: 'approved', tests: 'awaiting' } });
    assert.equal((await put(tok.alice, 'states-spec', b)).status, 200);
    const item = (await json(await call(tok.bob, 'GET', '/v1/specs'))).items.find((i) => i.task === 'states-spec');
    assert.equal(item.owner, 'alice');
    assert.equal(item.status, 'shared');
    assert.deepEqual(item.states, { spec: 'approved', tests: 'awaiting' });
    const one = await json(await call(tok.bob, 'GET', '/v1/specs/alice/states-spec'));
    assert.deepEqual(one.bundle.files, b.files);
    assert.deepEqual(one.bundle.diagrams.map((d) => d.id), ['architecture', 'program']);
    assert.deepEqual(one.bundle.tests.files, ['tests/a.test.mjs']);
    assert.deepEqual(one.comments, []);
  });

  test('a comment is stored under the caller\'s name, shows for everyone, and bad ones (empty, long, wrong stage, too many) are refused', async () => {
    assert.equal((await put(tok.alice, 'talk', bundle())).status, 200);
    const posted = await call(tok.bob, 'POST', '/v1/specs/alice/talk/comments', { text: 'Why not a library?', stage: 'spec', author: 'alice' });
    assert.equal(posted.status, 201);
    assert.equal((await json(posted)).comment.author, 'bob', 'the author was taken from the request body');
    const tests = await call(tok.alice, 'POST', '/v1/specs/alice/talk/comments', { text: 'Add a negative test.', stage: 'tests' });
    assert.equal(tests.status, 201);
    for (const t of [tok.alice, tok.bob]) {
      const one = await json(await call(t, 'GET', '/v1/specs/alice/talk'));
      assert.deepEqual(one.comments.map((c) => [c.author, c.stage, c.text]), [['bob', 'spec', 'Why not a library?'], ['alice', 'tests', 'Add a negative test.']]);
      assert.ok(one.comments.every((c) => c.id && c.at));
    }
    assert.equal((await json(await call(tok.bob, 'GET', '/v1/specs'))).items.find((i) => i.task === 'talk').commentCount, 2);
    for (const bad of [{ text: '', stage: 'spec' }, { text: '   ', stage: 'spec' }, { text: 'x'.repeat(1501), stage: 'spec' }, { text: 'ok', stage: 'deploy' }, { stage: 'spec' }, 'text']) {
      assert.equal((await call(tok.bob, 'POST', '/v1/specs/alice/talk/comments', bad)).status, 400, JSON.stringify(bad).slice(0, 60));
    }
    assert.equal((await call(tok.bob, 'POST', '/v1/specs/alice/no-such/comments', { text: 'hi', stage: 'spec' })).status, 404);
    let refused = 0;
    for (let i = 0; i < 520 && !refused; i++) {
      const res = await call(tok.bob, 'POST', '/v1/specs/alice/talk/comments', { text: `c${i}`, stage: 'spec' });
      if (res.status >= 400) refused = res.status;
    }
    assert.ok(refused >= 400, 'there is no cap on comments per spec');
    assert.equal((await json(await call(tok.bob, 'GET', '/v1/specs/alice/talk'))).comments.length, 500);
  });

  test('withdrawing hides the spec from others but the owner keeps it and its comments; sharing again restores them; delete erases every trace', async () => {
    assert.equal((await put(tok.alice, 'hide-me', bundle({ title: 'Quietly unshared SENTINEL-TITLE' }))).status, 200);
    assert.equal((await call(tok.bob, 'POST', '/v1/specs/alice/hide-me/comments', { text: 'keep me', stage: 'spec' })).status, 201);
    const w = await call(tok.alice, 'POST', '/v1/specs/hide-me/withdraw');
    assert.equal(w.status, 200);
    assert.equal((await json(await call(tok.bob, 'GET', '/v1/specs'))).items.some((i) => i.task === 'hide-me'), false);
    assert.equal((await call(tok.bob, 'GET', '/v1/specs/alice/hide-me')).status, 404);
    const mine = (await json(await call(tok.alice, 'GET', '/v1/specs'))).items.find((i) => i.task === 'hide-me');
    assert.equal(mine.status, 'withdrawn');
    const own = await json(await call(tok.alice, 'GET', '/v1/specs/alice/hide-me'));
    assert.deepEqual(own.comments.map((c) => c.text), ['keep me']);
    assert.equal((await put(tok.alice, 'hide-me', bundle({ title: 'Quietly unshared SENTINEL-TITLE' }), { baseRev: own.rev })).status, 200);
    const back = await json(await call(tok.bob, 'GET', '/v1/specs/alice/hide-me'));
    assert.equal(back.status, 'shared');
    assert.deepEqual(back.comments.map((c) => c.text), ['keep me']);
    assert.equal((await call(tok.alice, 'DELETE', '/v1/specs/alice/hide-me')).status, 200);
    assert.equal((await call(tok.alice, 'GET', '/v1/specs/alice/hide-me')).status, 404);
    const left = Object.entries(snapshot(dataDir)).filter(([p]) => readFileSync(p, 'utf8').includes('SENTINEL-TITLE'));
    assert.deepEqual(left, [], 'a deleted spec is still on disk');
  });

  test('a push naming a stale server revision is 409 and overwrites nothing', async () => {
    const first = await json(await put(tok.alice, 'race', bundle({ title: 'First' })));
    const second = await put(tok.alice, 'race', bundle({ title: 'Second' }), { baseRev: first.rev });
    assert.equal(second.status, 200);
    const secondRev = (await json(second)).rev;
    assert.notEqual(secondRev, first.rev);
    const stale = await put(tok.alice, 'race', bundle({ title: 'Stale' }), { baseRev: first.rev });
    assert.equal(stale.status, 409);
    assert.equal((await put(tok.alice, 'race', bundle({ title: 'No base' }))).status, 409, 'a push that names no revision overwrote an existing spec');
    const now = await json(await call(tok.bob, 'GET', '/v1/specs/alice/race'));
    assert.equal(now.bundle.title, 'Second');
    assert.equal(now.rev, secondRev);
  });

  test('an invalid drawing, an oversized bundle, a task id with path characters and other malformed bodies are refused without touching any spec', async () => {
    const keep = await json(await call(tok.bob, 'GET', '/v1/specs/alice/race'));
    const before = snapshot(dataDir);
    const parentBefore = readdirSync(parent);
    const bad = [
      ['/v1/specs/new-one', { bundle: bundle({ diagrams: [{ id: 'architecture', title: 'A', content: 'not json' }] }) }, [400]],
      ['/v1/specs/new-one', { bundle: bundle({ diagrams: [{ id: '../evil', title: 'A', content: scene('x') }] }) }, [400]],
      ['/v1/specs/new-one', { bundle: bundle({ files: { spec: 'x'.repeat(9 * 1024 * 1024), testing: 't', report: '' } }) }, [400, 413]],
      ['/v1/specs/new-one', { bundle: bundle({ states: { spec: 'maybe', tests: 'none' } }) }, [400]],
      ['/v1/specs/new-one', { bundle: 'nope' }, [400]],
      ['/v1/specs/..%2Fescape', { bundle: bundle() }, [400, 404]],
      ['/v1/specs/a%2Fb', { bundle: bundle() }, [400, 404]],
      ['/v1/specs/' + 'x'.repeat(200), { bundle: bundle() }, [400, 404]],
    ];
    for (const [path, body, ok] of bad) {
      const res = await call(tok.alice, 'PUT', path, body);
      assert.ok(ok.includes(res.status), `${path.slice(0, 40)} gave ${res.status}`);
    }
    const garbage = await fetch(srv.url + '/v1/specs/new-one', { method: 'PUT', headers: { authorization: `Bearer ${tok.alice}`, 'content-type': 'application/json' }, body: '{not json' });
    assert.equal(garbage.status, 400);
    assert.deepEqual(snapshot(dataDir), before);
    assert.deepEqual(readdirSync(parent), parentBefore, 'something was written outside the data directory');
    assert.deepEqual(await json(await call(tok.bob, 'GET', '/v1/specs/alice/race')), keep);
  });
});
