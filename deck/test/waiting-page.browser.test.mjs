// A real headless Chromium opens the Waiting page: a held task that backs a review's questions shows
// every question with its own buttons (not whole-task quick answers), a click answers only that
// question and leaves the card with the rest, and Done for now removes it. Skips like the review page test.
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

describe('Waiting page in a real browser', { skip }, () => {
  let deck, fixture, b;
  const bin = (name, args) => execFileSync(join(ROOT, 'bin', name), args, { env: fixture.env, stdio: 'pipe' }).toString();
  const text = (expr) => b.eval(`(${expr})`);
  const click = (label, root = 'document') => b.eval(`[...${root}.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)})?.click()`);

  before(async () => {
    fixture = makeHome();
    deck = await startServer({ records: createRecords({ root: ROOT, home: fixture.home, env: fixture.env }), distDir: DIST, host: '127.0.0.1', port: 0 });
    const work = mkdtempSync(join(tmpdir(), 'waiting-page-'));
    writeFileSync(join(work, 'doc.md'), '# Plan\nOne\n');
    const options = (id) => [{ label: 'Yes', answer: `Yes to ${id}` }, { label: 'No', answer: `No to ${id}` }];
    writeFileSync(join(work, 'findings.json'), JSON.stringify({
      summary: 'Two questions.', findings: [], hold: 'wait-qs',
      questions: ['q1', 'q2'].map((id, n) => ({ id, question: `Question ${n + 1}?`, options: options(id) })),
    }));
    bin('fm-captain-hold.sh', ['hold', 'wait-qs', '--reason', 'Two questions', '--title', 'Open questions', '--option', 'Yes to all=Yes to everything']);
    bin('fm-review-publish.sh', ['wait-1', '--title', 'Plan', '--document', join(work, 'doc.md'), '--findings', join(work, 'findings.json')]);
    b = await browser();
  });
  after(async () => {
    b?.close();
    await deck?.close();
  });

  test('every question has its own buttons, one click answers one question, and Done for now removes the card', async () => {
    await b.go(`http://127.0.0.1:${deck.port}/waiting`);
    const q = (id) => `document.querySelector('[data-question="${id}"]')`;
    await until(() => text(`document.body?.innerText.includes('Open questions')`), 'the held task on the Waiting page');
    await until(() => text(`!!${q('q1')} && !!${q('q2')}`), 'both questions on the Waiting page');
    assert.equal(await text(`[...document.querySelectorAll('button')].some((x) => x.textContent.trim() === 'Yes to all')`), false, 'no whole-task quick answer');

    await click('Yes', q('q2'));
    await until(() => text(`${q('q2')}?.textContent.includes('You chose “Yes”')`), 'the chosen answer');
    assert.equal(await text(`!!${q('q1')} && ${q('q1')}.querySelectorAll('button').length`), 2, 'the card stays with the other question’s buttons');
    assert.doesNotThrow(() => bin('fm-captain-hold.sh', ['open', 'wait-qs']), 'one answer leaves the task open');

    await click('Done for now');
    await until(() => text(`!${q('q1')}`), 'the card to leave the page');
    assert.throws(() => bin('fm-captain-hold.sh', ['open', 'wait-qs']), (e) => e.status === 1);
  });
});
