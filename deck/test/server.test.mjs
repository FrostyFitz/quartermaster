import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { resolveBind, startServer } from '../server/app.mjs';
import { createRecords, projectFleet } from '../server/records.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const dist = mkdtempSync(join(tmpdir(), 'deck-dist-'));
mkdirSync(join(dist, 'assets'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>deck</title>');
writeFileSync(join(dist, 'assets', 'app.js'), 'console.log(1)');

async function boot({ token = '', fixture = makeHome() } = {}) {
  const deck = await startServer({
    records: createRecords({ root: ROOT, home: fixture.home, env: fixture.env }),
    distDir: dist,
    host: '127.0.0.1',
    port: 0,
    token,
  });
  const origin = `http://127.0.0.1:${deck.port}`;
  return { deck, origin, home: fixture.home, get: (p, init) => fetch(origin + p, init), post: (p, body, headers = { origin }) => fetch(origin + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }) };
}

describe('fleet records', () => {
  let ctx;
  before(async () => { ctx = await boot(); });
  after(() => ctx.deck.close());

  test('waiting, workers and queue come from the home records', async () => {
    const fleet = await (await ctx.get('/api/fleet')).json();
    assert.deepEqual(fleet.waiting.decisions.map((d) => d.id), ['pick-db']);
    assert.equal(fleet.waiting.decisions[0].holdReason, 'Postgres or ClickHouse for the reporting tables?');
    assert.deepEqual(fleet.waiting.questions.map((q) => q.workerId), ['api-shape']);
    assert.deepEqual(fleet.waiting.prs.map((p) => p.url), ['https://github.com/acme/webapp/pull/41']);
    assert.deepEqual(fleet.workers.map((w) => w.id).sort(), ['api-shape', 'dark-mode', 'flaky-ci']);
    assert.equal(fleet.workers.find((w) => w.id === 'flaky-ci').state, 'working');
    assert.deepEqual(fleet.workers.find((w) => w.id === 'flaky-ci').summary.happened, ['Working: reproduced the race, writing the fix']);
    assert.equal(fleet.workers.find((w) => w.id === 'dark-mode').summary.why, null);
    assert.deepEqual(['api-shape', 'dark-mode', 'flaky-ci'].map((id) => fleet.workers.find((w) => w.id === id).summary.badge), ['Waiting on you', 'PR ready', 'Working']);
    // The queue keeps backlog order, leaves out held items, and carries blockers.
    assert.deepEqual(fleet.queue.map((q) => q.id), ['sso-login', 'invoice-pdf', 'invoice-email']);
    assert.equal(fleet.queue[2].blockedBy, 'invoice-pdf');
  });

  test('no filesystem paths leak into the API', async () => {
    const text = await (await ctx.get('/api/fleet')).text();
    assert.ok(!text.includes(ctx.home), 'home path must not be served');
  });

  test('the home is named by its folder, or by the configured agent name when there is one', async () => {
    const fleet = await (await ctx.get('/api/fleet')).json();
    assert.equal(fleet.home, ctx.home.split('/').pop());
    const named = makeHome({ populated: false });
    writeFileSync(join(named.home, 'config', 'agent.md'), '---\nname: "Harbor Mate"\naddress: Captain\n---\n');
    const ctx2 = await boot({ fixture: named });
    try {
      assert.equal((await (await ctx2.get('/api/fleet')).json()).home, 'Harbor Mate');
    } finally { await ctx2.deck.close(); }
  });

  test('an empty home yields empty sections, not an error', async () => {
    const empty = await boot({ fixture: makeHome({ populated: false }) });
    try {
      const fleet = await (await empty.get('/api/fleet')).json();
      assert.deepEqual([fleet.workers, fleet.queue, fleet.waiting.decisions, fleet.waiting.prs], [[], [], [], []]);
    } finally { await empty.deck.close(); }
  });
});

test('projectFleet marks a PR ready only when the last report says done', () => {
  const task = (id, last, state) => ({ id, pr: { url: `https://x/pull/${id.length}` }, current_state: { state }, paths: { status_log: { last_event: { state: last, age_seconds: 5 } } }, hints: {} });
  const out = projectFleet({ generated: '2026-12-04T00:00:00Z', fm_home: '/h/home', backlog: { records: [] }, tasks: [task('a', 'done', 'unknown'), task('bb', 'working', 'working'), task('ccc', 'done', 'blocked')] });
  assert.deepEqual(out.waiting.prs.map((p) => p.id), ['a']);
});

describe('messages and activity', () => {
  let ctx;
  before(async () => { ctx = await boot(); });
  after(() => ctx.deck.close());

  test('a posted message lands in the inbox exactly once per request id', async () => {
    const body = { text: 'Please look at the login bug first', requestId: 'req-1' };
    const first = await ctx.post('/api/messages', body);
    assert.equal(first.status, 201);
    const second = await ctx.post('/api/messages', body);
    assert.equal(second.status, 201);
    assert.equal((await second.json()).outcome, 'replay');
    const inbox = await (await ctx.get('/api/inbox')).json();
    assert.equal(inbox.pending.length, 1);
    assert.equal(inbox.pending[0].body, 'Please look at the login bug first');
  });

  test('empty and oversized messages are rejected', async () => {
    assert.equal((await ctx.post('/api/messages', { text: '   ' })).status, 400);
    assert.equal((await ctx.post('/api/messages', { text: 'x'.repeat(4001) })).status, 400);
  });

  test('a message from another origin is refused', async () => {
    assert.equal((await ctx.post('/api/messages', { text: 'hi' }, { origin: 'http://evil.example' })).status, 403);
    assert.equal((await ctx.post('/api/messages', { text: 'hi' }, {})).status, 403);
    assert.equal((await ctx.post('/api/messages', { text: 'hi' }, { origin: 'null' })).status, 403);
  });

  test('an invalid requestId is a 400', async () => {
    assert.equal((await ctx.post('/api/messages', { text: 'hi', requestId: 'bad id!' })).status, 400);
    assert.equal((await ctx.post('/api/messages', { text: 'hi', requestId: 5 })).status, 400);
  });

  test('a malformed percent-escape in a path is a 400', async () => {
    assert.equal((await ctx.get('/%E0%A4%A')).status, 400);
  });
});

describe('local-only access', () => {
  test('a foreign Host header is refused (DNS rebinding)', async () => {
    const ctx = await boot();
    try {
      // fetch() will not let a caller set Host, so speak plain HTTP.
      const status = await new Promise((resolve, reject) => {
        const req = request({ host: '127.0.0.1', port: ctx.deck.port, path: '/api/fleet', headers: { host: 'evil.example' } }, (res) => { res.resume(); resolve(res.statusCode); });
        req.on('error', reject);
        req.end();
      });
      assert.equal(status, 403);
    } finally { await ctx.deck.close(); }
  });

  test('wildcard and token-less non-loopback binds are refused', () => {
    assert.throws(() => resolveBind({ host: '0.0.0.0' }), /wildcard/);
    assert.throws(() => resolveBind({ host: '::' }), /wildcard/);
    assert.throws(() => resolveBind({ host: '192.168.1.20' }), /needs a token/);
    assert.deepEqual(resolveBind({ host: '192.168.1.20', token: 't' }).host, '192.168.1.20');
    assert.equal(resolveBind({}).host, '127.0.0.1');
  });

  test('--no-token allows a tokenless bind only on a Tailscale address', () => {
    assert.equal(resolveBind({ host: '100.121.177.106', noToken: true }).host, '100.121.177.106');
    assert.equal(resolveBind({ host: 'fd7a:115c:a1e0::1', noToken: true }).host, 'fd7a:115c:a1e0::1');
    assert.throws(() => resolveBind({ host: '100.121.177.106' }), /--no-token/);
    assert.throws(() => resolveBind({ host: '192.168.1.5', noToken: true }), /needs a token/);
    assert.throws(() => resolveBind({ host: '100.200.1.1', noToken: true }), /needs a token/);
    assert.throws(() => resolveBind({ host: '0.0.0.0', noToken: true }), /wildcard/);
  });

  test('a tokenless server needs no auth on requests', async () => {
    const ctx = await boot();
    try { assert.equal((await ctx.get('/api/fleet')).status, 200); } finally { await ctx.deck.close(); }
  });

  test('with a token set, requests without it are refused and ?token= sets a cookie', async () => {
    const ctx = await boot({ token: 'sekret-token' });
    try {
      assert.equal((await ctx.get('/api/fleet')).status, 401);
      assert.equal((await ctx.get('/api/fleet', { headers: { authorization: 'Bearer wrong' } })).status, 401);
      assert.equal((await ctx.get('/api/fleet', { headers: { authorization: 'Bearer sekret-token' } })).status, 200);
      const hello = await ctx.get('/?token=sekret-token', { redirect: 'manual' });
      assert.equal(hello.status, 303);
      const cookie = hello.headers.get('set-cookie').split(';')[0];
      assert.equal((await ctx.get('/api/fleet', { headers: { cookie } })).status, 200);
    } finally { await ctx.deck.close(); }
  });
});

describe('sign-in form and persistent cookie', () => {
  let ctx;
  const form = (body, headers = {}) => ({ method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ctx.origin, ...headers }, body: new URLSearchParams(body).toString() });
  before(async () => { ctx = await boot({ token: 'sekret-token' }); });
  after(() => ctx.deck.close());

  test('cookie is persistent, and Secure only over https', async () => {
    const plain = (await ctx.get('/?token=sekret-token', { redirect: 'manual' })).headers.get('set-cookie');
    assert.match(plain, /Max-Age=31536000/);
    assert.match(plain, /HttpOnly/);
    assert.match(plain, /SameSite=Strict/);
    assert.doesNotMatch(plain, /Secure/);
    const tls = (await ctx.get('/?token=sekret-token', { redirect: 'manual', headers: { 'x-forwarded-proto': 'https' } })).headers.get('set-cookie');
    assert.match(tls, /Secure/);
  });

  test('a page without a token gets the sign-in form, the API keeps the plain 401', async () => {
    const page = await ctx.get('/specs');
    assert.equal(page.status, 401);
    assert.match(page.headers.get('content-type'), /text\/html/);
    const html = await page.text();
    assert.match(html, /<label[^>]*>[^<]*token/i);
    assert.match(html, /type="password"/);
    assert.match(html, />Sign in</);
    const api = await ctx.get('/api/fleet');
    assert.equal(api.status, 401);
    assert.match(api.headers.get('content-type'), /text\/plain/);
  });

  test('the right token sets the cookie and goes to the requested page', async () => {
    const res = await fetch(ctx.origin + '/login', form({ token: 'sekret-token', next: '/specs' }));
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('location'), '/specs');
    const cookie = res.headers.get('set-cookie');
    assert.match(cookie, /Max-Age=31536000/);
    assert.equal((await ctx.get('/api/fleet', { headers: { cookie: cookie.split(';')[0] } })).status, 200);
  });

  test('a wrong or empty token shows the form again with a specific error and no cookie', async () => {
    for (const token of ['nope', '']) {
      const res = await fetch(ctx.origin + '/login', form({ token, next: '/specs' }));
      assert.equal(res.status, 401);
      assert.equal(res.headers.get('set-cookie'), null);
      const html = await res.text();
      assert.match(html, /That token is not correct/);
      assert.match(html, /name="next" value="\/specs"/);
    }
  });

  test('next cannot leave the site', async () => {
    for (const next of ['//evil.com', 'https://evil.com', '/\\evil.com', '/\t/evil.example', '/\n/evil.example', '/\r/evil.example', '/\u0000/evil.example']) {
      const res = await fetch(ctx.origin + '/login', form({ token: 'sekret-token', next }));
      assert.equal(res.status, 303);
      assert.equal(res.headers.get('location'), '/', JSON.stringify(next));
    }
    const ok = await fetch(ctx.origin + '/login', form({ token: 'sekret-token', next: '/specs?x=1' }));
    assert.equal(ok.headers.get('location'), '/specs?x=1');
  });

  test('a form post carrying the page real origin signs in (#103)', async () => {
    const page = await ctx.get('/specs');
    assert.equal(page.headers.get('referrer-policy'), 'same-origin');
    const good = await fetch(ctx.origin + '/login', form({ token: 'sekret-token', next: '/' }, { origin: ctx.origin }));
    assert.equal(good.status, 303);
    assert.match(good.headers.get('set-cookie'), /^qm_deck_token=/);
    const bad = await fetch(ctx.origin + '/login', form({ token: 'wrong', next: '/' }, { origin: ctx.origin }));
    assert.equal(bad.status, 401);
    const nul = await fetch(ctx.origin + '/login', form({ token: 'sekret-token' }, { origin: 'null' }));
    assert.equal(nul.status, 403);
  });

  test('a cross-origin login is refused', async () => {
    const res = await fetch(ctx.origin + '/login', form({ token: 'sekret-token' }, { origin: 'http://evil.example' }));
    assert.equal(res.status, 403);
    assert.equal(res.headers.get('set-cookie'), null);
  });

  test('a tokenless server has no sign-in step', async () => {
    const open = await boot();
    try {
      assert.equal((await open.get('/specs')).status, 200);
      const res = await fetch(open.origin + '/login', form({ token: 'x' }));
      assert.equal(res.headers.get('set-cookie'), null);
    } finally { await open.deck.close(); }
  });
});

