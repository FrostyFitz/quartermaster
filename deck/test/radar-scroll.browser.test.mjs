// A populated Radar on an iPhone-sized screen: the lists scroll inside their panes, and nothing in
// them stretches the document past the screen. Skips like the other page tests (browser.mjs).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createRadar } from '../server/radar.mjs';
import { createRecords } from '../server/records.mjs';
import { browser, DIST, skip, until } from './browser.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

describe('populated Radar on a phone', { skip }, () => {
  let deck, b;

  before(async () => {
    const fixture = makeHome();
    const records = createRecords({ root: ROOT, home: fixture.home, env: fixture.env });
    const radar = createRadar({ root: ROOT, home: fixture.home, records, env: fixture.env, selfDir: fixture.selfDir });
    deck = await startServer({ records, radar, distDir: DIST, host: '127.0.0.1', port: 0 });
    b = await browser();
  });
  after(async () => {
    b?.close();
    await deck?.close();
  });

  test('the list does not stretch the document past the screen', async () => {
    // A short screen, so the fixture's few items overflow the list.
    await b.viewport(390, 500, true);
    await b.go(`http://127.0.0.1:${deck.port}/radar`);
    const pane = `[...document.querySelectorAll('#main .scroll-pane')].find((p) => p.querySelector('.sr-only'))`;
    await until(() => b.eval(`(() => { const p = ${pane}; return !!p && p.querySelectorAll('.sr-only').length > 5 && p.scrollHeight > p.clientHeight; })()`), 'an overflowing list');
    assert.equal(await b.eval(`document.scrollingElement.scrollHeight`), 500);
  });
});
