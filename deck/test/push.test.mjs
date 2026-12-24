import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import { mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { resolveBind, startServer } from '../server/app.mjs';
import { createPush } from '../server/push.mjs';
import { createRecords } from '../server/records.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const dist = mkdtempSync(join(tmpdir(), 'deck-dist-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>deck</title>');

// A stand-in browser: it owns the subscription keys and decrypts what the server sends (RFC 8291, receiver side).
function makeDevice(endpoint = 'https://push.example.net/send/abc') {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  const ua = ecdh.getPublicKey();
  return {
    sub: { endpoint, keys: { p256dh: ua.toString('base64url'), auth: auth.toString('base64url') } },
    open(body) {
      const salt = body.subarray(0, 16);
      const idlen = body[20];
      const asPublic = body.subarray(21, 21 + idlen);
      const secret = ecdh.computeSecret(asPublic);
      const ikm = Buffer.from(hkdfSync('sha256', secret, auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua, asPublic]), 32));
      const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
      const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
      const rest = body.subarray(21 + idlen);
      const d = createDecipheriv('aes-128-gcm', cek, nonce);
      d.setAuthTag(rest.subarray(rest.length - 16));
      const plain = Buffer.concat([d.update(rest.subarray(0, rest.length - 16)), d.final()]);
      assert.equal(plain[plain.length - 1], 2);
      return JSON.parse(plain.subarray(0, -1).toString());
    },
  };
}

describe('phone push', () => {
  let deck, origin, fixture, push, clock;
  let sent;
  let status = 201;
  const post = (p, body, headers = { origin }) => fetch(origin + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const device = makeDevice();

  before(async () => {
    fixture = makeHome();
    clock = Date.now();
    sent = [];
    const records = createRecords({ root: ROOT, home: fixture.home, env: fixture.env });
    push = createPush({
      home: fixture.home,
      records,
      now: () => clock,
      fetchImpl: async (url, init) => { sent.push({ url, init }); return { ok: status < 300, status }; },
    });
    deck = await startServer({ records, push, distDir: dist, host: '127.0.0.1', port: 0 });
    origin = `http://127.0.0.1:${deck.port}`;
  });
  after(() => deck.close());

  test('VAPID keys are made on first use, stored private in the home, and served as the public key only', async () => {
    const out = await (await fetch(origin + '/api/push')).json();
    assert.equal(Buffer.from(out.publicKey, 'base64url').length, 65);
    assert.equal(out.subscriptions, 0);
    const f = join(fixture.home, 'state', 'deck', 'vapid.json');
    assert.equal(statSync(f).mode & 0o777, 0o600);
    assert.ok(!JSON.stringify(out).includes('"d"'), 'private key must not be served');
    assert.equal((await (await fetch(origin + '/api/push')).json()).publicKey, out.publicKey);
  });

  test('subscribing is same-origin only, rejects unsafe endpoints, and starts quiet about what already waits', async () => {
    assert.equal((await post('/api/push/subscribe', device.sub, { origin: 'http://evil.example' })).status, 403);
    for (const endpoint of ['http://push.example.net/x', 'https://127.0.0.1/x', 'https://localhost/x', 'nonsense']) {
      assert.equal((await post('/api/push/subscribe', { ...device.sub, endpoint })).status, 400, endpoint);
    }
    assert.equal((await post('/api/push/subscribe', { ...device.sub, keys: { p256dh: 'AAAA', auth: 'AAAA' } })).status, 400);
    const res = await post('/api/push/subscribe', device.sub);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).subscriptions, 1);
    assert.equal(statSync(join(fixture.home, 'state', 'deck', 'push-subscriptions.json')).mode & 0o777, 0o600);
    assert.equal(await push.scan(), 0, 'nothing new since subscribing');
    assert.equal(sent.length, 0);
  });

  test('a test push arrives encrypted with a VAPID header and a plain short payload', async () => {
    assert.equal((await (await post('/api/push/test', {})).json()).sent, 1);
    const { url, init } = sent.pop();
    assert.equal(url, device.sub.endpoint);
    assert.equal(init.headers['content-encoding'], 'aes128gcm');
    assert.match(init.headers.authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/);
    const msg = device.open(init.body);
    assert.equal(msg.title, 'Notifications are on');
    assert.equal(msg.path, '/notifications');
  });

  test('a new decision, ready PR and failed worker each push once, naming the page to open', async () => {
    sent.length = 0;
    const waiting = { decisions: [], questions: [], prs: [], deferred: 0 };
    const worker = { id: 'w1', title: 'Fix the importer', state: 'working' };
    const fleet = () => ({ waiting, workers: [worker] });
    const stub = createPush({ home: fixture.home, records: { fleet: async () => fleet() }, now: () => clock, fetchImpl: async (url, init) => { sent.push({ url, init }); return { ok: true, status: 201 }; } });
    await stub.subscribe(device.sub);
    waiting.decisions.push({ id: 'new-ask', title: 'Which region should we deploy to?' });
    waiting.prs.push({ id: 'w2', title: 'Add dark mode', url: 'https://github.com/acme/webapp/pull/9' });
    worker.state = 'failed';
    assert.equal(await stub.scan(), 3);
    const msgs = sent.map((s) => device.open(s.init.body));
    assert.deepEqual(msgs.map((m) => [m.title, m.body, m.path]).sort(), [
      ['A worker failed', 'Fix the importer', '/workers'],
      ['Decision waiting for you', 'Which region should we deploy to?', '/waiting'],
      ['Pull request ready for review', 'Add dark mode', '/waiting'],
    ]);
    assert.ok(!JSON.stringify(msgs).includes('http'), 'no URLs in payloads');
    assert.equal(await stub.scan(), 0, 'nothing is announced twice while it stays true');
    waiting.decisions.length = 0;
    await stub.scan();
    waiting.decisions.push({ id: 'new-ask', title: 'Which region should we deploy to?' });
    assert.equal(await stub.scan(), 1, 'a thing that clears and comes back is announced again');
    await stub.unsubscribe(device.sub.endpoint);
  });

  test('a new hold on an In flight item pushes once', async () => {
    const home = makeHome();
    const run = (name, args) => execFileSync(join(ROOT, 'bin', name), args, { env: home.env, stdio: 'pipe' });
    const records = createRecords({ root: ROOT, home: home.home, env: home.env });
    const got = [];
    const own = createPush({ home: home.home, records, now: () => clock, fetchImpl: async (url, init) => { got.push({ url, init }); return { ok: true, status: 201 }; } });
    await own.subscribe(device.sub);
    run('fm-captain-hold.sh', ['hold', 'flaky-ci', '--reason', 'Accept the retry approach?']);
    await records.refresh();
    assert.equal(await own.scan(), 1);
    const m = device.open(got[0].init.body);
    assert.deepEqual([m.title, m.body, m.path], ['Decision waiting for you', 'Stabilize the flaky checkout test', '/waiting']);
    assert.equal(await own.scan(), 0, 'the same question is not pushed again');
  });

  test('the hook debounces a repeat of the same key for ten minutes', async () => {
    sent.length = 0;
    await push.subscribe(device.sub);
    assert.equal(await push.notify({ key: 'job:42', title: 'A job failed', body: 'it broke', path: '/builds' }), 1);
    assert.equal(await push.notify({ key: 'job:42', title: 'A job failed', body: 'again', path: '/builds' }), 0);
    clock += 11 * 60_000;
    assert.equal(await push.notify({ key: 'job:42', title: 'A job failed', body: 'later', path: '/builds' }), 1);
    const m = device.open(sent[0].init.body);
    assert.deepEqual([m.title, m.path], ['A job failed', '/builds']);
  });

  test('a device the push service reports gone is forgotten', async () => {
    status = 410;
    await push.notify({ key: 'gone-1', title: 'x', body: 'y' });
    status = 201;
    assert.equal((await (await fetch(origin + '/api/push')).json()).subscriptions, 0);
  });

  test('unsubscribing removes the device', async () => {
    await post('/api/push/subscribe', device.sub);
    assert.equal((await (await post('/api/push/unsubscribe', { endpoint: device.sub.endpoint })).json()).subscriptions, 0);
  });
});

