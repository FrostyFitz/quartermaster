import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const deck = join(dirname(fileURLToPath(import.meta.url)), '..');
const outfile = join(mkdtempSync(join(tmpdir(), 'qm-rl-')), 'r.mjs');
await build({ entryPoints: [join(deck, 'src/lib/radarLink.ts')], bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'silent' });
const { radarHref } = await import(pathToFileURL(outfile));
const repos = ['FrostyFitz/quartermaster'];

test('PR and issue URLs in a known repo become Radar addresses', () => {
  assert.equal(radarHref('https://github.com/FrostyFitz/quartermaster/pull/7', repos), '/radar?sel=FrostyFitz%2Fquartermaster%237');
  assert.equal(radarHref('https://github.com/frostyfitz/quartermaster/issues/42', repos), '/radar?sel=FrostyFitz%2Fquartermaster%2342');
});
test('unknown repo and non-PR/issue URLs stay on GitHub', () => {
  assert.equal(radarHref('https://github.com/other/repo/pull/7', repos), null);
  assert.equal(radarHref('https://github.com/FrostyFitz/quartermaster/actions/runs/1', repos), null);
  assert.equal(radarHref('https://example.com/FrostyFitz/quartermaster/pull/7', repos), null);
});
