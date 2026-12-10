import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectFleet } from '../server/records.mjs';

const held = (id) => ({ id, structured: true, state: 'queued', captain_actionable: true, hold_reason: 'Allow the change?' });
const worker = (id, key) => ({ id, backlog: { title: id }, hints: { open_decisions: [{ key, summary: 'raw jargon ' + key }] } });
const snap = (records, tasks) => ({ generated: '2026-12-10T00:00:00Z', backlog: { records }, tasks });

test('a worker question already held as a decision for the owner is not listed raw', () => {
  const { waiting } = projectFleet(snap([held('task-a-test-change')], [worker('task-a', 'test-change')]));
  assert.deepEqual(waiting.decisions.map((d) => d.id), ['task-a-test-change']);
  assert.deepEqual(waiting.questions, []);
});

test('a question with no held decision of its own is still listed, even beside a held one', () => {
  const tasks = [worker('task-a', 'other'), worker('task-b', 'test-change')];
  const { waiting } = projectFleet(snap([held('task-a-test-change')], tasks));
  assert.deepEqual(waiting.questions.map((q) => `${q.workerId}/${q.key}`).sort(), ['task-a/other', 'task-b/test-change']);
});
