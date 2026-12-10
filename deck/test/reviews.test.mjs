import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createRecords } from '../server/records.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const dist = mkdtempSync(join(tmpdir(), 'deck-dist-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>deck</title>');

// 1x1 transparent png
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==', 'base64');

async function boot() {
  const fixture = makeHome();
  const work = mkdtempSync(join(tmpdir(), 'review-src-'));
  const doc = join(work, 'plan.md');
  writeFileSync(doc, '# Plan\nStep one\nStep two\nStep three\n');
  const shot = join(work, 'login.png');
  writeFileSync(shot, PNG);
  const spec = join(work, 'findings.json');
  writeFileSync(spec, JSON.stringify({
    summary: 'A workable plan with one gap.',
    working: ['The steps are small'],
    findings: [
      { severity: 'low', title: 'Heading is vague', rule: 'Name things plainly', location: { kind: 'lines', start: 1, end: 1 } },
      { severity: 'high', title: 'No rollback step', detail: 'Nothing says how to undo step two.', rule: 'Reversible first', location: { kind: 'lines', start: 3, end: 4 } },
      { severity: 'medium', title: 'Button is easy to miss', rule: 'Visible primary action', location: { kind: 'spot', screen: 0, x: 0.5, y: 0.25 } },
    ],
    decisions: [{ task: 'pick-db', question: 'Which database?', options: [{ label: 'Postgres', answer: 'Use Postgres' }, { label: 'Hold off', answer: 'Not yet', mode: 'release' }] }],
  }));
  const publish = (id, ...extra) => execFileSync(join(ROOT, 'bin', 'fm-review-publish.sh'), [id, '--title', `Review ${id}`, '--document', doc, '--screen', `${shot}=Login screen`, '--findings', spec, ...extra], { env: fixture.env, stdio: 'pipe' });
  publish('plan-a');
  const deck = await startServer({ records: createRecords({ root: ROOT, home: fixture.home, env: fixture.env }), distDir: dist, host: '127.0.0.1', port: 0 });
  const origin = `http://127.0.0.1:${deck.port}`;
  return {
    deck, fixture, publish, origin,
    get: (p) => fetch(origin + p),
    post: (p, body, headers = { origin }) => fetch(origin + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }),
    bin: (name, args, input) => execFileSync(join(ROOT, 'bin', name), args, { env: fixture.env, input }).toString(),
  };
}

