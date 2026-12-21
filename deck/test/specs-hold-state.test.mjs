// The Spec list asks "was this tests hold answered Approve tests?" through `fm-spec.sh hold-state`, a process chain
// that starts several tasks-axi calls. An open page polls the list, so that check must run at most once per hold per
// interval and be shared by concurrent requests, never once per request.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { createSpecs } from '../server/specs.mjs';

const N = 3;
const ids = Array.from({ length: N }, (_, i) => `spec-${i}`);

function setup({ holdState = async () => 'approved' } = {}) {
  const h = mkdtempSync(join(tmpdir(), 'specs-hold-state-'));
  for (const id of ids) {
    const d = join(h, 'data', id, 'spec');
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'spec.json'), JSON.stringify({ schema: 'qm-spec.v1', task: id, title: id, decision: `${id}-spec-approval`, tests_decision: `${id}-tests-approval`, tests: { files: { 't.mjs': 'x' } } }));
    writeFileSync(join(d, 'spec.md'), id);
  }
  const calls = [];
  const exec = async (_cmd, args) => {
    if (args[0] !== 'hold-state') return '';
    calls.push(args[1]);
    await new Promise((r) => setTimeout(r, 30));
    return holdState(args[1]);
  };
  const holds = { state: async () => 'closed' };
  const specs = createSpecs({ home: h, env: {}, exec, bin: (n) => n, sendNote: async () => {}, holds, notifyDecision: async () => {} });
  return { specs, calls };
}

const testsState = (out, id) => out.items.find((i) => i.id === id).tests.state;

describe('hold-state is computed once, not per request', () => {
  test('concurrent listings share one hold-state per hold, and repeats inside the interval start none', async () => {
    const { specs, calls } = setup();
    const outs = await Promise.all(Array.from({ length: 10 }, () => specs.list()));
    assert.equal(calls.length, N, `expected ${N} hold-state runs for 10 concurrent listings, saw ${calls.length}`);
    for (const o of outs) assert.equal(testsState(o, 'spec-0'), 'approved');
    await specs.list();
    assert.equal(calls.length, N, 'a listing inside the interval started another hold-state');
  });

  test('a failing hold-state shows not approved and is retried on the next listing', async () => {
    let fail = true;
    const { specs, calls } = setup({
      holdState: async () => {
        if (fail) throw new Error('boom');
        return 'approved';
      },
    });
    assert.equal(testsState(await specs.list(), 'spec-0'), 'draft');
    fail = false;
    assert.equal(testsState(await specs.list(), 'spec-0'), 'approved');
    assert.equal(calls.length, N * 2);
  });
});
