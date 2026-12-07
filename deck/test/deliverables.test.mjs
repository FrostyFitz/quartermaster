import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createRecords } from '../server/records.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const dist = mkdtempSync(join(tmpdir(), 'deck-dist-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>deck</title>');

describe('deliverables shelf', () => {
  let deck, origin, fixture, files;
  const get = (p) => fetch(origin + p);
  const deliver = (...args) => execFileSync(join(ROOT, 'bin', 'fm-deliver.sh'), args, { env: fixture.env, stdio: 'pipe' }).toString();
  const list = async () => (await (await get('/api/deliverables')).json()).items;

  before(async () => {
    fixture = makeHome({ populated: false });
    files = join(mkdtempSync(join(tmpdir(), 'deck-files-')), 'out');
    mkdirSync(files);
    writeFileSync(join(files, 'app.aab'), 'bundle-bytes');
    writeFileSync(join(files, 'icon.png'), 'png-bytes');
    writeFileSync(join(files, 'notes.md'), '# Hello');
    writeFileSync(join(files, 'doc.pdf'), '%PDF-1.4');
    writeFileSync(join(home(), 'secret.txt'), 'not registered');
    const records = createRecords({ root: ROOT, home: fixture.home, env: fixture.env });
    deck = await startServer({ records, distDir: dist, host: '127.0.0.1', port: 0 });
    origin = `http://127.0.0.1:${deck.port}`;
  });
  after(() => deck.close());
  function home() { return fixture.home; }

  test('the script refuses a missing file and a missing title', () => {
    assert.throws(() => deliver(join(files, 'nope.aab'), '--title', 'x'), /not an existing file/);
    assert.throws(() => deliver(join(files, 'app.aab')), /--title is required/);
  });

  test('an empty shelf lists nothing', async () => {
    assert.deepEqual(await list(), []);
  });

  test('registered files list newest first with size, project and preview kind', async () => {
    deliver(join(files, 'app.aab'), '--title', 'Android build', '--project', 'trove');
    deliver(join(files, 'icon.png'), '--title', 'App icon');
    deliver(join(files, 'notes.md'), '--title', 'Release notes', '--project', 'trove');
    deliver(join(files, 'doc.pdf'), '--title', 'Report');
    const items = await list();
    assert.deepEqual(items.map((i) => i.title), ['Report', 'Release notes', 'App icon', 'Android build']);
    const aab = items.find((i) => i.title === 'Android build');
    assert.deepEqual([aab.project, aab.size, aab.name, aab.missing, aab.preview], ['trove', 12, 'app.aab', false, null]);
    assert.deepEqual(items.map((i) => i.preview), ['pdf', 'markdown', 'image', null]);
  });

  test('a registered file downloads as an attachment and previews inline only for known types', async () => {
    const [, md, png, aab] = await list();
    const dl = await get(`/api/deliverables/${aab.id}/file`);
    assert.equal(dl.status, 200);
    assert.equal(await dl.text(), 'bundle-bytes');
    assert.match(dl.headers.get('content-disposition'), /^attachment; filename="app\.aab"$/);
    const img = await get(`/api/deliverables/${png.id}/file?inline=1`);
    assert.equal(img.headers.get('content-type'), 'image/png');
    assert.equal(img.headers.get('content-disposition'), 'inline');
    assert.equal(await (await get(`/api/deliverables/${md.id}/file?inline=1`)).text(), '# Hello');
    assert.equal((await get(`/api/deliverables/${aab.id}/file?inline=1`)).status, 415);
  });

  test('only the PDF preview may be framed by the deck page', async () => {
    const [pdf, , png] = await list();
    const p = await get(`/api/deliverables/${pdf.id}/file?inline=1`);
    assert.equal(p.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal((await get(`/api/deliverables/${png.id}/file?inline=1`)).headers.get('x-frame-options'), 'DENY');
  });

  test('only registered ids are served; paths and traversal are refused', async () => {
    for (const bad of ['../secret.txt', '..%2Fsecret.txt', encodeURIComponent(join(home(), 'secret.txt')), 'deadbeefdead', '%00']) {
      assert.equal((await get(`/api/deliverables/${bad}/file`)).status, 404, bad);
    }
  });

  test('a moved or deleted file is marked missing and refused with 410', async () => {
    const items = await list();
    const icon = items.find((i) => i.title === 'App icon');
    renameSync(join(files, 'icon.png'), join(files, 'icon-moved.png'));
    const after1 = (await list()).find((i) => i.title === 'App icon');
    assert.equal(after1.missing, true);
    assert.equal((await get(`/api/deliverables/${icon.id}/file`)).status, 410);
    // A file swapped for a link to somewhere else is not served either.
    const notes = items.find((i) => i.title === 'Release notes');
    rmSync(join(files, 'notes.md'));
    symlinkSync(join(home(), 'secret.txt'), join(files, 'notes.md'));
    assert.equal((await list()).find((i) => i.id === notes.id).missing, true);
    assert.equal((await get(`/api/deliverables/${notes.id}/file`)).status, 410);
  });

  test('a file swapped for a link after validation still streams the validated file', async () => {
    const doc = join(files, 'swap.pdf');
    writeFileSync(doc, '%PDF-original');
    deliver(doc, '--title', 'Swap');
    const swap = (await list()).find((i) => i.title === 'Swap');
    const records = createRecords({ root: ROOT, home: fixture.home, env: fixture.env });
    const f = await records.deliverables.file(swap.id);
    rmSync(doc);
    symlinkSync(join(home(), 'secret.txt'), doc);
    let body = '';
    for await (const chunk of f.stream()) body += chunk;
    assert.equal(body, '%PDF-original');
  });

  test('a file swapped for a FIFO is refused without blocking', async () => {
    const doc = join(files, 'pipe.pdf');
    writeFileSync(doc, '%PDF-pipe');
    deliver(doc, '--title', 'Pipe');
    const pipe = (await list()).find((i) => i.title === 'Pipe');
    rmSync(doc);
    execFileSync('mkfifo', [doc]);
    const res = await fetch(`${origin}/api/deliverables/${pipe.id}/file`, { signal: AbortSignal.timeout(3000) });
    assert.equal(res.status, 410);
  });

  test('a file whose directory is swapped for a link is refused', async () => {
    const dir = join(files, 'sub');
    mkdirSync(dir);
    writeFileSync(join(dir, 'x.md'), '# mine');
    deliver(join(dir, 'x.md'), '--title', 'Sub');
    const sub = (await list()).find((i) => i.title === 'Sub');
    const other = join(home(), 'other');
    mkdirSync(other);
    writeFileSync(join(other, 'x.md'), 'not registered');
    renameSync(dir, join(files, 'sub-moved'));
    symlinkSync(other, dir);
    assert.equal((await get(`/api/deliverables/${sub.id}/file`)).status, 410);
  });
});
