// Proof on the PR card: data/<task>/proof/ is listed and served read-only, one flat folder per task.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createRecords } from '../server/records.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const dist = mkdtempSync(join(tmpdir(), 'deck-dist-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>deck</title>');

describe('proof folder', () => {
  let deck, origin, fixture, dir;
  const get = (p, headers) => fetch(origin + p, { headers });
  const list = async (task = 'dark-mode') => (await (await get(`/api/proof/${task}`)).json()).files;

  before(async () => {
    fixture = makeHome({ populated: false });
    dir = join(fixture.home, 'data', 'dark-mode', 'proof');
    mkdirSync(join(dir, 'sub'), { recursive: true });
    writeFileSync(join(dir, 'b-shot.png'), 'png-bytes');
    writeFileSync(join(dir, 'a-demo.mp4'), '0123456789');
    writeFileSync(join(dir, 'test.log'), Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n'));
    writeFileSync(join(dir, 'page.html'), '<script>alert(1)</script>');
    writeFileSync(join(dir, 'binary.txt'), Buffer.from([0, 1, 2, 3, 0, 255]));
    writeFileSync(join(dir, '.hidden.png'), 'x');
    writeFileSync(join(fixture.home, 'data', 'secret.txt'), 'not proof');
    symlinkSync(join(fixture.home, 'data', 'secret.txt'), join(dir, 'link.txt'));
    deck = await startServer({ records: createRecords({ root: ROOT, home: fixture.home, env: fixture.env }), distDir: dist, host: '127.0.0.1', port: 0 });
    origin = `http://127.0.0.1:${deck.port}`;
  });
  after(() => deck.close());

  test('a task with no folder lists nothing', async () => {
    assert.deepEqual(await list('no-such-task'), []);
  });

  test('lists images, videos, text and other files by name; leaves out hidden files, folders and links', async () => {
    const files = await list();
    assert.deepEqual(files.map((f) => [f.name, f.kind]), [['a-demo.mp4', 'video'], ['b-shot.png', 'image'], ['binary.txt', 'text'], ['page.html', 'other'], ['test.log', 'text']]);
    assert.equal(files[0].size, 10);
  });

  test('a text file carries a capped excerpt and says it was cut; binary content has none', async () => {
    const files = await list();
    const log = files.find((f) => f.name === 'test.log');
    assert.ok(log.truncated);
    assert.ok(log.excerpt.split('\n').length <= 20 && log.excerpt.startsWith('line 0'));
    assert.equal(files.find((f) => f.name === 'binary.txt').excerpt, undefined);
  });

  test('a file is served with a safe type; text is plain, unknown types download', async () => {
    const png = await get('/api/proof/dark-mode/b-shot.png');
    assert.equal(png.status, 200);
    assert.equal(png.headers.get('content-type'), 'image/png');
    assert.match(png.headers.get('content-disposition'), /^inline/);
    assert.equal(await png.text(), 'png-bytes');
    assert.match((await get('/api/proof/dark-mode/test.log')).headers.get('content-type'), /^text\/plain/);
    const html = await get('/api/proof/dark-mode/page.html');
    assert.match(html.headers.get('content-disposition'), /^attachment/);
    assert.equal(html.headers.get('content-type'), 'application/octet-stream');
    assert.match((await get('/api/proof/dark-mode/b-shot.png?download=1')).headers.get('content-disposition'), /^attachment/);
  });

  test('a range request returns the slice and a bad range is refused', async () => {
    const r = await get('/api/proof/dark-mode/a-demo.mp4', { range: 'bytes=2-5' });
    assert.equal(r.status, 206);
    assert.equal(r.headers.get('content-range'), 'bytes 2-5/10');
    assert.equal(await r.text(), '2345');
    assert.equal((await get('/api/proof/dark-mode/a-demo.mp4', { range: 'bytes=50-60' })).status, 416);
  });

  test('traversal, hidden names, links, folders and bad task ids are refused', async () => {
    for (const p of ['/api/proof/dark-mode/..%2Fsecret.txt', '/api/proof/dark-mode/%2e%2e', '/api/proof/dark-mode/.hidden.png', '/api/proof/dark-mode/link.txt', '/api/proof/dark-mode/sub', '/api/proof/dark-mode/nope.png', '/api/proof/..%2F..%2Fx', '/api/proof/dark-mode/a%2Fb.png']) {
      const r = await get(p);
      assert.ok([400, 404].includes(r.status), `${p} gave ${r.status}`);
    }
  });

  test('a proof folder that is itself a link lists and serves nothing', async () => {
    mkdirSync(join(fixture.home, 'data', 'linked'), { recursive: true });
    symlinkSync(dir, join(fixture.home, 'data', 'linked', 'proof'));
    assert.deepEqual(await list('linked'), []);
    assert.equal((await get('/api/proof/linked/b-shot.png')).status, 404);
  });

  test('a deleted file is gone, and only GET is accepted', async () => {
    writeFileSync(join(dir, 'tmp.png'), 'x');
    unlinkSync(join(dir, 'tmp.png'));
    assert.equal((await get('/api/proof/dark-mode/tmp.png')).status, 404);
    const post = await fetch(`${origin}/api/proof/dark-mode`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{}' });
    assert.ok([404, 405].includes(post.status));
  });
});

describe('proof routes behind a token', () => {
  test('need the token like every other route', async () => {
    const fixture = makeHome({ populated: false });
    const deck = await startServer({ records: createRecords({ root: ROOT, home: fixture.home, env: fixture.env }), distDir: dist, host: '127.0.0.1', port: 0, token: 'secret' });
    try {
      assert.equal((await fetch(`http://127.0.0.1:${deck.port}/api/proof/x`)).status, 401);
      assert.equal((await fetch(`http://127.0.0.1:${deck.port}/api/proof/x`, { headers: { authorization: 'Bearer secret' } })).status, 200);
    } finally {
      await deck.close();
    }
  });
});