describe('serving through tailscale serve', () => {
  test('--public-host needs a token, or --no-token on a ts.net name, and must be a DNS name', () => {
    assert.throws(() => resolveBind({ publicHost: 'box.tail1234.ts.net' }), /needs a token/);
    assert.throws(() => resolveBind({ publicHost: 'box.example.com', noToken: true }), /needs a token/);
    assert.throws(() => resolveBind({ publicHost: 'not a host', token: 't' }), /invalid --public-host/);
    assert.equal(resolveBind({ publicHost: 'box.tail1234.ts.net', noToken: true }).host, '127.0.0.1');
    assert.equal(resolveBind({ publicHost: 'Box.example.com', token: 't' }).publicHost, 'box.example.com');
  });

  test('the public name is accepted as Host, other names still are not, and the PWA files are served', async () => {
    const fixture = makeHome({ populated: false });
    const dir = mkdtempSync(join(tmpdir(), 'deck-pwa-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html>');
    writeFileSync(join(dir, 'manifest.webmanifest'), '{}');
    writeFileSync(join(dir, 'sw.js'), '//');
    const deck = await startServer({ records: createRecords({ root: ROOT, home: fixture.home, env: fixture.env }), distDir: dir, host: '127.0.0.1', port: 0, token: 't', publicHost: 'box.tail1234.ts.net' });
    try {
      const { request } = await import('node:http');
      const viaHost = (p, host) => new Promise((resolve, reject) => {
        const r = request({ host: '127.0.0.1', port: deck.port, path: p, headers: { host, authorization: 'Bearer t' } }, (res) => { res.resume(); resolve({ status: res.statusCode, type: res.headers['content-type'] }); });
        r.on('error', reject).end();
      });
      assert.equal((await viaHost('/sw.js', 'box.tail1234.ts.net')).status, 200);
      assert.equal((await viaHost('/manifest.webmanifest', 'box.tail1234.ts.net')).type, 'application/manifest+json');
      assert.equal((await viaHost('/sw.js', 'evil.example.com')).status, 403);
    } finally { await deck.close(); }
  });
});
