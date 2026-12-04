// Regression: the deck painted dark first and blended to light because its inline
// theme script was blocked by its own content security policy. The pre-paint theme
// now ships as a same-origin file, so these tests run that file the way a browser
// would and check the served entry page cannot rely on an inline script.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createHandler } from '../server/app.mjs';

const deck = join(dirname(fileURLToPath(import.meta.url)), '..');

function applyTheme({ saved, systemDark }) {
  const attrs = {};
  const sandbox = {
    localStorage: { getItem: (k) => (k === 'qm-deck-theme' ? saved : null) },
    matchMedia: () => ({ matches: systemDark }),
    document: { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } },
  };
  vm.runInNewContext(readFileSync(join(deck, 'public', 'theme-init.js'), 'utf8'), sandbox);
  return attrs;
}

test('the saved choice wins and system follows the operating system, before first paint', () => {
  assert.deepEqual(applyTheme({ saved: 'light', systemDark: true }), { 'data-theme': 'light', 'data-mode': 'light' });
  assert.deepEqual(applyTheme({ saved: 'dark', systemDark: false }), { 'data-theme': 'dark', 'data-mode': 'dark' });
  assert.deepEqual(applyTheme({ saved: null, systemDark: false }), { 'data-theme': 'light', 'data-mode': 'light' });
  assert.deepEqual(applyTheme({ saved: 'system', systemDark: true }), { 'data-theme': 'dark', 'data-mode': 'dark' });
});

test('a browser that blocks storage still gets a theme', () => {
  const attrs = {};
  vm.runInNewContext(readFileSync(join(deck, 'public', 'theme-init.js'), 'utf8'), {
    localStorage: { getItem: () => { throw new Error('blocked'); } },
    matchMedia: () => ({ matches: false }),
    document: { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } },
  });
  assert.equal(attrs['data-theme'], 'light');
});

test('the entry page has no inline script, because the served policy would block it', async () => {
  const headers = {};
  const handler = createHandler({ records: {}, distDir: deck, getAllowedHosts: () => new Set(['x']) });
  await handler({ url: '/api/nope', method: 'GET', headers: { host: 'x' } }, { setHeader: (k, v) => { headers[k] = v; }, writeHead() {}, end() {} });
  const csp = headers['content-security-policy'];
  assert.ok(csp && !/script-src[^;]*'unsafe-inline'/.test(csp) && !/default-src[^;]*'unsafe-inline'/.test(csp), 'policy must not allow inline scripts');
  const inline = [...readFileSync(join(deck, 'index.html'), 'utf8').matchAll(/<script\b([^>]*)>/g)].filter((m) => !/\ssrc=/.test(m[1]));
  assert.equal(inline.length, 0, 'every script in the entry page needs a src');
});