describe('review items', () => {
  let ctx;
  before(async () => { ctx = await boot(); });
  after(() => ctx.deck.close());

  test('the list summarises each item and counts open decisions', async () => {
    const list = await (await ctx.get('/api/reviews')).json();
    assert.equal(list.items.length, 1);
    assert.deepEqual(list.items[0].findings, { high: 1, medium: 1, low: 1 });
    assert.equal(list.items[0].decisionsOpen, 1);
    assert.equal(list.open, 1);
  });

  test('an item has findings ranked by severity, numbered, with the document and screens', async () => {
    const r = await (await ctx.get('/api/reviews/plan-a')).json();
    assert.deepEqual(r.findings.map((f) => [f.n, f.severity, f.title]), [[1, 'high', 'No rollback step'], [2, 'medium', 'Button is easy to miss'], [3, 'low', 'Heading is vague']]);
    assert.equal(r.document, '# Plan\nStep one\nStep two\nStep three');
    assert.equal(r.screens.length, 1);
    assert.equal(r.decisions[0].state, 'open');
    assert.ok(!JSON.stringify(r).includes(ctx.fixture.home), 'home path must not be served');
  });

  test('a screenshot is served only for a listed screen', async () => {
    const ok = await ctx.get('/api/reviews/plan-a/screens/0');
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await ok.arrayBuffer()), PNG);
    assert.equal((await ctx.get('/api/reviews/plan-a/screens/1')).status, 404);
    assert.equal((await ctx.get('/api/reviews/plan-a/screens/x')).status, 404);
  });

  test('unknown and malformed ids are 404, never a file read', async () => {
    assert.equal((await ctx.get('/api/reviews/nope')).status, 404);
    assert.equal((await ctx.get('/api/reviews/..%2f..%2fstate')).status, 404);
    assert.equal((await ctx.get('/api/reviews/Bad_ID')).status, 404);
  });

  test('a question goes to the inbox as one note and its reply is threaded and kept', async () => {
    const body = { requestId: 'ask-1', quote: 'Step two', anchor: { kind: 'lines', start: 3, end: 3 }, question: 'Can this run in parallel?' };
    const first = await ctx.post('/api/reviews/plan-a/ask', body);
    assert.equal(first.status, 201);
    const { id } = await first.json();
    assert.equal((await (await ctx.post('/api/reviews/plan-a/ask', body)).json()).id, id, 'a retry replays the same note');
    const inbox = await (await ctx.get('/api/inbox')).json();
    assert.equal(inbox.pending.length, 1);
    assert.match(inbox.pending[0].body, /Question about the review "Review plan-a" \(plan-a\), on line 3/);
    assert.match(inbox.pending[0].body, /> Step two/);
    assert.match(inbox.pending[0].body, /Can this run in parallel\?/);

    let r = await (await ctx.get('/api/reviews/plan-a')).json();
    assert.equal(r.threads.length, 1);
    assert.equal(r.threads[0].reply, null);

    ctx.bin('fm-inbox.sh', ['reply', id, 'Yes, steps two and three are independent.']);
    r = await (await ctx.get('/api/reviews/plan-a')).json();
    assert.equal(r.threads[0].reply.body, 'Yes, steps two and three are independent.');

    // Publishing the item again keeps the conversation.
    ctx.publish('plan-a');
    r = await (await ctx.get('/api/reviews/plan-a')).json();
    assert.equal(r.threads.length, 1);
    assert.equal(r.threads[0].reply.body, 'Yes, steps two and three are independent.');
  });

  test('bad questions are refused', async () => {
    assert.equal((await ctx.post('/api/reviews/plan-a/ask', { requestId: 'a', question: '  ' })).status, 400);
    assert.equal((await ctx.post('/api/reviews/plan-a/ask', { question: 'hi' })).status, 400);
    assert.equal((await ctx.post('/api/reviews/plan-a/ask', { requestId: 'b', question: 'hi', anchor: { kind: 'lines', start: 5, end: 2 } })).status, 400);
    assert.equal((await ctx.post('/api/reviews/plan-a/ask', { requestId: 'c', question: 'hi', anchor: { kind: 'finding', id: 'zzz' } })).status, 400);
    assert.equal((await ctx.post('/api/reviews/plan-a/ask', { requestId: 'd', question: 'hi' }, { origin: 'http://evil.example' })).status, 403);
  });

  test('a decision button answers through the captain-hold record, once', async () => {
    assert.equal((await ctx.post('/api/reviews/plan-a/answer', { task: 'pick-db', option: 9 })).status, 400);
    assert.equal((await ctx.post('/api/reviews/plan-a/answer', { task: 'other-task', option: 0 })).status, 400);
    assert.equal((await ctx.post('/api/reviews/plan-a/answer', { task: 'pick-db', option: 0 }, { origin: 'http://evil.example' })).status, 403);
    const res = await ctx.post('/api/reviews/plan-a/answer', { task: 'pick-db', option: 0 });
    assert.equal(res.status, 200);
    // The hold is closed by the existing answer path, and the answer text is the option's.
    assert.throws(() => ctx.bin('fm-captain-hold.sh', ['open', 'pick-db']), (e) => e.status === 1);
    assert.match(ctx.bin('fm-tasks-axi.sh', ['show', 'pick-db']), /Use Postgres/);
    const r = await (await ctx.get('/api/reviews/plan-a')).json();
    assert.equal(r.decisions[0].state, 'closed');
    assert.equal(r.decisions[0].chosen.label, 'Postgres');
    assert.equal((await ctx.post('/api/reviews/plan-a/answer', { task: 'pick-db', option: 1 })).status, 409);
    const notes = (await (await ctx.get('/api/inbox')).json()).pending.filter((n) => n.body.includes('pick-db'));
    assert.equal(notes.length, 1, 'one note, and the refused retry sent none');
    assert.match(notes[0].body, /Postgres/);
    assert.match(notes[0].body, /Use Postgres/);
    assert.match(notes[0].body, /review plan-a/);
  });
});