describe('static files', () => {
  let ctx;
  before(async () => { ctx = await boot({ fixture: makeHome({ populated: false }) }); });
  after(() => ctx.deck.close());

  test('serves the built page, assets and a single-page fallback', async () => {
    assert.match(await (await ctx.get('/')).text(), /<title>deck/);
    assert.match(await (await ctx.get('/queue')).text(), /<title>deck/);
    const asset = await ctx.get('/assets/app.js');
    assert.equal(asset.status, 200);
    assert.match(asset.headers.get('cache-control'), /immutable/);
    assert.equal((await ctx.get('/missing.js')).status, 404);
  });

  test('path traversal never leaves the build directory', async () => {
    const res = await ctx.get('/..%2f..%2fpackage.json');
    assert.notEqual(res.status, 200);
    const raw = await new Promise((resolve) => {
      import('node:net').then(({ connect }) => {
        const s = connect(ctx.deck.port, '127.0.0.1', () => s.write(`GET /../package.json HTTP/1.1\r\nHost: 127.0.0.1:${ctx.deck.port}\r\nConnection: close\r\n\r\n`));
        let buf = ''; s.on('data', (d) => { buf += d; }); s.on('end', () => resolve(buf));
      });
    });
    assert.ok(!raw.includes('quartermaster-deck'), 'package.json must not be served');
  });
});
