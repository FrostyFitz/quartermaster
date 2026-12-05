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
const snapshot = {
  generatedAt: '2026-12-05T10:00:00.000Z',
  schemaVersion: 3,
  providers: [{
    provider: 'claude', label: 'Claude', source: 'oauth', plan: 'max',
    windows: [win('five_hour', 'session', 'session', 42, '2026-12-05T15:00:00+00:00'), win('seven_day', 'week', 'weekly', 7.4, '2026-12-12T13:00:00+00:00'), win('model:fable', 'Fable week', 'model', 80, '2026-12-12T13:00:00+00:00')],
    state: { status: 'fresh', stale: false, sourcesTried: ['oauth-file'], refreshedAt: '2026-12-05T09:59:00.000Z' },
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
      assert.equal(q.windows[0].resetsAt, '2026-12-05T15:00:00+00:00');
    } finally {
      await deck.close();
    }
  });
});
