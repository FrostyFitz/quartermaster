// The save queue behind every editable spec file (src/spec/saver.ts), driven with a fake server.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createSaver, leaveWarning } from '../src/spec/saver.ts';

// A server that holds one file; each PUT resolves when the test lets it.
function fake(content = 'v0') {
  const s = { content, hash: 'h0', n: 0, puts: [], gates: [] };
  const put = (text, baseHash) => new Promise((resolve, reject) => {
    s.puts.push({ text, baseHash });
    s.gates.push(() => {
      if (baseHash !== s.hash) return reject(Object.assign(new Error('moved on'), { status: 409 }));
      s.content = text;
      s.hash = `h${++s.n}`;
      resolve({ hash: s.hash });
    });
  });
  return { s, put, release: async () => { s.gates.shift()(); await new Promise((r) => setImmediate(r)); } };
}
const tick = () => new Promise((r) => setImmediate(r));
const pause = () => new Promise((r) => setTimeout(r, 20)); // past the 5 ms save delay

describe('spec file save queue', () => {
  test('an edit typed while a save is in flight is sent next, against the hash the first save returned', async () => {
    const f = fake();
    const sv = createSaver(f.put, () => {}, 5);
    sv.edit('a', { content: 'v0', hash: 'h0' });
    void sv.flush(); // pause elapsed, PUT in flight
    await tick();
    sv.edit('ab', { content: 'v0', hash: 'h0' }); // the server has not answered; its hash is still old
    await f.release();
    await tick();
    await f.release();
    assert.deepEqual(f.s.puts, [{ text: 'a', baseHash: 'h0' }, { text: 'ab', baseHash: 'h1' }]);
    assert.equal(f.s.content, 'ab');
    await pause();
    assert.equal(sv.busy, false);
    assert.equal(sv.conflict, false);
  });

  test('undoing to the fetched text during a save still overwrites the older save', async () => {
    const f = fake('v0');
    const sv = createSaver(f.put, () => {}, 5);
    sv.edit('typed', { content: 'v0', hash: 'h0' });
    const first = sv.flush();
    await tick();
    sv.edit('v0', { content: 'v0', hash: 'h0' }); // undo back to what was fetched
    await f.release();
    await tick();
    await f.release();
    await first;
    assert.equal(f.s.content, 'v0');
    await pause();
    assert.equal(sv.busy, false);
  });

  test('flush saves a draft still waiting out its pause', async () => {
    const f = fake();
    const sv = createSaver(f.put, () => {}, 60_000);
    sv.edit('last words', { content: 'v0', hash: 'h0' });
    assert.equal(sv.busy, true);
    const done = sv.flush();
    await tick();
    await f.release();
    await done;
    assert.equal(f.s.content, 'last words');
  });

  test('a refused save holds the draft as a conflict until keepMine retries it', async () => {
    const f = fake();
    const sv = createSaver(f.put, () => {}, 5);
    sv.edit('mine', { content: 'v0', hash: 'h0' });
    f.s.hash = 'agent'; // the agent changed the file meanwhile
    const p = sv.flush();
    await tick();
    await f.release();
    await p;
    assert.equal(sv.conflict, true);
    assert.equal(f.s.content, 'v0');
    sv.keepMine('agent');
    await tick();
    await f.release();
    assert.equal(f.s.content, 'mine');
    assert.equal(sv.conflict, false);
  });
});

describe('leaving the spec editor with an unsaved draft (#122)', () => {
  test('leaveWarning names the file for a dirty draft and stays silent otherwise', () => {
    assert.match(leaveWarning('spec.md', true), /spec\.md/);
    assert.equal(leaveWarning('spec.md', false), null);
  });

  test('a draft whose first save is still in flight is not saved, so leaving warns', async () => {
    const f = fake();
    const sv = createSaver(f.put, () => {}, 5);
    sv.edit('a', { content: 'v0', hash: 'h0' });
    await pause(); // first PUT sent, unanswered
    assert.ok(sv.busy && !sv.conflict && sv.error === null);
    assert.match(leaveWarning('spec.md', 'a' !== f.s.content), /not saved/);
  });

  test('after the first save conflicts the draft is held and leaving still warns', async () => {
    const f = fake();
    const sv = createSaver(f.put, () => {}, 5);
    sv.edit('a', { content: 'v0', hash: 'h0' });
    await pause();
    f.s.hash = 'h-worker'; // the worker edited the file meanwhile
    await f.release();
    assert.ok(sv.conflict);
    assert.match(leaveWarning('spec.md', 'a' !== f.s.content), /not saved/);
  });
});
