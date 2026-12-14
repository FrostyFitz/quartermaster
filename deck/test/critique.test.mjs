// The Critique spec button's server side: it files a note and a request record, never starts a worker,
// and the critique's state is derived from the files in the spec folder.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createRecords } from '../server/records.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const dist = mkdtempSync(join(tmpdir(), 'deck-dist-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>deck</title>');

describe('critique of a spec', () => {
  let ctx;
  const specDir = () => join(ctx.fixture.home, 'data', 'sso-login', 'spec');
  const spec = (...args) => execFileSync(join(ROOT, 'bin', 'fm-spec.sh'), args, { env: ctx.fixture.env, stdio: 'pipe' }).toString();
  const scene = (...elements) => JSON.stringify({ type: 'excalidraw', version: 2, elements });
  const box = (id, label) => ({ type: 'rectangle', id, x: 0, y: 0, width: 120, height: 60, label: { text: label } });
  const one = async () => (await ctx.get('/api/specs/sso-login')).json();
  const critique = () => ctx.send('POST', '/api/specs/sso-login/critique', { requestId: `crit-${Math.random()}` });
  const notes = async () => JSON.stringify((await (await ctx.get('/api/inbox')).json()).pending);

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
    writeFileSync(join(specDir(), 'spec.md'), '# Add SSO\n\n## What changes\nLogin goes through the identity provider.\n');
    writeFileSync(join(specDir(), 'testing.md'), 'One test per redirect branch.\n');
    writeFileSync(join(specDir(), 'architecture.excalidraw'), scene(box('b', 'Browser')));
    writeFileSync(join(specDir(), 'program.excalidraw'), scene(box('r', 'redirect')));
    spec('issue', 'sso-login', 'https://github.com/acme/webapp/issues/7');
  });
  after(() => ctx.deck.close());

  test('a spec that is not awaiting approval cannot be critiqued, and an unknown one is not found', async () => {
    assert.equal((await one()).critique.state, 'none');
    assert.equal((await critique()).status, 409);
    assert.equal((await ctx.send('POST', '/api/specs/nope/critique', { requestId: 'x' })).status, 404);
    assert.equal(existsSync(join(specDir(), 'critique-request.json')), false);
  });

  test('requesting a critique records the request and files one note whose first line names the spec', async () => {
    spec('request', 'sso-login');
    const cur = await one();
    const res = await critique();
    assert.equal(res.status, 201);
    const req = JSON.parse(readFileSync(join(specDir(), 'critique-request.json'), 'utf8'));
    assert.equal(req.rev, cur.rev);
    assert.ok(Date.parse(req.requested_at) > 0);
    assert.match(await notes(), /Critique requested for spec sso-login/);
    const c = (await one()).critique;
    assert.equal(c.state, 'requested');
    assert.equal(c.findings, '');
    assert.equal((await one()).state, 'awaiting');
  });

  test('a second request while one is pending is refused', async () => {
    assert.equal((await critique()).status, 409);
    writeFileSync(join(specDir(), 'critique.working'), '');
    assert.equal((await one()).critique.state, 'in-progress');
    assert.equal((await critique()).status, 409);
  });

  test('the critique is ready once critique.md is newer than the request, with its findings and written time', async () => {
    writeFileSync(join(specDir(), 'critique.md'), '- The rollback step is missing.\n');
    const later = new Date(Date.now() + 5000);
    utimesSync(join(specDir(), 'critique.md'), later, later);
    const c = (await one()).critique;
    assert.equal(c.state, 'ready');
    assert.match(c.findings, /rollback step is missing/);
    assert.equal(c.written, later.toISOString());
    assert.equal(c.stale, false);
  });

  test('a critique goes stale when the spec changes, and a new request is then accepted', async () => {
    writeFileSync(join(specDir(), 'spec.md'), '# Add SSO\n\nChanged after the critique.\n');
    assert.equal((await one()).critique.stale, true);
    assert.equal((await critique()).status, 201);
    assert.equal((await one()).critique.state, 'requested');
  });

  test('a critique never gates approval: Approve spec still works', async () => {
    const cur = await one();
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/approve', { rev: cur.rev })).status, 200);
    assert.equal((await one()).state, 'approved');
  });

  test('the request needs the deck origin like every other write', async () => {
    assert.equal((await ctx.send('POST', '/api/specs/sso-login/critique', { requestId: 'x' }, {})).status, 403);
  });
});
