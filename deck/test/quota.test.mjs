import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createQuota, shapeQuota } from '../server/quota.mjs';
import { run } from '../server/records.mjs';

const win = (id, label, kind, used, resetsAt) => ({ id, label, kind, percentUsed: used, percentRemaining: 100 - used, resetsAt, windowSeconds: 3600 });
// Sample times are relative to now: quota-axi drops a window whose reset time has passed.
const hoursAhead = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
const sessionResets = hoursAhead(3);
const weekResets = hoursAhead(100);
const snapshot = {
  generatedAt: new Date().toISOString(),
  schemaVersion: 3,
  providers: [{
    provider: 'claude', label: 'Claude', source: 'oauth', plan: 'max',
    windows: [win('five_hour', 'session', 'session', 42, sessionResets), win('seven_day', 'week', 'weekly', 7.4, weekResets), win('model:fable', 'Fable week', 'model', 80, weekResets)],
    state: { status: 'fresh', stale: false, sourcesTried: ['oauth-file'], refreshedAt: new Date().toISOString() },
  }],
};
const dir = mkdtempSync(join(tmpdir(), 'deck-quota-'));
const file = join(dir, 'quotas.json');
writeFileSync(file, JSON.stringify(snapshot));
const installed = (() => { try { execFileSync('quota-axi', ['--version'], { stdio: 'pipe' }); return true; } catch { return false; } })();

describe('claude subscription usage', () => {
  test('shapeQuota keeps percent used and reset time per window', () => {
    const out = shapeQuota(JSON.stringify({ providers: [{ provider: 'claude', plan: 'max', state: { refreshedAt: 'r' }, windows: [{ id: 'seven_day', label: 'week', kind: 'weekly', percentRemaining: 92.6, resetsAt: 'x' }, { id: 'odd', percentRemaining: null }] }] }));
    assert.deepEqual(out, { available: true, plan: 'max', refreshedAt: 'r', windows: [{ id: 'seven_day', label: 'week', kind: 'weekly', percentUsed: 7, resetsAt: 'x' }] });
    assert.deepEqual(shapeQuota(JSON.stringify({ providers: [{ provider: 'codex', windows: [] }] })), { available: false });
  });

  test('a failed read is unavailable, not a guess, and one read is shared', async () => {
    let calls = 0;
    const quota = createQuota({ exec: async () => { calls++; throw new Error('boom'); } });
    assert.deepEqual(await quota.get(), { available: false });
    assert.deepEqual(await quota.get(), { available: false });
    assert.equal(calls, 1, 'the answer is cached');
  });

  test('/api/quota serves quota-axi answers from a QUOTA_AXI_SNAPSHOT fixture', { skip: !installed && 'quota-axi is not installed' }, async () => {
    const quota = createQuota({ exec: run, env: { QUOTA_AXI_SNAPSHOT: file } });
    const records = { fleet: async () => ({}) };
    const deck = await startServer({ records, quota, distDir: dir, host: '127.0.0.1', port: 0 });
    try {
      const q = await (await fetch(`http://127.0.0.1:${deck.port}/api/quota`)).json();
      assert.equal(q.available, true);
      assert.equal(q.plan, 'max');
      assert.deepEqual(q.windows.map((w) => [w.id, w.percentUsed]), [['five_hour', 42], ['seven_day', 7], ['model:fable', 80]]);
      assert.equal(q.windows[0].resetsAt, sessionResets);
    } finally {
      await deck.close();
    }
  });
});

const claude = (p) => JSON.stringify({ providers: [{ provider: 'claude', label: 'Claude', ...p }] });
const credits = (extra) => ({ id: 'extra_usage', label: 'extra usage', kind: 'credits', ...extra });

