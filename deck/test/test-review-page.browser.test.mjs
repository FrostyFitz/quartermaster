// The test review summary, the review toggles and the conformance verdict on the Spec page in a real headless Chromium.
// Skips when Chromium or the built page is missing.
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

describe('review cards in a real browser', { skip }, () => {
  let deck, fixture, b;
  const specDir = () => join(fixture.home, 'data', 'sso-login', 'spec');
  const spec = (...args) => execFileSync(join(ROOT, 'bin', 'fm-spec.sh'), args, { env: fixture.env, stdio: 'pipe' }).toString();
  const text = () => b.eval('document.body.innerText');
  const click = (label) => b.eval(`[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)}).click()`);

  before(async () => {
    fixture = makeHome();
    deck = await startServer({ records: createRecords({ root: ROOT, home: fixture.home, env: fixture.env }), distDir: DIST, host: '127.0.0.1', port: 0 });
    spec('init', 'sso-login', '--title', 'Add single sign-on', '--project', 'webapp');
    const box = (id, label) => ({ type: 'rectangle', id, x: 0, y: 0, width: 140, height: 60, label: { text: label } });
    const scene = (e) => JSON.stringify({ type: 'excalidraw', version: 2, elements: [e] });
    writeFileSync(join(specDir(), 'spec.md'), '# Add SSO\n\n## Acceptance criteria\n- Login redirects\n');
    writeFileSync(join(specDir(), 'testing.md'), 'One test per redirect branch.\n');
    writeFileSync(join(specDir(), 'architecture.excalidraw'), scene(box('b', 'Browser')));
    writeFileSync(join(specDir(), 'program.excalidraw'), scene(box('r', 'redirect')));
    writeFileSync(join(specDir(), 'test-report.md'), '## Tests\n- tests/a.test proves the redirect\n');
    spec('issue', 'sso-login', 'https://github.com/acme/webapp/issues/7');
    b = await browser();
  });
  after(async () => {
    b?.close();
    await deck?.close();
  });

  test('the toggles show their value and source, confirm a change and explain what they do', async () => {
    spec('request', 'sso-login');
    await b.go(`http://127.0.0.1:${deck.port}/spec/sso-login`);
    await until(async () => /Conformance review/.test(await text()), 'the toggles');
    assert.match(await text(), /Test review: on \(default\)/);
    assert.match(await text(), /Conformance review: off \(default\)/);
    assert.match(await text(), /after the work is built/i); // helper text says when it runs
    await click('Turn on conformance review');
    await until(async () => /Conformance review: on \(this spec\)/.test(await text()), 'the changed value');
    assert.match(await text(), /Conformance review turned on/); // success confirmed
  });

  test('Tests built shows the summary first, with the report and recorded files collapsed beneath', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'deck-repo-'));
    const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { stdio: 'pipe' });
    writeFileSync(join(repo, 'a.test'), 'assert 1\n');
    git('init', '-q');
    git('add', '.');
    git('commit', '-qm', 'tests');
    spec('tests', 'sso-login', join(repo, 'a.test'));
    const report = join(repo, 'review.md');
    writeFileSync(report, 'Summary: AC1 is covered by tests/a.test.\n\n| ID | verdict |\n|---|---|\n| AC1 | covered |\n');
    spec('review', 'sso-login', 'test', '--reviewer', 'sso-reviewer', '--file', report);
    await b.go(`http://127.0.0.1:${deck.port}/spec/sso-login`);
    await until(async () => /AC1 is covered by tests\/a\.test/.test(await text()), 'the summary');
    const order = await b.eval(`(() => { const t = document.body.innerText; return t.indexOf('AC1 is covered') < t.indexOf('Worker report'); })()`);
    assert.equal(order, true);
    assert.equal(await b.eval(`!!document.querySelector('details')`), true);
  });
});
