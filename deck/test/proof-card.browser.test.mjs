// A real headless Chromium opens the Waiting page: a ready PR's card shows its CI checks and the proof
// files in data/<task>/proof/ (thumbnail, video, text excerpt), or says plainly that there is none.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createRadar } from '../server/radar.mjs';
import { createRecords } from '../server/records.mjs';
import { browser, DIST, skip, until } from './browser.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

describe('PR card proof in a real browser', { skip }, () => {
  let deck, fixture, b, radar;
  let gate;
  const text = (expr) => b.eval(`(${expr})`);
  const card = `document.querySelector('[data-proof]')`;

  before(async () => {
    fixture = makeHome();
    const records = createRecords({ root: ROOT, home: fixture.home, env: fixture.env });
    const real = createRadar({ root: ROOT, home: fixture.home, records, env: fixture.env, selfDir: fixture.selfDir });
    // Lets one test hold the repository list back, and marks one check run skipped.
    radar = {
      ...real,
      list: async (opts) => { await gate; return real.list(opts); },
      detail: async (...args) => {
        const d = await real.detail(...args);
        return { ...d, checkRuns: [...d.checkRuns, { name: 'optional-job', result: 'pass', detail: 'skipped', url: null }] };
      },
    };
    deck = await startServer({ records, radar, distDir: DIST, host: '127.0.0.1', port: 0 });
    b = await browser();
  });
  after(async () => {
    b?.close();
    await deck?.close();
  });

  test('while the repository list loads, the card says it is reading the checks, not that there are none', async () => {
    let release;
    gate = new Promise((r) => { release = r; });
    try {
      await b.go(`http://127.0.0.1:${deck.port}/waiting`);
      await until(() => text(`!!${card}`), 'the Proof panel');
      assert.ok(await text(`${card}.innerText.includes('Reading the checks')`));
      assert.ok(await text(`!${card}.innerText.includes('not available')`));
    } finally {
      release();
    }
  });

  test('a card with no proof says so and names the folder; its checks are listed with links', async () => {
    await b.go(`http://127.0.0.1:${deck.port}/waiting`);
    await until(() => text(`!!${card}`), 'the Proof panel');
    await until(() => text(`${card}.innerText.includes('No proof attached yet')`), 'the empty message');
    assert.ok(await text(`${card}.innerText.includes('data/dark-mode/proof')`));
    await until(() => text(`${card}.querySelectorAll('[data-check]').length >= 2`), 'the checks list');
    assert.equal(await text(`[...${card}.querySelectorAll('[data-check]')].find((li) => li.innerText.includes('optional-job')).innerText.includes('Skipped')`), true);
  });

  test('proof files show as a thumbnail, a playable video and a text excerpt with Open all', async () => {
    const dir = join(fixture.home, 'data', 'dark-mode', 'proof');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'shot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==', 'base64'));
    writeFileSync(join(dir, 'demo.mp4'), 'not really a video');
    writeFileSync(join(dir, 'tests.log'), Array.from({ length: 100 }, (_, i) => `ok ${i}`).join('\n'));
    await b.go(`http://127.0.0.1:${deck.port}/waiting`);
    await until(() => text(`!!${card}?.querySelector('img[src*="/api/proof/dark-mode/shot.png"]')`), 'the thumbnail');
    assert.ok(await text(`!!${card}.querySelector('video[src*="/api/proof/dark-mode/demo.mp4"][controls]')`));
    assert.ok(await text(`${card}.innerText.includes('ok 0')`));
    assert.ok(await text(`[...${card}.querySelectorAll('a')].some((a) => a.textContent.includes('Open all') && a.href.includes('/api/proof/dark-mode/tests.log'))`));
    assert.ok(await text(`[...${card}.querySelectorAll('a')].some((a) => a.href.includes('shot.png') && a.target === '_blank')`), 'the thumbnail opens full size');
  });

  test('on a phone-width screen each check name keeps a readable width', async () => {
    await b.viewport(390, 844);
    await b.go(`http://127.0.0.1:${deck.port}/waiting`);
    await until(() => text(`${card}?.querySelectorAll('[data-check]').length >= 2`), 'the checks list');
    const widths = await text(`[...${card}.querySelectorAll('[data-check] span')].filter((_, i) => i % 2 === 0).map((s) => s.getBoundingClientRect().width)`);
    assert.ok(widths.every((w) => w >= 120), `check name widths: ${widths}`);
    const sameLine = await text(`[...${card}.querySelectorAll('[data-check]')].every((li) => li.querySelector('svg').getBoundingClientRect().top < li.querySelector('span').getBoundingClientRect().bottom && li.querySelector('span').getBoundingClientRect().top < li.querySelector('svg').getBoundingClientRect().bottom)`);
    assert.ok(sameLine, 'each status icon sits beside its check name');
  });
});
