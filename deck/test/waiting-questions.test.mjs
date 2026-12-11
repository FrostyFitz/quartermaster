// A held task that backs a review's questions must not be closed by one whole-task button on the
// Waiting page: the fleet marks it with its review, a hold button for it is refused, and it leaves
// the list only when the review's own questions close it. Ordinary holds behave as before.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createRecords } from '../server/records.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const dist = mkdtempSync(join(tmpdir(), 'deck-dist-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>deck</title>');

describe('a held task that carries several review questions', () => {
  let deck, origin, fixture;
  const bin = (name, args) => execFileSync(join(ROOT, 'bin', name), args, { env: fixture.env, stdio: 'pipe' }).toString();
  const post = (p, body) => fetch(origin + p, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) });
  const decisions = async () => (await (await fetch(origin + '/api/fleet')).json()).waiting.decisions;
  const listed = async (task) => (await decisions()).some((d) => d.id === task);
  // The fleet view is cached and refreshes in the background, so wait for it to settle.
  const settles = async (task, want) => {
    for (let i = 0; i < 40; i += 1) {
      if ((await listed(task)) === want) return true;
      await new Promise((r) => setTimeout(r, 150));
    }
    return false;
  };

  before(async () => {
    fixture = makeHome();
    const work = mkdtempSync(join(tmpdir(), 'waiting-qs-'));
    writeFileSync(join(work, 'doc.md'), '# Plan\nOne\n');
    const options = (id) => [{ label: 'Yes', answer: `Yes to ${id}` }, { label: 'No', answer: `No to ${id}` }];
    // Two reviews, so the test that closes a hold does not depend on the one that refuses a button.
    for (const [review, hold] of [['plan-1', 'many-qs'], ['plan-2', 'more-qs']]) {
      writeFileSync(join(work, `${review}.json`), JSON.stringify({
        summary: 'Three questions.', findings: [], hold,
        questions: ['a', 'b', 'c'].map((id) => ({ id, question: `Question ${id}?`, options: options(id) })),
      }));
      bin('fm-captain-hold.sh', ['hold', hold, '--reason', 'Three questions', '--title', 'Open questions', '--option', 'Yes to all=Yes to everything', '--option', 'No to all=No to everything']);
      bin('fm-review-publish.sh', [review, '--title', 'Plan', '--document', join(work, 'doc.md'), '--findings', join(work, `${review}.json`)]);
    }
    bin('fm-captain-hold.sh', ['hold', 'plain-hold', '--reason', 'Ship it?', '--title', 'Open questions', '--option', 'Yes=Ship it']);
    deck = await startServer({ records: createRecords({ root: ROOT, home: fixture.home, env: fixture.env }), distDir: dist, host: '127.0.0.1', port: 0 });
    origin = `http://127.0.0.1:${deck.port}`;
  });
  after(() => deck.close());

  test('the fleet marks the held task with its review, and leaves an ordinary hold unmarked', async () => {
    const d = await decisions();
    assert.equal(d.find((x) => x.id === 'many-qs').review, 'plan-1');
    assert.equal(d.find((x) => x.id === 'plain-hold').review, null);
  });

  test('a whole-task button for the question hold is refused and the task stays open', async () => {
    const res = await post('/api/waiting/decision', { task: 'many-qs', option: 'Yes to all' });
    assert.equal(res.status, 400);
    assert.doesNotThrow(() => bin('fm-captain-hold.sh', ['open', 'many-qs']), 'the hold is still open');
    assert.equal(await listed('many-qs'), true);
  });

  test('an ordinary hold button still answers and closes its task', async () => {
    const res = await post('/api/waiting/decision', { task: 'plain-hold', option: 'Yes' });
    assert.equal(res.status, 200);
    assert.throws(() => bin('fm-captain-hold.sh', ['open', 'plain-hold']), (e) => e.status === 1);
  });

  test('one answered question keeps the decision listed with its review, and the last answer takes it off', async () => {
    const answer = (question, option) => post('/api/reviews/plan-2/question', { question, option });
    const first = await answer('a', 0); assert.equal(first.status, 200, await first.clone().text());
    assert.equal((await decisions()).find((x) => x.id === 'more-qs')?.review, 'plan-2', 'one answer leaves the other questions waiting');
    assert.equal((await answer('b', 1)).status, 200);
    assert.equal(await listed('more-qs'), true);
    assert.equal((await answer('c', 0)).status, 200);
    assert.equal(await settles('more-qs', false), true, 'the last answer closes it');
  });
});
