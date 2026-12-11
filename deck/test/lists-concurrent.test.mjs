// The Spec and Review lists look up each captain hold with one `fm-captain-hold.sh open` process.
// A list must overlap those lookups (within a pool limit), not run them one after another.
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

// A stand-in for the bin tool: every `open` takes DELAY ms, and we record how many run at once.
function fakeHolds(exitFor = () => 0) {
  const seen = { calls: [], inFlight: 0, peak: 0 };
  const exec = async (_cmd, args) => {
    seen.calls.push(args[1]);
    seen.inFlight += 1;
    seen.peak = Math.max(seen.peak, seen.inFlight);
    await new Promise((r) => setTimeout(r, DELAY));
    seen.inFlight -= 1;
    const code = exitFor(args[1]);
    if (code) throw Object.assign(new Error('exit'), { code });
    return '';
  };
  return { seen, holds: createHolds({ bin: (n) => n, env: {}, exec }) };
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

describe('lists look up holds concurrently', () => {
  test('specs list: lookups overlap, stay within the pool, and the list keeps its order', async () => {
    const h = home();
    for (let i = 0; i < N; i++) {
      const id = `spec-${String(i).padStart(2, '0')}`;
      const d = join(h, 'data', id, 'spec');
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, 'spec.json'), JSON.stringify({ schema: 'qm-spec.v1', task: id, title: id, decision: `${id}-spec-approval`, tests_decision: `${id}-tests-approval`, tests: { files: { 't.mjs': 'x' } } }));
      writeFileSync(join(d, 'spec.md'), id);
    }
    const { seen, holds } = fakeHolds((task) => (task.endsWith('00-spec-approval') ? 1 : 0));
    const specs = createSpecs({ home: h, env: {}, exec: async () => '', bin: (n) => n, sendNote: async () => {}, holds, notifyDecision: async () => {} });
    const { out, ms } = await timed(() => specs.list());
    assert.equal(seen.calls.length, N * 2);
    assert.ok(seen.peak > 1, `lookups ran one at a time (peak ${seen.peak})`);
    assert.ok(seen.peak <= 8, `too many at once (peak ${seen.peak})`);
    assert.ok(ms < N * 2 * DELAY * 0.5, `took ${ms} ms for ${N * 2} lookups`);
    assert.equal(out.items.length, N);
    assert.equal(out.items.find((i) => i.id === 'spec-00').state, 'approved');
    assert.equal(out.open, N); // every spec still has an awaiting tests decision
  });

  test('reviews list: lookups overlap and stay within the pool', async () => {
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
    assert.ok(seen.peak > 1, `lookups ran one at a time (peak ${seen.peak})`);
    assert.ok(seen.peak <= 8, `too many at once (peak ${seen.peak})`);
    assert.ok(ms < N * DELAY * 0.5, `took ${ms} ms for ${N} lookups`);
  });

  test('holds.state keeps its answers and its cache', async () => {
    const { seen, holds } = fakeHolds((t) => ({ a: 0, b: 1, c: 3, d: 2 })[t]);
    assert.deepEqual(await Promise.all(['a', 'b', 'c', 'd'].map((t) => holds.state(t))), ['open', 'closed', 'gone', 'unknown']);
    await holds.state('a');
    assert.equal(seen.calls.length, 4);
  });
});
