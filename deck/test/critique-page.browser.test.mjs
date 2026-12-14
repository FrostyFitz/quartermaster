// The Critique card on the Spec page in a real headless Chromium. Skips when Chromium or the built page is missing.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createRecords } from '../server/records.mjs';
import { browser, DIST, skip, until } from './browser.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

describe('critique card in a real browser', { skip }, () => {
  let deck, fixture, b;
  const specDir = () => join(fixture.home, 'data', 'sso-login', 'spec');
  const spec = (...args) => execFileSync(join(ROOT, 'bin', 'fm-spec.sh'), args, { env: fixture.env, stdio: 'pipe' }).toString();
  const text = () => b.eval('document.body.innerText');
  const button = (label) => b.eval(`!![...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)} && !x.disabled)`);

  before(async () => {
    fixture = makeHome();
    deck = await startServer({ records: createRecords({ root: ROOT, home: fixture.home, env: fixture.env }), distDir: DIST, host: '127.0.0.1', port: 0 });
    spec('init', 'sso-login', '--title', 'Add single sign-on', '--project', 'webapp');
    const box = (id, label) => ({ type: 'rectangle', id, x: 0, y: 0, width: 140, height: 60, label: { text: label } });
    const scene = (e) => JSON.stringify({ type: 'excalidraw', version: 2, elements: [e] });
    writeFileSync(join(specDir(), 'spec.md'), '# Add SSO\n\nLogin goes through the identity provider.\n');
    writeFileSync(join(specDir(), 'testing.md'), 'One test per redirect branch.\n');
    writeFileSync(join(specDir(), 'architecture.excalidraw'), scene(box('b', 'Browser')));
    writeFileSync(join(specDir(), 'program.excalidraw'), scene(box('r', 'redirect')));
    spec('issue', 'sso-login', 'https://github.com/acme/webapp/issues/7');
    b = await browser();
  });
  after(async () => {
    b?.close();
    await deck?.close();
  });

  test('no Critique spec button until the spec awaits approval', async () => {
    await b.go(`http://127.0.0.1:${deck.port}/spec/sso-login`);
    await until(() => b.eval(`!!document.querySelector('textarea[aria-label="Spec source"]')`), 'the page');
    assert.equal(await button('Critique spec'), false);
  });

  test('the button files a request, the card walks requested, in progress, ready, and Approve spec stays available', async () => {
    spec('request', 'sso-login');
    await b.go(`http://127.0.0.1:${deck.port}/spec/sso-login`);
    await until(() => button('Critique spec'), 'Critique spec');
    assert.match(await text(), /independent reviewer/i); // the helper line
    await b.eval(`[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Critique spec').click()`);
    await until(async () => /Critique requested/.test(await text()), 'the Requested state');
    assert.ok(existsSync(join(specDir(), 'critique-request.json')));
    assert.equal(await button('Critique spec'), false);
    writeFileSync(join(specDir(), 'critique.working'), '');
    await until(async () => /Critique in progress/.test(await text()), 'the In progress state');
    writeFileSync(join(specDir(), 'critique.md'), '- The rollback step is missing.\n');
    const later = new Date(Date.now() + 5000);
    utimesSync(join(specDir(), 'critique.md'), later, later);
    await until(async () => /rollback step is missing/.test(await text()), 'the findings');
    assert.match(await text(), /Critique ready/);
    assert.match(await text(), /written/i);
    assert.equal(await button('Approve spec'), true);
  });
});
