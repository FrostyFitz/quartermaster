import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

// No DOM renderer is installed, so useResource runs against a tiny hook runtime standing in for 'react'.
const deck = join(dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(join(tmpdir(), 'qm-api-'));
writeFileSync(join(tmp, 'react.mjs'), `
const rt = globalThis.__rt = { slots: [], i: 0, effects: [], render: null };
const same = (a, b) => a && b && a.length === b.length && a.every((v, k) => Object.is(v, b[k]));
export const useState = (init) => {
  const k = rt.i++;
  if (!(k in rt.slots)) rt.slots[k] = init;
  return [rt.slots[k], (v) => { rt.slots[k] = v; rt.render(); }];
};
export const useRef = (init) => { const k = rt.i++; return (rt.slots[k] ??= { current: init }); };
export const useCallback = (fn, deps) => {
  const k = rt.i++;
  if (!rt.slots[k] || !same(rt.slots[k].deps, deps)) rt.slots[k] = { fn, deps };
  return rt.slots[k].fn;
};
export const useEffect = (fn, deps) => {
  const k = rt.i++;
  if (!rt.slots[k] || !same(rt.slots[k].deps, deps)) {
    rt.slots[k]?.cleanup?.();
    rt.slots[k] = { deps };
    rt.effects.push(() => { rt.slots[k].cleanup = fn(); });
  }
};
`);
const outfile = join(tmp, 'api.mjs');
await build({ entryPoints: [join(deck, 'src/lib/api.ts')], bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'silent', alias: { react: join(tmp, 'react.mjs') } });
const { useResource } = await import(pathToFileURL(outfile));

test('a late response for the previous path never replaces the newly selected one', async () => {
  globalThis.setInterval = () => 0; // no polling in this test
  globalThis.clearInterval = () => {};
  globalThis.document = { visibilityState: 'hidden', addEventListener() {}, removeEventListener() {} };
  const pending = {};
  globalThis.fetch = (path) => new Promise((resolve) => { pending[path] = () => resolve({ ok: true, json: async () => ({ path }) }); });
  const rt = globalThis.__rt;
  let path = '/a';
  let result;
  rt.render = () => {
    rt.i = 0;
    result = useResource(path, 1e9);
    for (const run of rt.effects.splice(0)) run();
  };
  rt.render();
  path = '/b';
  rt.render();
  pending['/b']();
  await new Promise((r) => setImmediate(r));
  pending['/a']();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(result.data, { path: '/b' });
  assert.equal(result.loading, false);
});
