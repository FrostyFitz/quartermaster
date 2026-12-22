// A real headless Chromium at an iPhone-sized screen: the document is the scroller (so the iOS
// status-bar tap can scroll it to the top), the header stays pinned, a new section starts at the top
// and a Review jump lands below the header; at desktop size #main stays the scroller. Skips like the
// other page tests (browser.mjs).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createRecords } from '../server/records.mjs';
import { browser, DIST, skip, until } from './browser.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

describe('deck scrolling on a phone and on a desktop', { skip }, () => {
  let deck, fixture, b;
  const bin = (name, args) => execFileSync(join(ROOT, 'bin', name), args, { env: fixture.env, stdio: 'pipe' }).toString();
  const text = (expr) => b.eval(`(${expr})`);
  const url = (path) => `http://127.0.0.1:${deck.port}${path}`;
  const open = async (path, w, h, mobile) => {
    await b.viewport(w, h, mobile);
    await b.go(url(path));
    await until(() => text(`(document.getElementById('main')?.innerText.length ?? 0) > 40`), 'the page');
  };
  const goto = (path) => b.eval(`history.pushState(null, '', ${JSON.stringify(path)}); dispatchEvent(new PopStateEvent('popstate'))`);

  before(async () => {
    fixture = makeHome();
    deck = await startServer({ records: createRecords({ root: ROOT, home: fixture.home, env: fixture.env }), distDir: DIST, host: '127.0.0.1', port: 0 });
    const work = mkdtempSync(join(tmpdir(), 'mobile-scroll-'));
    const doc = Array.from({ length: 200 }, (_, i) => `Line ${i + 1} of the plan`).join('\n\n');
    writeFileSync(join(work, 'doc.md'), doc);
    writeFileSync(join(work, 'findings.json'), JSON.stringify({
      summary: 'One finding far down.', findings: [{ severity: 'high', title: 'Far down', rule: 'Be clear', location: { kind: 'lines', start: 150, end: 150 } }],
    }));
    bin('fm-review-publish.sh', ['long-1', '--title', 'Long review', '--document', join(work, 'doc.md'), '--findings', join(work, 'findings.json')]);
    b = await browser();
  });
  after(async () => {
    b?.close();
    await deck?.close();
  });

  const REVIEW = '/review/long-1';

  test('narrow: the document scrolls, not #main', async () => {
    await open(REVIEW, 390, 844, true);
    assert.equal(await text(`document.scrollingElement.scrollHeight > innerHeight`), true, 'the page is taller than the screen');
    assert.equal(await text(`getComputedStyle(document.getElementById('main')).overflowY`), 'visible');
    await b.eval(`scrollTo(0, 600)`);
    assert.equal(await text(`Math.round(scrollY)`), 600);
    assert.equal(await text(`document.getElementById('main').scrollTop`), 0);
  });

  test('narrow: the header stays visible while scrolled', async () => {
    await open(REVIEW, 390, 844, true);
    await b.eval(`scrollTo(0, 600)`);
    assert.equal(await text(`Math.round(scrollY)`), 600, 'the window really scrolled');
    assert.equal(await text(`Math.round(document.querySelector('header').getBoundingClientRect().top)`), 0);
  });

  test('narrow: a new section starts at the top of the page', async () => {
    await open(REVIEW, 390, 844, true);
    await b.eval(`scrollTo(0, 600)`);
    assert.equal(await text(`Math.round(scrollY)`), 600, 'the window really scrolled');
    await goto('/workers');
    await until(() => text(`scrollY === 0`), 'the window to return to the top');
  });

  test('narrow: showing a finding in the document lands on the line, below the header', async () => {
    await open(REVIEW, 390, 844, true);
    await b.eval(`[...document.querySelectorAll('[id^="finding-"] button')].find((x) => /show|line/i.test(x.textContent))?.click()`);
    await until(() => text(`scrollY > 1000`), 'the page to scroll down to the line');
    await new Promise((r) => setTimeout(r, 1200));
    const r = await text(`(() => { const t = document.getElementById('line-150').getBoundingClientRect(); const h = document.querySelector('header').getBoundingClientRect(); return { top: t.top, bottom: t.bottom, header: h.bottom }; })()`);
    assert.ok(r.top >= r.header && r.bottom <= 844, `the line sits between the header and the bottom: ${JSON.stringify(r)}`);
  });

  test('desktop: #main stays the scroller and navigation resets it', async () => {
    await open(REVIEW, 1400, 1000, false);
    assert.equal(await text(`document.scrollingElement.scrollHeight <= innerHeight`), true, 'the window does not scroll');
    assert.equal(await text(`getComputedStyle(document.getElementById('main')).overflowY`), 'auto');
    await b.eval(`document.getElementById('main').scrollTo(0, 100000)`);
    assert.ok(await text(`document.getElementById('main').scrollTop > 100`), '#main scrolls');
    await goto('/workers');
    await until(() => text(`document.getElementById('main').scrollTop === 0`), '#main to return to the top');
  });

  test('narrow Radar: its panes stay bounded by the screen', async () => {
    await open('/radar', 390, 844, true);
    assert.equal(await text(`document.scrollingElement.scrollHeight <= innerHeight + 1`), true, 'Radar does not grow the page; its lists scroll inside');
  });
});
