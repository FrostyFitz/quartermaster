// A real headless Chromium opens a review: the document toggles between its numbered lines and a
// rendered view (a markdown table becomes a table), and a review with many questions shows each
// with its own buttons and a Recommended badge, records a click per question, and closes its one
// held task on Done for now. It skips when Chromium or the built page is missing (browser.mjs).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createRecords } from '../server/records.mjs';
import { browser, DIST, skip, until } from './browser.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

describe('review page in a real browser', { skip }, () => {
  let deck, fixture, b;
  const bin = (name, args) => execFileSync(join(ROOT, 'bin', name), args, { env: fixture.env, stdio: 'pipe' }).toString();
  const page = () => `http://127.0.0.1:${deck.port}/review/design-1`;
  const text = (expr) => b.eval(`(${expr})`);
  const click = (label, root = 'document') => b.eval(`[...${root}.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)})?.click()`);

  before(async () => {
    fixture = makeHome();
    deck = await startServer({ records: createRecords({ root: ROOT, home: fixture.home, env: fixture.env }), distDir: DIST, host: '127.0.0.1', port: 0 });
    const work = mkdtempSync(join(tmpdir(), 'review-page-'));
    writeFileSync(join(work, 'doc.md'), '# Design\n\n| Option | Cost |\n| --- | --- |\n| Postgres | low |\n\n- first\n  - nested point\n');
    const options = (id) => [{ label: 'Yes', answer: `Yes to ${id}` }, { label: 'No', answer: `No to ${id}`, recommended: true }];
    writeFileSync(join(work, 'findings.json'), JSON.stringify({
      summary: 'Two questions.', findings: [], hold: 'design-qs',
      questions: ['q1', 'q2'].map((id, n) => ({ id, question: `Question ${n + 1}?`, options: options(id) })),
    }));
    bin('fm-tasks-axi.sh', ['add', 'design-qs', 'Answer the design questions', '--kind', 'captain']);
    bin('fm-tasks-axi.sh', ['hold', 'design-qs', '--reason', 'Two design questions', '--kind', 'captain']);
    bin('fm-review-publish.sh', ['design-1', '--title', 'Design review', '--document', join(work, 'doc.md'), '--findings', join(work, 'findings.json')]);
    b = await browser();
  });
  after(async () => {
    b?.close();
    await deck?.close();
  });

  test('the document toggles between numbered lines and a rendered view with a real table and nested list', async () => {
    await b.go(page());
    await until(() => text(`document.querySelectorAll('[data-line]').length`), 'the numbered lines');
    assert.equal(await text(`document.querySelectorAll('table').length`), 0, 'raw lines show no table');
    assert.equal(await click('Rendered'), undefined);
    await until(() => text(`document.querySelectorAll('section[aria-label="Document"] table').length`), 'the rendered table');
    assert.equal(await text(`document.querySelectorAll('[data-line]').length`), 0, 'rendered view has no numbered lines');
    assert.equal(await text(`document.querySelectorAll('section[aria-label="Document"] ul ul li').length`), 1, 'the nested list renders as a nested list');
    assert.equal(await text(`document.querySelector('section[aria-label="Document"] td')?.textContent`), 'Postgres');
    await click('Lines');
    await until(() => text(`document.querySelectorAll('[data-line]').length`), 'the lines again');
  });

  test('each question has its own buttons and a Recommended badge, a click is kept per question, and Done for now closes the hold', async () => {
    await b.go(page());
    const q = (id) => `document.querySelector('[data-question="${id}"]')`;
    await until(() => text(`!!${q('q1')} && !!${q('q2')}`), 'both questions');
    assert.equal(await text(`${q('q1')}.textContent.includes('Recommended')`), true);
    assert.deepEqual(await text(`[...${q('q1')}.querySelectorAll('button')].map((x) => x.textContent.replace('Recommended', '').trim())`), ['Yes', 'No']);

    await click('Yes', q('q2'));
    await until(() => text(`${q('q2')}.textContent.includes('You chose')`), 'the chosen answer');
    assert.equal(await text(`${q('q2')}.textContent.includes('You chose “Yes”')`), true);
    assert.equal(await text(`${q('q1')}.textContent.includes('You chose')`), false, 'the other question is untouched');
    assert.equal(await text(`${q('q1')}.querySelectorAll('button').length`), 2, 'buttons stay for the unanswered question');
    assert.doesNotThrow(() => bin('fm-captain-hold.sh', ['open', 'design-qs']), 'a partial answer leaves the hold open');

    await click('Done for now');
    await until(() => text(`!document.body.innerText.includes('Done for now')`), 'Done for now to go away');
    assert.equal(await text(`${q('q1')}.querySelectorAll('button').length`), 0, 'no buttons once the hold closed');
    assert.throws(() => bin('fm-captain-hold.sh', ['open', 'design-qs']), (e) => e.status === 1);
    assert.equal(await text(`${q('q2')}.textContent.includes('You chose “Yes”')`), true);
  });
  test('Done for now says when Quartermaster could not be told, and confirms when it was', async () => {
    const work = mkdtempSync(join(tmpdir(), 'review-page-warn-'));
    writeFileSync(join(work, 'doc.md'), '# Warn\n');
    const inbox = join(fixture.home, 'state', 'inbox');
    // Each item has its own held task, so each Done for now closes a hold of its own.
    for (const id of ['warn', 'sent']) {
      writeFileSync(join(work, `${id}.json`), JSON.stringify({
        summary: 'One question.', findings: [], hold: `${id}-qs`,
        questions: [{ id: 'w1', question: 'Warn?', options: [{ label: 'Yes', answer: 'Yes' }, { label: 'No', answer: 'No' }] }],
      }));
      bin('fm-tasks-axi.sh', ['add', `${id}-qs`, `Answer the ${id} question`, '--kind', 'captain']);
      bin('fm-tasks-axi.sh', ['hold', `${id}-qs`, '--reason', 'One question', '--kind', 'captain']);
      bin('fm-review-publish.sh', [`${id}-1`, '--title', `${id} review`, '--document', join(work, 'doc.md'), '--findings', join(work, `${id}.json`)]);
    }
    const finish = async (id) => {
      await b.go(`http://127.0.0.1:${deck.port}/review/${id}-1`);
      await until(() => text(`!!document.querySelector('[data-question="w1"]')`), 'the question');
      await click('Yes', `document.querySelector('[data-question="w1"]')`);
      await until(() => text(`document.body.innerText.includes('You chose')`), 'the chosen answer');
      await click('Done for now');
    };
    // A file where the inbox directory belongs makes the note to Quartermaster fail.
    rmSync(inbox, { recursive: true, force: true });
    writeFileSync(inbox, 'not a directory');
    await finish('warn');
    await until(() => text(`document.body.innerText.includes('could not be notified')`), 'the failure message');
    assert.equal(await text(`document.body.innerText.includes('sent to Quartermaster')`), false);
    rmSync(inbox);
    await finish('sent');
    await until(() => text(`document.body.innerText.includes('sent to Quartermaster')`), 'the confirmation');
    assert.equal(await text(`document.body.innerText.includes('could not be notified')`), false);
  });
});
