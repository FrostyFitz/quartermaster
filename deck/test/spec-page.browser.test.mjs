// A real headless Chromium opens a spec's page: its two drawings show, a second diagram is added
// and drawn in, the stroke lands in that diagram's file on disk, and the SVG that fm-spec.sh comment
// attaches to the issue renders as an image. It talks to Chromium over the DevTools protocol with
// Node's own WebSocket, so it needs no package; it skips when Chromium or the built page is missing
// (run `npm run build` first).
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/app.mjs';
import { createRecords } from '../server/records.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const DIST = fileURLToPath(new URL('../dist', import.meta.url));
const chrome = [process.env.CHROME_BIN, 'chromium', 'google-chrome', 'chromium-browser', 'google-chrome-stable']
  .filter(Boolean)
  .map((c) => spawnSync('sh', ['-c', `command -v ${JSON.stringify(c)}`]).stdout.toString().trim())
  .find(Boolean);
const skip = !chrome ? 'no Chromium on this machine' : !existsSync(join(DIST, 'index.html')) ? 'the deck is not built (npm run build)' : false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 20_000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(150);
  }
}

// Minimal DevTools client: one page target, evaluate and mouse input.
async function browser() {
  const profile = mkdtempSync(join(tmpdir(), 'deck-chrome-'));
  const proc = spawn(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1400,1000', 'about:blank'], { stdio: 'ignore' });
  const [port, path] = (await until(() => existsSync(join(profile, 'DevToolsActivePort')) && readFileSync(join(profile, 'DevToolsActivePort'), 'utf8'), 'Chromium to start')).split('\n');
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let n = 0;
  const waiting = new Map();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    const w = waiting.get(d.id);
    if (w) {
      waiting.delete(d.id);
      d.error ? w.reject(new Error(d.error.message)) : w.resolve(d.result);
    }
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++n;
    waiting.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const page = (method, params) => send(method, params, sessionId);
  return {
    go: async (url) => {
      await page('Page.enable');
      await page('Page.navigate', { url });
    },
    eval: async (expression) => {
      const r = await page('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'evaluate failed');
      return r.result.value;
    },
    mouse: (type, x, y) => page('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }),
    close: () => {
      ws.close();
      proc.kill();
    },
  };
}

describe('spec page in a real browser', { skip }, () => {
  let deck, fixture, b;
  const spec = (...args) => execFileSync(join(ROOT, 'bin', 'fm-spec.sh'), args, { env: fixture.env, stdio: 'pipe' }).toString();
  const specDir = () => join(fixture.home, 'data', 'sso-login', 'spec');

  before(async () => {
    fixture = makeHome();
    deck = await startServer({ records: createRecords({ root: ROOT, home: fixture.home, env: fixture.env }), distDir: DIST, host: '127.0.0.1', port: 0 });
    spec('init', 'sso-login', '--title', 'Add single sign-on', '--project', 'webapp');
    writeFileSync(join(specDir(), 'spec.md'), '# Add SSO\n\n## What changes\nLogin goes through the identity provider.\n');
    writeFileSync(join(specDir(), 'testing.md'), 'One test per redirect branch.\n');
    const box = (id, label, x) => ({ type: 'rectangle', id, x, y: 0, width: 140, height: 60, label: { text: label } });
    const scene = (...els) => JSON.stringify({ type: 'excalidraw', version: 2, elements: els });
    writeFileSync(join(specDir(), 'architecture.excalidraw'), scene(box('b', 'Browser', 0), box('a', 'App', 320), { type: 'arrow', x: 0, y: 0, width: 1, height: 1, start: { id: 'b' }, end: { id: 'a' }, label: { text: 'OIDC' } }));
    writeFileSync(join(specDir(), 'program.excalidraw'), scene(box('r', 'redirect', 0)));
    spec('issue', 'sso-login', 'https://github.com/acme/webapp/issues/7');
    b = await browser();
  });
  after(async () => {
    b?.close();
    await deck?.close();
  });

  test('the page shows both drawings, adds a second diagram, and a stroke drawn in it is saved to its own file', async () => {
    await b.go(`http://127.0.0.1:${deck.port}/spec/sso-login`);
    const cards = () => b.eval(`[...document.querySelectorAll('[id^="diagram-"]')].map((c) => c.id)`);
    const drawn = (card) => b.eval(`document.querySelectorAll('#${card} canvas').length`);
    await until(async () => (await cards()).length === 2, 'two diagram cards');
    assert.deepEqual(await cards(), ['diagram-architecture', 'diagram-program']);
    await until(async () => (await drawn('diagram-architecture')) > 0, 'the architecture canvas');
    assert.equal(await b.eval(`document.body.innerText.includes('Mermaid')`), false);

    // Add Diagram -> name -> Add: a third card appears and its (empty) scene file exists.
    await b.eval(`[...document.querySelectorAll('button')].find((x) => x.textContent.includes('Add diagram')).click()`);
    await until(() => b.eval(`!!document.querySelector('input[maxlength="60"][id]')`), 'the name field');
    await b.eval(`(() => { const i = document.querySelector('input[maxlength="60"][id]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'Login flow'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await b.eval(`[...document.querySelectorAll('button')].find((x) => x.textContent === 'Add').click()`);
    await until(async () => (await cards()).includes('diagram-login-flow'), 'the new diagram card');
    assert.ok(existsSync(join(specDir(), 'login-flow.excalidraw')));
    await until(async () => (await drawn('diagram-login-flow')) > 0, 'the new canvas');

    // Draw in it: pick the rectangle tool and drag on its canvas.
    await b.eval(`document.querySelector('#diagram-login-flow canvas.interactive').scrollIntoView({ block: 'center' })`);
    await sleep(500);
    const pos = await b.eval(`(() => { const r = document.querySelector('#diagram-login-flow canvas.interactive').getBoundingClientRect(); return { x: r.left + 600, y: r.top + 250 }; })()`);
    await until(() => b.eval(`!!document.querySelector('#diagram-login-flow [data-testid="toolbar-rectangle"]')`), 'the toolbar');
    await b.eval(`document.querySelector('#diagram-login-flow [data-testid="toolbar-rectangle"]').click()`);
    await sleep(300);
    await b.mouse('mouseMoved', pos.x, pos.y);
    await b.mouse('mousePressed', pos.x, pos.y);
    for (let i = 1; i <= 8; i++) await b.mouse('mouseMoved', pos.x + i * 15, pos.y + i * 8);
    await b.mouse('mouseReleased', pos.x + 120, pos.y + 64);
    const file = join(specDir(), 'login-flow.excalidraw');
    await until(() => JSON.parse(readFileSync(file, 'utf8')).elements?.some((e) => e.type === 'rectangle'), 'the stroke to be saved');
    // The other drawings are untouched by it.
    assert.match(readFileSync(join(specDir(), 'architecture.excalidraw'), 'utf8'), /Browser/);
    assert.deepEqual(JSON.parse(readFileSync(join(specDir(), 'diagrams.json'), 'utf8')).order, ['architecture', 'program', 'login-flow']);
  });

  test('the page has a Unit testing box, then the worker\'s tests wait for a second approval that the Approve tests button gives', async () => {
    const text = (sel) => b.eval(`document.querySelector(${JSON.stringify(sel)})?.value ?? null`);
    const click = (label) => b.eval(`[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)})?.click()`);
    const button = (label) => b.eval(`!![...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)})`);
    await b.go(`http://127.0.0.1:${deck.port}/spec/sso-login`);
    await until(() => b.eval(`!!document.querySelector('textarea[aria-label="Unit testing source"]')`), 'the Unit testing box');
    assert.equal(await text('textarea[aria-label="Unit testing source"]'), 'One test per redirect branch.\n');
    assert.equal(await button('Approve tests'), false);

    // Typing in the box saves to testing.md on disk.
    await b.eval(`(() => { const t = document.querySelector('textarea[aria-label="Unit testing source"]'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, 'One test per branch, plus a bad state.'); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await until(() => readFileSync(join(specDir(), 'testing.md'), 'utf8') === 'One test per branch, plus a bad state.', 'the testing box to save');

    // Approve the spec, as the captain does, then the worker records tests and asks for the second approval.
    spec('request', 'sso-login');
    await b.go(`http://127.0.0.1:${deck.port}/spec/sso-login`);
    await until(() => button('Approve spec'), 'Approve spec');
    await click('Approve spec');
    await until(() => b.eval(`document.body.innerText.includes('The worker is writing the unit tests first')`), 'the tests-first notice');
    const repo = mkdtempSync(join(tmpdir(), 'deck-browser-tests-'));
    const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.email=t@example.com', '-c', 'user.name=t', ...a], { stdio: 'pipe' });
    git('init', '-q');
    writeFileSync(join(repo, 'a.test'), 'assert 1 == 1\n');
    git('add', '.'); git('commit', '-qm', 'tests');
    writeFileSync(join(specDir(), 'test-report.md'), '- a.test proves a login with no session goes to the provider\n');
    const inRepo = (...a) => execFileSync(join(ROOT, 'bin', 'fm-spec.sh'), a, { cwd: repo, env: fixture.env, stdio: 'pipe' }).toString();
    inRepo('tests', 'sso-login', 'a.test');
    inRepo('request', 'sso-login', '--tests');
    await until(() => button('Approve tests'), 'Approve tests');
    assert.equal(await b.eval(`document.body.innerText.includes('goes to the provider')`), true);
    assert.equal(await b.eval(`document.body.innerText.includes('a.test')`), true);
    assert.equal(await button('Ask for changes to the tests'), true);
    await click('Approve tests');
    await until(() => b.eval(`document.body.innerText.includes('You approved the spec and its unit tests')`), 'the approved notice');
    assert.equal(await button('Approve tests'), false);
    assert.match(inRepo('verify-tests', 'sso-login'), /ok/);
  });

  test('New spec needs the unit testing box before it can be created', async () => {
    await b.go(`http://127.0.0.1:${deck.port}/spec/new`);
    await until(() => b.eval(`!!document.querySelector('textarea[aria-label="Unit testing source"]')`), 'the Unit testing box');
    assert.equal(await b.eval(`document.body.innerText.includes('Unit testing (required)')`), true);
    const create = () => b.eval(`[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Create spec')?.disabled`);
    const set = (sel, proto, v) => b.eval(`(() => { const t = document.querySelector(${JSON.stringify(sel)}); Object.getOwnPropertyDescriptor(${proto}.prototype, 'value').set.call(t, ${JSON.stringify(v)}); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await until(() => b.eval(`document.querySelector('#new-spec-project')?.options.length > 1`), 'the project list');
    await set('#new-spec-title', 'HTMLInputElement', 'Something');
    await b.eval(`(() => { const s = document.querySelector('#new-spec-project'); s.value = s.options[1].value; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    assert.equal(await create(), true);
    await set('textarea[aria-label="Unit testing source"]', 'HTMLTextAreaElement', 'N/A: docs only');
    await until(async () => (await create()) === false, 'Create spec to enable');
  });

  test('the SVG that comment attaches to the issue renders as an image with the drawing on it', async () => {
    spec('comment', 'sso-login');
    await b.go(`file://${join(specDir(), 'post', 'architecture.svg')}`);
    const shown = await until(() => b.eval(`document.documentElement.nodeName === 'svg' ? { text: [...document.querySelectorAll('text')].map((t) => t.textContent), rects: [...document.querySelectorAll('rect')].filter((r) => r.getBoundingClientRect().width > 50).length } : null`), 'the SVG');
    assert.ok(shown.text.includes('Browser') && shown.text.includes('App') && shown.text.includes('OIDC'), JSON.stringify(shown));
    assert.ok(shown.rects >= 2);
  });
});
