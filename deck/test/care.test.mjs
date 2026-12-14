// The care label: one mapping on the server (careOf), attached to workers and ready PRs by projectFleet,
// and rendered by CareLabel (markup rendered on the server with the page's own source, no browser).
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, describe, test } from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { careOf } from '../server/care.mjs';
import { projectFleet } from '../server/records.mjs';

describe('careOf', () => {
  test('maps each recorded delivery mode of a ship task to its level and one-sentence explanation', () => {
    const cases = [['no-mistakes', 'Careful'], ['direct-PR', 'Default'], ['local-only', 'Quick']];
    for (const [mode, level] of cases) {
      const care = careOf({ kind: 'ship', mode, yolo: 'off' });
      assert.equal(care.level, level);
      assert.match(care.explain, new RegExp(`^${level}: .+\\.$`));
      assert.equal(care.explain.split('. ').length, 1, 'one sentence');
    }
    const scout = careOf({ kind: 'scout', mode: '', yolo: '' });
    assert.equal(scout.level, 'Research');
    assert.match(scout.explain, /^Research: /);
  });

  test('gives no label for a secondmate, a missing mode or an unknown mode', () => {
    assert.equal(careOf({ kind: 'secondmate', mode: 'no-mistakes', yolo: 'off' }), null);
    assert.equal(careOf({ kind: 'ship', mode: '', yolo: 'off' }), null);
    assert.equal(careOf({ kind: 'ship', mode: 'reckless', yolo: 'off' }), null);
    assert.equal(careOf({}), null);
  });

  test('autoMerge is true only when yolo is exactly on', () => {
    assert.equal(careOf({ kind: 'ship', mode: 'no-mistakes', yolo: 'on' }).autoMerge, true);
    for (const yolo of ['off', '', undefined, 'ON', 'yes']) assert.equal(careOf({ kind: 'ship', mode: 'no-mistakes', yolo }).autoMerge, false);
  });
});

test('projectFleet attaches the same care to a worker and to its ready PR', () => {
  const task = (id, mode, yolo, kind = 'ship') => ({ id, kind, mode, yolo, pr: { url: `https://x/pull/${id}` }, current_state: { state: 'unknown' }, paths: { status_log: { last_event: { state: 'done', age_seconds: 5 } } }, hints: {} });
  const out = projectFleet({ generated: '2026-12-04T00:00:00Z', fm_home: '/h/home', backlog: { records: [] }, tasks: [task('a', 'no-mistakes', 'on'), task('b', 'local-only', 'off'), task('c', '', '', 'secondmate')] });
  const byId = Object.fromEntries(out.workers.map((w) => [w.id, w.care]));
  assert.equal(byId.a.level, 'Careful');
  assert.equal(byId.a.autoMerge, true);
  assert.equal(byId.b.level, 'Quick');
  assert.equal(byId.c, null);
  for (const pr of out.waiting.prs) assert.deepEqual(pr.care, byId[pr.id]);
  assert.ok(out.waiting.prs.length >= 2);
});

describe('CareLabel', () => {
  let html;
  before(async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'deck-care-')), 'care.cjs');
    await build({
      stdin: {
        contents: "import { createElement } from 'react'; import { renderToStaticMarkup } from 'react-dom/server'; import { CareLabel } from './ui'; export const html = (care) => renderToStaticMarkup(createElement(CareLabel, { care }));",
        resolveDir: fileURLToPath(new URL('../src/components', import.meta.url)),
        loader: 'tsx',
      },
      bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', outfile: out, logLevel: 'silent',
      nodePaths: [fileURLToPath(new URL('../node_modules', import.meta.url))],
    });
    ({ html } = createRequire(import.meta.url)(out));
  });

  test('shows the level word, a tooltip and the explanation text', () => {
    const care = { level: 'Careful', explain: 'Careful: full automated review, tests and CI run before the PR.', autoMerge: false };
    const out = html(care);
    assert.match(out, />Careful</);
    assert.match(out, /title="Careful: full automated review/);
    assert.match(out, /aria-describedby=/);
    assert.match(out, /full automated review, tests and CI run before the PR\./);
    assert.doesNotMatch(out, /Auto-merge/);
  });

  test('shows the Auto-merge marker only when set', () => {
    const out = html({ level: 'Default', explain: 'Default: x.', autoMerge: true });
    assert.match(out, /Auto-merge/);
  });

  test('renders nothing for a null care', () => {
    assert.equal(html(null), '');
  });
});
