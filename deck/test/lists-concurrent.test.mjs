// The Spec and Review lists ask for every captain hold at once: one `fm-captain-hold.sh open-many` process
// per request, however many specs or reviews there are, and the last known answer while a refresh is slow.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { createHolds } from '../server/holds.mjs';
import { createReviews } from '../server/reviews.mjs';
import { createSpecs } from '../server/specs.mjs';

const N = 12;
const DELAY = 100;

// A stand-in for the bin tool: `open-many <ids>` takes DELAY ms and prints "<id>\t<state>" per id.
function fakeHolds({ stateFor = () => 'open', delay = DELAY, ttlMs } = {}) {
  const seen = { calls: [] };
  const exec = async (_cmd, args) => {
    seen.calls.push(args);
    await new Promise((r) => setTimeout(r, typeof delay === 'function' ? delay() : delay));
    if (args[0] !== 'open-many') throw Object.assign(new Error('exit'), { code: 2 });
    return args.slice(1).map((t) => `${t}\t${stateFor(t)}`).join('\n') + '\n';
  };
  return { seen, holds: createHolds({ bin: (n) => n, env: {}, exec, ttlMs }) };
}

const home = () => {
  const h = mkdtempSync(join(tmpdir(), 'lists-concurrent-'));
  mkdirSync(join(h, 'data'));
  return h;
};

async function timed(fn) {
  const t = Date.now();
  const out = await fn();
  return { out, ms: Date.now() - t };
}

describe('lists look up holds in one batch', () => {
  test('specs list: every hold is one open-many process, and the list keeps its order and states', async () => {
    const h = home();
    for (let i = 0; i < N; i++) {
      const id = `spec-${String(i).padStart(2, '0')}`;
      const d = join(h, 'data', id, 'spec');
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, 'spec.json'), JSON.stringify({ schema: 'qm-spec.v1', task: id, title: id, decision: `${id}-spec-approval`, tests_decision: `${id}-tests-approval`, tests: { files: { 't.mjs': 'x' } } }));
      writeFileSync(join(d, 'spec.md'), id);
    }
    const { seen, holds } = fakeHolds({ stateFor: (task) => (task.endsWith('00-spec-approval') ? 'closed' : 'open') });
    const specs = createSpecs({ home: h, env: {}, exec: async () => '', bin: (n) => n, sendNote: async () => {}, holds, notifyDecision: async () => {} });
    const { out, ms } = await timed(() => specs.list());
    assert.equal(seen.calls.length, 1, `expected one hold process, saw ${seen.calls.length}`);
    assert.deepEqual(seen.calls[0].slice(1).sort(), Array.from({ length: N }, (_, i) => [`spec-${String(i).padStart(2, '0')}-spec-approval`, `spec-${String(i).padStart(2, '0')}-tests-approval`]).flat().sort());
    assert.ok(ms < DELAY * 5, `took ${ms} ms`);
    assert.equal(out.items.length, N);
    assert.equal(out.items.find((i) => i.id === 'spec-00').state, 'approved');
    assert.equal(out.open, N); // every spec still has an awaiting tests decision
  });

  test('reviews list: every hold is one open-many process', async () => {
    const h = home();
    for (let i = 0; i < N; i++) {
      const id = `rev-${i}`;
      mkdirSync(join(h, 'data', 'reviews', id), { recursive: true });
      writeFileSync(join(h, 'data', 'reviews', id, 'review.json'), JSON.stringify({ schema: 'qm-review.v1', id, title: id, kind: 'plan', published: new Date(1e12 + i).toISOString(), findings: [], decisions: [{ task: `${id}-pick`, question: 'q', options: [] }] }));
    }
    const { seen, holds } = fakeHolds();
    const reviews = createReviews({ home: h, env: {}, sendNote: async () => {}, receipts: {}, holds, notifyDecision: async () => {} });
    const { out, ms } = await timed(() => reviews.list());
    assert.equal(out.items.length, N);
    assert.equal(out.open, N);
    assert.equal(seen.calls.length, 1, `expected one hold process, saw ${seen.calls.length}`);
    assert.ok(ms < DELAY * 5, `took ${ms} ms`);
  });

  test('holds.state keeps its answers and its cache', async () => {
    const { seen, holds } = fakeHolds({ stateFor: (t) => ({ a: 'open', b: 'closed', c: 'gone', d: 'unknown' })[t] });
    assert.deepEqual(await Promise.all(['a', 'b', 'c', 'd'].map((t) => holds.state(t))), ['open', 'closed', 'gone', 'unknown']);
    await holds.state('a');
    assert.equal(seen.calls.length, 1);
  });

  test('a failed lookup is unknown for every id asked', async () => {
    const holds = createHolds({ bin: (n) => n, env: {}, exec: async () => { throw Object.assign(new Error('exit'), { code: 2 }); } });
    assert.deepEqual(await Promise.all(['a', 'b'].map((t) => holds.state(t))), ['unknown', 'unknown']);
  });

  test('past its freshness a slow refresh serves the last known answer at once and then the new one', async () => {
    let now = 'open';
    let delay = 0;
    const { holds } = fakeHolds({ stateFor: () => now, delay: () => delay, ttlMs: 20 });
    assert.equal(await holds.state('a'), 'open');
    await new Promise((r) => setTimeout(r, 40));
    now = 'closed';
    delay = 300;
    const { out, ms } = await timed(() => holds.state('a'));
    assert.equal(out, 'open');
    assert.ok(ms < 100, `waited ${ms} ms for a refresh`);
    await new Promise((r) => setTimeout(r, 450));
    assert.equal(await holds.state('a'), 'closed');
  });
});
