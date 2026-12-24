import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createRecords } from '../server/records.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const dist = mkdtempSync(join(tmpdir(), 'deck-dist-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>deck</title>');

describe('answering from Waiting on you', () => {
  let deck;
  let origin;
  let fixture;
  let records;
  const post = (p, body, headers = { origin }) => fetch(origin + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const get = (p) => fetch(origin + p);
  const bin = (name, args) => execFileSync(join(ROOT, 'bin', name), args, { env: fixture.env, stdio: 'pipe' }).toString();
  const waiting = async () => (await (await get('/api/fleet')).json()).waiting;

  before(async () => {
    fixture = makeHome();
    bin('fm-tasks-axi.sh', ['add', 'drop-me', 'Retire the old exporter', '--kind', 'captain']);
    bin('fm-tasks-axi.sh', ['hold', 'drop-me', '--reason', 'Keep the old exporter?', '--kind', 'captain']);
    records = createRecords({ root: ROOT, home: fixture.home, env: fixture.env });
    deck = await startServer({ records, distDir: dist, host: '127.0.0.1', port: 0 });
    origin = `http://127.0.0.1:${deck.port}`;
  });
  after(() => deck.close());

  test('a reply to a held decision closes it with the owner’s words and removes it from the list', async () => {
    assert.deepEqual((await waiting()).decisions.map((d) => d.id).sort(), ['drop-me', 'pick-db']);
    const res = await post('/api/waiting/decision', { task: 'pick-db', text: '  Use ClickHouse,\n  but only for   reports ' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).answer, 'Use ClickHouse, but only for reports');
    assert.throws(() => bin('fm-captain-hold.sh', ['open', 'pick-db']), (e) => e.status === 1);
    assert.match(bin('fm-tasks-axi.sh', ['show', 'pick-db']), /Use ClickHouse, but only for reports/);
    assert.deepEqual((await waiting()).decisions.map((d) => d.id), ['drop-me']);
    const pending = (await (await get('/api/inbox')).json()).pending.filter((n) => n.body.includes('pick-db'));
    assert.equal(pending.length, 1, 'one note tells Quartermaster');
    assert.match(pending[0].body, /pick-db/);
    assert.match(pending[0].body, /Use ClickHouse, but only for reports/);
    assert.match(pending[0].body, /Waiting on you/);
    assert.equal((await post('/api/waiting/decision', { task: 'pick-db', text: 'again' })).status, 409, 'a closed decision cannot be answered twice');
  });

  test('a hold with options shows them in the snapshot and a click answers with the stored words', async () => {
    bin('fm-captain-hold.sh', ['hold', 'balance-pass', '--title', 'Balance pass', '--reason', 'Start the balance pass?', '--repo', 'sample', '--option', 'Yes=Yes, start the balance pass.', '--option', 'Not yet=Not yet.']);
    await records.refresh();
    const d = (await waiting()).decisions;
    assert.equal(d[0].id, 'balance-pass', 'newest decision first');
    assert.deepEqual(d[0].holdOptions, [{ label: 'Yes', answer: 'Yes, start the balance pass.' }, { label: 'Not yet', answer: 'Not yet.' }]);
    assert.deepEqual(d.find((x) => x.id !== 'balance-pass').holdOptions, []);
    assert.equal((await post('/api/waiting/decision', { task: 'balance-pass', option: 'Nope' })).status, 400, 'an option the hold does not carry is refused');
    const res = await post('/api/waiting/decision', { task: 'balance-pass', option: 'Yes', text: 'ignored words' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).answer, 'Yes, start the balance pass.');
    assert.throws(() => bin('fm-captain-hold.sh', ['open', 'balance-pass']), (e) => e.status === 1);
    const notes = (await (await get('/api/inbox')).json()).pending.filter((n) => n.body.includes('balance-pass'));
    assert.equal(notes.length, 1, 'one note tells Quartermaster');
    assert.match(notes[0].body, /Yes, start the balance pass\./);
  });

  test('drop records a fixed answer and closes the decision', async () => {
    const res = await post('/api/waiting/decision', { task: 'drop-me', drop: true, text: 'ignored' });
    assert.equal(res.status, 200);
    assert.match(bin('fm-tasks-axi.sh', ['show', 'drop-me']), /Drop this; no longer needed\./);
    assert.deepEqual((await waiting()).decisions, []);
  });

  test('bad replies and cross-origin posts are refused', async () => {
    assert.equal((await post('/api/waiting/decision', { task: 'sso-login', text: '   ' })).status, 400);
    assert.equal((await post('/api/waiting/decision', { task: 'sso-login', text: 'x'.repeat(501) })).status, 400);
    assert.equal((await post('/api/waiting/decision', { task: '../etc', text: 'hi' })).status, 400);
    assert.equal((await post('/api/waiting/decision', { task: 'sso-login', text: 'hi' })).status, 409, 'a task that is not held for the owner is not answered');
    assert.equal((await post('/api/waiting/decision', { task: 'sso-login', text: 'hi' }, { origin: 'http://evil.example' })).status, 403);
    assert.equal((await post('/api/waiting/decision', { task: 'sso-login', text: 'hi' }, {})).status, 403);
  });

  test('a reply to a worker question goes to Quartermaster as one inbox note, not into the worker', async () => {
    const text = 'Reply to the worker on “Design the export API” (api-shape):\n> Should the export API be REST or GraphQL?\n\nREST, keep it simple.';
    const body = { text, requestId: 'waiting-q-api-shape-1' };
    const first = await post('/api/messages', body);
    assert.equal(first.status, 201);
    assert.equal((await (await post('/api/messages', body)).json()).id, (await first.json()).id, 'a retry replays the same note');
    const inbox = await (await get('/api/inbox')).json();
    const mine = inbox.pending.filter((n) => n.body === text);
    assert.equal(mine.length, 1);
  });
});

describe('a question held on an In flight item', () => {
  let deck;
  let origin;
  let fixture;
  let records;
  // The bin tools block the event loop. A short pause before a request lets the client
  // drop a keep-alive connection the server closed meanwhile.
  const tick = () => new Promise((r) => setTimeout(r, 100));
  const post = async (p, body) => {
    await tick();
    return fetch(origin + p, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) });
  };
  const bin = (name, args) => execFileSync(join(ROOT, 'bin', name), args, { env: fixture.env, stdio: 'pipe' }).toString();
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
  const hold = (id, ...more) => bin('fm-captain-hold.sh', ['hold', id, '--reason', 'Accept the new approach?', ...more]);
  const options = ['--option', 'Accept=Accept it and carry on.', '--option', 'Change=Change it first.'];
  const assertStillRunning = (id) => {
    assert.match(show(id), /state: in_flight/, 'the work item stays In flight');
    assert.match(show(id), /held: no/, 'the hold is lifted');
  };
  const asks = (worker, key, question) => appendFileSync(join(fixture.home, 'state', `${worker}.status`), `needs-decision [at=${Math.floor(Date.now() / 1000)}] [key=${key}]: ${question}\n`);

  before(async () => {
    fixture = makeHome();
    records = createRecords({ root: ROOT, home: fixture.home, env: fixture.env });
    deck = await startServer({ records, distDir: dist, host: '127.0.0.1', port: 0 });
    origin = `http://127.0.0.1:${deck.port}`;
  });
  after(() => deck.close());

  test('it is listed with its option buttons', async () => {
    start('run-listed');
    hold('run-listed', ...options);
    const d = (await waiting()).decisions.find((x) => x.id === 'run-listed');
    assert.ok(d, 'the held In flight item is waiting on the owner');
    assert.equal(d.holdReason, 'Accept the new approach?');
    assert.deepEqual(d.holdOptions.map((o) => o.label), ['Accept', 'Change']);
  });

  for (const [name, id, body, words] of [
    ['an option button', 'run-button', { option: 'Accept' }, 'Accept it and carry on.'],
    ['a typed reply', 'run-reply', { text: 'Keep the retry, drop the sleep.' }, 'Keep the retry, drop the sleep.'],
    ['Drop it', 'run-drop', { drop: true }, 'Drop this; no longer needed.'],
  ]) {
    test(`${name} ends the hold, leaves the item In flight, records the words and sends one note`, async () => {
      start(id);
      hold(id, ...options);
      await records.refresh();
      const res = await post('/api/waiting/decision', { task: id, ...body });
      assert.equal(res.status, 200);
      assert.equal((await res.json()).answer, words);
      assertStillRunning(id);
      assert.ok(show(id).includes(words), 'the answer is recorded on the item');
      assert.ok(!(await waiting()).decisions.some((d) => d.id === id), 'the answered question leaves the list');
      const sent = await notes(id);
      assert.equal(sent.length, 1, 'one note tells Quartermaster');
      assert.ok(sent[0].body.includes(words));
      assert.match(sent[0].body, /relay/i, 'the note says to pass the answer to the waiting worker');
    });
  }

  test('a second question on the same item is announced too', async () => {
    start('run-twice');
    hold('run-twice');
    assert.equal((await post('/api/waiting/decision', { task: 'run-twice', text: 'First answer.' })).status, 200);
    hold('run-twice');
    assert.equal((await post('/api/waiting/decision', { task: 'run-twice', text: 'Second answer.' })).status, 200);
    assertStillRunning('run-twice');
    const sent = await notes('run-twice');
    assert.equal(sent.length, 2, 'each question gets its own note');
    assert.ok(sent.some((n) => n.body.includes('Second answer.')));
  });

  test('a held queued item is still closed by its answer', async () => {
    assert.equal((await post('/api/waiting/decision', { task: 'pick-db', text: 'Use Postgres.' })).status, 200);
    assert.match(show('pick-db'), /state: done/);
  });

  test('a deferred hold on it is counted as set aside and not listed', async () => {
    const before = (await waiting()).deferred;
    start('run-later');
    hold('run-later', '--until', '2099-01-01');
    const after = await waiting();
    assert.equal(after.deferred, before + 1);
    assert.ok(!after.decisions.some((d) => d.id === 'run-later'));
  });

  // api-shape is the fixture's parked worker: the snapshot drops the questions of a busy or finished one.
  const asked = async () => (await waiting()).questions.filter((q) => q.workerId === 'api-shape').map((q) => q.key).sort();

  test('a spec approval for an In flight task shows once', async () => {
    asks('api-shape', 'spec-approval', 'spec ready for approval');
    assert.deepEqual(await asked(), ['api-shape-1', 'spec-approval'], 'the worker has open questions');
    bin('fm-captain-hold.sh', ['hold', 'api-shape-spec-approval', '--title', 'Spec for the export API', '--reason', 'Approve the spec?', '--repo', 'webapp']);
    const w = await waiting();
    assert.equal(w.decisions.filter((d) => d.id === 'api-shape-spec-approval').length, 1);
    assert.ok(!w.decisions.some((d) => d.id === 'api-shape'));
    assert.deepEqual(await asked(), ['api-shape-1']);
  });

  test('a numbered tests approval hides the worker’s tests-approval question', async () => {
    asks('api-shape', 'tests-approval', 'unit tests ready for approval');
    assert.ok((await asked()).includes('tests-approval'), 'the worker has an open question');
    bin('fm-captain-hold.sh', ['hold', 'api-shape-tests-approval-2', '--title', 'Tests for the export API', '--reason', 'Approve the revised tests?', '--repo', 'webapp']);
    assert.equal((await waiting()).decisions.filter((d) => d.id === 'api-shape-tests-approval-2').length, 1);
    assert.deepEqual(await asked(), ['api-shape-1'], 'only the tests-approval question is hidden');
  });

  test('a worker’s own open question and a hold on its item show as one card', async () => {
    assert.ok((await asked()).includes('api-shape-1'), 'the worker has an open question');
    hold('api-shape');
    assert.equal((await waiting()).decisions.filter((d) => d.id === 'api-shape').length, 1);
    assert.deepEqual(await asked(), []);
  });
});
