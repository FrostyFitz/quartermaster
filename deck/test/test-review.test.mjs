// The test review and conformance review on the Spec page: the server payload carries their state,
// the Approve tests revision covers test-review.md, and the toggles run fm-spec.sh and report its errors.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createRecords } from '../server/records.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const dist = mkdtempSync(join(tmpdir(), 'deck-dist-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>deck</title>');

describe('test review and conformance review on a spec', () => {
  let ctx;
  const specDir = () => join(ctx.fixture.home, 'data', 'sso-login', 'spec');
  const spec = (...args) => execFileSync(join(ROOT, 'bin', 'fm-spec.sh'), args, { env: ctx.fixture.env, stdio: 'pipe' }).toString();
  const scene = (...elements) => JSON.stringify({ type: 'excalidraw', version: 2, elements });
  const box = (id, label) => ({ type: 'rectangle', id, x: 0, y: 0, width: 120, height: 60, label: { text: label } });
  const one = async () => (await ctx.get('/api/specs/sso-login')).json();
  const toggle = (what, value) => ctx.send('POST', `/api/specs/sso-login/${what}`, { value, requestId: `t-${Math.random()}` });

  before(async () => {
    const fixture = makeHome();
    const deck = await startServer({ records: createRecords({ root: ROOT, home: fixture.home, env: fixture.env }), distDir: dist, host: '127.0.0.1', port: 0 });
    const origin = `http://127.0.0.1:${deck.port}`;
    ctx = {
      deck, fixture,
      get: (p) => fetch(origin + p, { headers: { connection: 'close' } }),
      send: (method, p, body, headers = { origin }) => fetch(origin + p, { method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }),
    };
    spec('init', 'sso-login', '--title', 'Add single sign-on', '--project', 'webapp');
    writeFileSync(join(specDir(), 'spec.md'), '# Add SSO\n\n## Acceptance criteria\n- Login redirects\n');
    writeFileSync(join(specDir(), 'testing.md'), 'One test per redirect branch.\n');
    writeFileSync(join(specDir(), 'architecture.excalidraw'), scene(box('b', 'Browser')));
    writeFileSync(join(specDir(), 'program.excalidraw'), scene(box('r', 'redirect')));
    spec('issue', 'sso-login', 'https://github.com/acme/webapp/issues/7');
  });
  after(() => ctx.deck.close());

  test('the payload says what applies and where it was set, before any review exists', async () => {
    const cur = await one();
    assert.equal(cur.testReview.state, 'none');
    assert.equal(cur.testReview.effective, 'on');
    assert.equal(cur.testReview.source, 'default');
    assert.equal(cur.conformance.effective, 'off');
    assert.equal(cur.conformance.source, 'default');
  });

  test('the toggles run fm-spec.sh, take effect at the spec level and need the deck origin', async () => {
    assert.equal((await toggle('conformance', 'on')).status, 200);
    const cur = await one();
    assert.equal(cur.conformance.effective, 'on');
    assert.equal(cur.conformance.source, 'spec');
    assert.equal((await toggle('test-review', 'off')).status, 200);
    assert.equal((await one()).testReview.effective, 'off');
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/conformance', { value: 'on', requestId: 'x' }, {})).status, 403);
  });

  test('a bad value is refused with the script\'s own words', async () => {
    const res = await toggle('conformance', 'sometimes');
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /on|off/);
  });

  test('a recorded review shows its summary, goes stale with the tests, and changes the Approve tests revision', async () => {
    await toggle('test-review', 'on');
    writeFileSync(join(specDir(), 'test-report.md'), '## Tests\n- a.test\n');
    const repo = mkdtempSync(join(tmpdir(), 'deck-repo-'));
    const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { stdio: 'pipe' });
    writeFileSync(join(repo, 'a.test'), 'assert 1\n');
    git('init', '-q');
    git('add', '.');
    git('commit', '-qm', 'tests');
    spec('tests', 'sso-login', join(repo, 'a.test'));
    const before = (await one()).tests.rev;

    // Written by hand, never recorded: not a review.
    writeFileSync(join(specDir(), 'test-review.md'), 'Summary: hand written.\n\n| ID | verdict |\n');
    const unrecorded = (await one()).testReview;
    assert.equal(unrecorded.state, 'none');
    assert.equal(unrecorded.summary, '');
    assert.equal(unrecorded.full, '');

    const report = join(repo, 'review.md');
    writeFileSync(report, 'Summary: AC1 is covered.\n\n| ID | verdict |\n|---|---|\n| AC1 | covered |\n');
    spec('review', 'sso-login', 'test', '--reviewer', 'sso-reviewer', '--file', report);
    const cur = await one();
    assert.notEqual(cur.tests.rev, before);
    assert.equal(cur.testReview.state, 'ready');
    assert.match(cur.testReview.summary, /AC1 is covered/);
    assert.match(cur.testReview.full, /\| AC1 \| covered \|/);

    writeFileSync(join(repo, 'a.test'), 'assert 2\n');
    git('commit', '-qam', 'revise');
    spec('tests', 'sso-login', join(repo, 'a.test'));
    const stale = (await one()).testReview;
    assert.equal(stale.state, 'stale');
    assert.equal(stale.full, '');
  });
});
