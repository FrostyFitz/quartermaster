// Shared by the headless-Chromium page tests: finds Chromium, and drives one page over the DevTools
// protocol with Node's own WebSocket, so no package is needed. `skip` explains why a test cannot run
// (no Chromium, or the deck is not built: run `npm run build` first).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DIST = fileURLToPath(new URL('../dist', import.meta.url));
const chrome = [process.env.CHROME_BIN, 'chromium', 'google-chrome', 'chromium-browser', 'google-chrome-stable']
  .filter(Boolean)
  .map((c) => spawnSync('sh', ['-c', `command -v ${JSON.stringify(c)}`]).stdout.toString().trim())
  .find(Boolean);
export const skip = !chrome ? 'no Chromium on this machine' : !existsSync(join(DIST, 'index.html')) ? 'the deck is not built (npm run build)' : false;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(fn, what, ms = 20_000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(150);
  }
}

// Minimal DevTools client: one page target, evaluate and mouse input.
export async function browser() {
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
      // Return once the new document has a body (an SVG document never has one): a read right after navigating can land between documents.
      await until(async () => (await page('Runtime.evaluate', { expression: '!!(document.body || document.documentElement?.localName === "svg")', returnByValue: true })).result?.value === true, 'the page body');
    },
    eval: async (expression) => {
      const r = await page('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'evaluate failed');
      return r.result.value;
    },
    // Emulates a phone-sized (touch) or desktop-sized screen; call before go().
    viewport: (width, height, mobile) => page('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile }),
    shot: async () => Buffer.from((await page('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })).data, 'base64'),
    mouse: (type, x, y) => page('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }),
    close: () => {
      ws.close();
      proc.kill();
    },
  };
}