describe('claude usage for accounts without plan windows', () => {
  test('a subscription answer gains no new keys', () => {
    const out = shapeQuota(claude({ plan: 'max', state: { status: 'fresh', refreshedAt: 'r' }, windows: [win('five_hour', 'session', 'session', 42, 'a'), win('model:fable', 'Fable week', 'model', 80, 'b')] }));
    assert.deepEqual(out, { available: true, plan: 'max', refreshedAt: 'r', windows: [
      { id: 'five_hour', label: 'session', kind: 'session', percentUsed: 42, resetsAt: 'a' },
      { id: 'model:fable', label: 'Fable week', kind: 'model', percentUsed: 80, resetsAt: 'b' },
    ] });
  });

  test('a credits window with a limit keeps the dollars and its percent', () => {
    const out = shapeQuota(claude({ plan: 'enterprise', state: { status: 'fresh' }, windows: [credits({ percentUsed: 40, percentRemaining: 60, spentUsd: 12, limitUsd: 30 })] }));
    assert.equal(out.available, true);
    assert.deepEqual(out.windows, [{ id: 'extra_usage', label: 'extra usage', kind: 'credits', percentUsed: 40, resetsAt: null, spentUsd: 12, limitUsd: 30 }]);
  });

  test('a credits window with no limit is kept, with the spend and no percent', () => {
    const out = shapeQuota(claude({ state: { status: 'fresh' }, windows: [credits({ spentUsd: 12.5 })] }));
    assert.equal(out.available, true);
    assert.deepEqual(out.windows, [{ id: 'extra_usage', label: 'extra usage', kind: 'credits', percentUsed: null, resetsAt: null, spentUsd: 12.5, limitUsd: null }]);
  });

  test('each way a read can end with no windows says why', () => {
    const none = (state) => shapeQuota(claude({ windows: [], state }));
    assert.deepEqual(none({ status: 'unavailable', error: 'claude_env_usage_scope_unavailable' }), { available: false, reason: 'plan_limits_unreadable' });
    assert.deepEqual(none({ status: 'auth_required', error: 'Claude sign-in required' }), { available: false, reason: 'signed_out' });
    assert.deepEqual(none({ status: 'rate_limited' }), { available: false, reason: 'rate_limited' });
    assert.deepEqual(none({ status: 'unavailable', error: 'Claude quota unavailable' }), { available: false, reason: 'error' });
    assert.deepEqual(none({ status: 'fresh', stale: false }), { available: false, reason: 'no_limits' });
  });

  test('no claude entry or an unparseable answer stays exactly unavailable', () => {
    assert.deepEqual(shapeQuota(JSON.stringify({ providers: [] })), { available: false });
    assert.deepEqual(shapeQuota(JSON.stringify({})), { available: false });
    assert.throws(() => shapeQuota('not json'));
  });

  test('a failed run is exactly unavailable (no reason is invented)', async () => {
    assert.deepEqual(await createQuota({ exec: async () => { throw new Error('boom'); } }).get(), { available: false });
    assert.deepEqual(await createQuota({ exec: async () => 'not json' }).get(), { available: false });
  });

  test('/api/quota serves a credits-only account', { skip: !installed && 'quota-axi is not installed' }, async () => {
    const d = mkdtempSync(join(tmpdir(), 'deck-quota-credits-'));
    const f = join(d, 'quotas.json');
    writeFileSync(f, JSON.stringify({ generatedAt: new Date().toISOString(), schemaVersion: 3, providers: [{
      provider: 'claude', label: 'Claude', source: 'oauth', plan: 'enterprise',
      windows: [credits({ percentUsed: 40, percentRemaining: 60, spentUsd: 12, limitUsd: 30 })],
      state: { status: 'fresh', stale: false, sourcesTried: ['oauth-file'], refreshedAt: new Date().toISOString() },
    }] }));
    const deck = await startServer({ records: { fleet: async () => ({}) }, quota: createQuota({ exec: run, env: { QUOTA_AXI_SNAPSHOT: f } }), distDir: d, host: '127.0.0.1', port: 0 });
    try {
      const q = await (await fetch(`http://127.0.0.1:${deck.port}/api/quota`)).json();
      assert.equal(q.available, true);
      assert.equal(q.plan, 'enterprise');
      assert.deepEqual(q.windows.map((w) => [w.id, w.spentUsd, w.limitUsd, w.percentUsed]), [['extra_usage', 12, 30, 40]]);
    } finally {
      await deck.close();
    }
  });
});
