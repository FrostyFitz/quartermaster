// Questions held on In flight items: Review answers, out-of-date pages, repeat notes,
// held queued items, set-aside holds and hidden worker questions.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createRecords } from '../server/records.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const work = mkdtempSync(join(tmpdir(), 'deck-held-'));
writeFileSync(join(work, 'index.html'), '<!doctype html><title>deck</title>');
writeFileSync(join(work, 'doc.md'), '# Plan\nOne line.\n');

// The bin tools block the event loop. A short pause before a request lets the client
// drop a keep-alive connection the server closed meanwhile.
const tick = () => new Promise((r) => setTimeout(r, 100));

describe('answering held questions, In flight and queued', () => {
  let deck;
  let origin;
  let fixture;
  let records;
  const bin = (name, args) => execFileSync(join(ROOT, 'bin', name), args, { env: fixture.env, stdio: 'pipe' }).toString();
  const post = async (p, body) => {
    await tick();
    return fetch(origin + p, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) });
  };
  const waiting = async () => {
    await records.refresh();
    return (await (await fetch(origin + '/api/fleet')).json()).waiting;
  };
  const show = (id) => bin('fm-tasks-axi.sh', ['show', id, '--full']);
  const notes = async (id) => {
    await tick();
    return (await (await fetch(origin + '/api/inbox')).json()).pending.filter((n) => n.body.includes(id));
  };
  const start = (id) => {
    bin('fm-tasks-axi.sh', ['add', id, `Work on ${id}`, '--kind', 'ship', '--repo', 'webapp']);
    bin('fm-tasks-axi.sh', ['start', id]);
  };
  const hold = (id, ...more) => bin('fm-captain-hold.sh', ['hold', id, '--reason', 'Carry on?', ...more]);
  const holdQueued = (id) => hold(id, '--title', `Question ${id}`, '--repo', 'webapp');
  const publish = (review, extra) => {
    const file = join(work, `${review}.json`);
    writeFileSync(file, JSON.stringify({ summary: 'One call is open.', working: [], findings: [], ...extra }));
    bin('fm-review-publish.sh', [review, '--title', `Review ${review}`, '--document', join(work, 'doc.md'), '--findings', file]);
  };
  const questions = [{ id: 'q1', question: 'One?', options: [{ label: 'Yes', answer: 'Yes to q1' }, { label: 'No', answer: 'No to q1' }] }];
  const decision = (task, mode) => ({ decisions: [{ task, question: 'OK?', options: [{ label: 'Go', answer: 'Go on.', ...(mode ? { mode } : {}) }, { label: 'No', answer: 'No.' }] }] });
  const asks = (worker, key) => appendFileSync(join(fixture.home, 'state', `${worker}.status`), `needs-decision [at=${Math.floor(Date.now() / 1000)}] [key=${key}]: ${key}?\n`);
  const asked = async (worker) => (await waiting()).questions.filter((q) => q.workerId === worker).map((q) => q.key).sort();
  const assertStillRunning = (id) => {
    assert.match(show(id), /state: in_flight/, 'the work item stays In flight');
    assert.match(show(id), /held: no/, 'the hold is lifted');
  };

  before(async () => {
    fixture = makeHome();
    records = createRecords({ root: ROOT, home: fixture.home, env: fixture.env });
    deck = await startServer({ records, distDir: work, host: '127.0.0.1', port: 0 });
    origin = `http://127.0.0.1:${deck.port}`;
  });
  after(() => deck.close());

  test('per-question Review answers leave an In flight item running, and a second round is announced', async () => {
    start('rq');
    for (const n of [1, 2]) {
      hold('rq');
      publish(`rq-${n}`, { hold: 'rq', questions });
      assert.equal((await post(`/api/reviews/rq-${n}/question`, { question: 'q1', option: 0 })).status, 200);
      assertStillRunning('rq');
    }
    const sent = await notes('rq');
    assert.equal(sent.length, 2);
    assert.ok(sent.every((x) => /relay/i.test(x.body)), 'each note says to relay the answer');
  });

  test('a Review decision button used twice on one In flight item sends two notes that say to relay', async () => {
    start('run-button');
    for (const n of [1, 2]) {
      hold('run-button');
      publish(`rb-${n}`, decision('run-button'));
      assert.equal((await post(`/api/reviews/rb-${n}/answer`, { task: 'run-button', option: 0 })).status, 200);
    }
    const sent = await notes('run-button');
    assert.equal(sent.length, 2);
    assert.ok(sent.every((x) => /relay/i.test(x.body)));
  });

  test('queued items answered from a Review keep their close mode', async () => {
    holdQueued('plain-btn');
    publish('pb', decision('plain-btn'));
    assert.equal((await post('/api/reviews/pb/answer', { task: 'plain-btn', option: 0 })).status, 200);
    assert.match(show('plain-btn'), /state: done/, 'a decision button closes a queued question');

    holdQueued('plain-qs');
    publish('pq', { hold: 'plain-qs', questions });
    assert.equal((await post('/api/reviews/pq/question', { question: 'q1', option: 0 })).status, 200);
    assert.match(show('plain-qs'), /state: done/, 'the last question closes a queued item');

    holdQueued('gated');
    publish('pg', decision('gated', 'release'));
    assert.equal((await post('/api/reviews/pg/answer', { task: 'gated', option: 0 })).status, 200);
    assert.match(show('gated'), /state: queued/, 'a button declared release still releases');
    assert.match(show('gated'), /held: no/);
  });

  test('an item started after the page loaded is released, not closed', async () => {
    holdQueued('late');
    assert.ok((await waiting()).decisions.some((d) => d.id === 'late'));
    bin('fm-tasks-axi.sh', ['start', 'late']);
    assert.equal((await post('/api/waiting/decision', { task: 'late', text: 'ok' })).status, 200);
    assertStillRunning('late');
  });

  test('an item put back to queued after the page loaded is closed', async () => {
    start('back');
    hold('back');
    assert.ok((await waiting()).decisions.some((d) => d.id === 'back'));
    bin('fm-tasks-axi.sh', ['reopen', 'back']);
    assert.equal((await post('/api/waiting/decision', { task: 'back', text: 'ok' })).status, 200);
    assert.match(show('back'), /state: done/);
  });

  test('the same words twice on a long item id send two notes', async () => {
    const id = `run-${'long'.repeat(17)}`;
    start(id);
    for (const n of [1, 2]) {
      hold(id);
      await new Promise((r) => setTimeout(r, 1100));
      assert.equal((await post('/api/waiting/decision', { task: id, text: 'Yes.' })).status, 200, `answer ${n}`);
    }
    assert.equal((await notes(id)).length, 2);
  });

  test('a blocked In flight hold is counted as set aside and not listed', async () => {
    const counted = (await waiting()).deferred;
    start('stuck');
    bin('fm-tasks-axi.sh', ['add', 'blocker', 'Comes first', '--kind', 'ship', '--repo', 'webapp']);
    bin('fm-tasks-axi.sh', ['block', 'stuck', '--by', 'blocker']);
    hold('stuck');
    const w = await waiting();
    assert.equal(w.deferred, counted + 1);
    assert.ok(!w.decisions.some((d) => d.id === 'stuck'));
  });

  test('an aged In flight hold is counted as set aside and not listed', async () => {
    // Age limit 0 makes every undated hold aged.
    const aged = createRecords({ root: ROOT, home: fixture.home, env: { ...fixture.env, FM_SNAPSHOT_UNDATED_HOLD_AGE_DAYS: '0' } });
    const counted = (await aged.refresh()).waiting.deferred;
    start('old-question');
    hold('old-question');
    const w = (await aged.refresh()).waiting;
    assert.equal(w.deferred, counted + 1);
    assert.ok(!w.decisions.some((d) => d.id === 'old-question'));
  });

  test('hidden questions come back after the answer, and other workers keep theirs', async () => {
    // A second parked worker beside the fixture's api-shape.
    start('second');
    writeFileSync(join(fixture.home, 'state', 'second.meta'), `window=deck:fm-second\nworktree=${join(fixture.home, 'projects', 'second')}\nproject=webapp\nharness=claude\nkind=ship\nmode=no-mistakes\nyolo=off\n`);
    mkdirSync(join(fixture.home, 'projects', 'second'));
    execFileSync('git', ['-C', join(fixture.home, 'projects', 'second'), 'init', '-q']);
    const stub = join(fixture.home, '.fakebin', 'tmux');
    writeFileSync(stub, readFileSync(stub, 'utf8').replace('*/api-shape.meta)', '*/api-shape.meta|*/second.meta)'));
    asks('second', 'tests-approval');
    const theirs = await asked('second');
    const mine = await asked('api-shape');
    assert.ok(theirs.length && mine.length, `both parked: ${theirs} / ${mine}`);

    hold('api-shape');
    holdQueued('api-shape-tests-approval-2');
    assert.deepEqual(await asked('api-shape'), []);
    assert.deepEqual(await asked('second'), theirs, 'another worker’s questions stay');
    assert.equal((await post('/api/waiting/decision', { task: 'api-shape', text: 'ok' })).status, 200);
    assert.deepEqual(await asked('api-shape'), mine, 'the worker’s questions come back');
  });
});
