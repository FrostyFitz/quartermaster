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
  assert.match(nextStep({ questions: [{}], state: 'working' }), /your answer/);
  assert.match(nextStep({ pr: 'u', state: 'idle', lastEvent: { state: 'done' }, questions: [] }), /ready/);
  assert.match(nextStep({ state: 'working', questions: [] }), /working/);
});
