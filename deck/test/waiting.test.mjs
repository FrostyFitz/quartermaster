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