describe('per-question decisions under one held task', () => {
  let ctx;
  const questions = ['q1', 'q2', 'q3'].map((id, n) => ({
    id,
    question: `Question ${n + 1}?`,
    options: [{ label: 'Yes', answer: `Yes to ${id}` }, { label: 'No', answer: `No to ${id}`, recommended: true }, { label: 'Later', answer: `Later for ${id}` }],
  }));
  const findings = { summary: 'Three open questions.', findings: [], hold: 'design-qs', questions };
  const view = async () => (await ctx.get('/api/reviews/design-1')).json();
  const pick = (question, option, body = {}) => ctx.post('/api/reviews/design-1/question', { question, option, ...body });
  const heldNotes = async () => (await (await ctx.get('/api/inbox')).json()).pending.filter((n) => n.body.includes('design-qs'));
  const isOpen = () => {
    try {
      ctx.bin('fm-captain-hold.sh', ['open', 'design-qs']);
      return true;
    } catch (e) {
      if (e.status === 1) return false;
      throw e;
    }
  };

  before(async () => {
    ctx = await boot();
    ctx.bin('fm-tasks-axi.sh', ['add', 'design-qs', 'Answer the design questions', '--kind', 'captain']);
    ctx.bin('fm-tasks-axi.sh', ['hold', 'design-qs', '--reason', 'Three design questions', '--kind', 'captain']);
    const file = join(mkdtempSync(join(tmpdir(), 'review-qs-')), 'findings.json');
    writeFileSync(file, JSON.stringify(findings));
    ctx.publish('design-1', '--findings', file);
  });
  after(() => ctx.deck.close());

  test('the item lists each question with its options, the recommended one marked, and no answer yet', async () => {
    const r = await view();
    assert.deepEqual(r.questions.map((q) => q.id), ['q1', 'q2', 'q3']);
    assert.deepEqual(r.questions[0].options.map((o) => [o.label, !!o.recommended]), [['Yes', false], ['No', true], ['Later', false]]);
    assert.ok(r.questions.every((q) => q.chosen === null));
    assert.deepEqual({ task: r.hold.task, state: r.hold.state }, { task: 'design-qs', state: 'open' });
  });

  test('an answer is kept per question and leaves the hold open, and can be changed', async () => {
    assert.equal((await pick('q2', 0)).status, 200);
    let r = await view();
    assert.equal(r.questions[1].chosen.label, 'Yes');
    assert.equal(r.questions[0].chosen, null);
    assert.equal(r.hold.state, 'open');
    assert.equal(isOpen(), true, 'a partial answer does not close the hold');
    assert.equal((await pick('q2', 1)).status, 200);
    assert.equal((await view()).questions[1].chosen.label, 'No');
    assert.equal((await heldNotes()).length, 0, 'no note until the hold closes');
  });

  test('bad questions, options and origins are refused', async () => {
    assert.equal((await pick('nope', 0)).status, 400);
    assert.equal((await pick('q1', 3)).status, 400);
    assert.equal((await pick('q1', -1)).status, 400);
    assert.equal((await ctx.post('/api/reviews/design-1/question', { question: 'q1', option: 0 }, { origin: 'http://evil.example' })).status, 403);
  });

  test('answering the last question closes the hold with a short line and sends one note with every answer', async () => {
    assert.equal((await pick('q3', 2)).status, 200);
    assert.equal(isOpen(), true, 'q1 is still unanswered');
    const res = await (await pick('q1', 0)).json();
    assert.equal(res.closed, true);
    assert.equal(isOpen(), false);
    assert.match(ctx.bin('fm-tasks-axi.sh', ['show', 'design-qs']), /Answered 3 of 3 review questions/);
    const notes = await heldNotes();
    assert.equal(notes.length, 1);
    for (const line of ['q1', 'Yes to q1', 'q2', 'No to q2', 'q3', 'Later for q3']) assert.match(notes[0].body, new RegExp(line));
    const r = await view();
    assert.equal(r.hold.state, 'closed');
    assert.deepEqual(r.questions.map((q) => q.chosen.label), ['Yes', 'No', 'Later']);
    assert.equal((await pick('q1', 1)).status, 409, 'no changes once the hold is closed');
  });

  test('Done for now closes the hold with the unanswered questions named, and answers carry over a republish', async () => {
    ctx.bin('fm-tasks-axi.sh', ['add', 'design-qs2', 'Answer more', '--kind', 'captain']);
    ctx.bin('fm-tasks-axi.sh', ['hold', 'design-qs2', '--reason', 'More questions', '--kind', 'captain']);
    const file = join(mkdtempSync(join(tmpdir(), 'review-qs-')), 'findings.json');
    writeFileSync(file, JSON.stringify({ ...findings, hold: 'design-qs2' }));
    ctx.publish('design-2', '--findings', file);
    const post = (action, body) => ctx.post(`/api/reviews/design-2/${action}`, body);
    assert.equal((await post('finish', {})).status, 400, 'finishing with nothing answered is refused');
    assert.equal((await post('question', { question: 'q3', option: 0 })).status, 200);
    ctx.publish('design-2', '--findings', file);
    const r = await (await ctx.get('/api/reviews/design-2')).json();
    assert.equal(r.questions[2].chosen.label, 'Yes', 'a republish keeps recorded answers');
    assert.equal((await post('finish', {})).status, 200);
    assert.match(ctx.bin('fm-tasks-axi.sh', ['show', 'design-qs2']), /Answered 1 of 3 review questions; unanswered: q1, q2/);
    const notes = (await (await ctx.get('/api/inbox')).json()).pending.filter((n) => n.body.includes('design-qs2'));
    assert.equal(notes.length, 1);
    assert.match(notes[0].body, /Yes to q3/);
    assert.equal((await post('finish', {})).status, 409);
  });
});
