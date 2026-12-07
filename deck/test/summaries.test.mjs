import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventsFromStatus, nextStep, whyFromBrief } from '../server/summaries.mjs';

test('why is the first sentence of the captain intent', () => {
  const brief = "# Task\n## Captain's intent\nAdd dark mode to settings. Also keep it fast.\n\nMore.\n\n## Firstmate spec\n- x";
  assert.equal(whyFromBrief(brief), 'Add dark mode to settings.');
  assert.equal(whyFromBrief('no intent here'), null);
});

test('events become plain sentences without ids, stamps or keys', () => {
  const log = ['working [at=1]: setup done', 'needs-decision [at=2] [key=k-1]: REST or GraphQL?', 'weird line', 'resolved [at=3] [key=k-1]: REST'].join('\n');
  const out = eventsFromStatus(log);
  assert.deepEqual(out, ['Working: setup done', 'Asked: REST or GraphQL?', 'Answered: REST']);
  assert.ok(out.every((l) => !/\[|at=|key=/.test(l)));
});

test('next step follows current state', () => {
  assert.match(nextStep({ questions: [{}], state: 'working' }).next, /your answer/);
  assert.equal(nextStep({ questions: [{}], state: 'unknown' }).badge, 'Waiting on you');
  assert.match(nextStep({ pr: 'u', state: 'unknown', lastEvent: { state: 'done' }, questions: [] }).next, /ready/);
  assert.equal(nextStep({ pr: 'u', state: 'unknown', lastEvent: { state: 'done' }, questions: [] }).badge, 'PR ready');
  // A fix round after an earlier done: the current state wins over the old event.
  const fixing = nextStep({ pr: 'u', state: 'working', lastEvent: { state: 'done' }, questions: [] });
  assert.equal(fixing.badge, 'Working');
  assert.doesNotMatch(fixing.next, /ready/);
  assert.equal(nextStep({ pr: 'u', state: 'failed', lastEvent: { state: 'done' }, questions: [] }).badge, 'Failed');
  assert.equal(nextStep({ pr: 'u', state: 'blocked', lastEvent: { state: 'done' }, questions: [] }).badge, 'Stuck');
  assert.equal(nextStep({ state: 'unknown', questions: [] }).badge, 'Stopped');
  assert.match(nextStep({ state: 'working', questions: [] }).badge, /Working/);
});

test('a why that only repeats the title is dropped', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { workerSummary } = await import('../server/summaries.mjs');
  const home = mkdtempSync(join(tmpdir(), 'sum-'));
  mkdirSync(join(home, 'data', 'w1'), { recursive: true });
  writeFileSync(join(home, 'data', 'w1', 'brief.md'), "## Captain's intent\nDesign the export API.\n");
  const w = { id: 'w1', title: 'Design the export API', questions: [], state: 'working' };
  assert.equal((await workerSummary({ home, w })).why, null);
  assert.equal((await workerSummary({ home, w: { ...w, title: 'Export API' } })).why, 'Design the export API.');
  assert.equal((await workerSummary({ home, w: { ...w, id: 'none' } })).why, null);
});
