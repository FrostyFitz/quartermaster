import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { createRadar } from '../server/radar.mjs';
import { projectFleet, refsOf } from '../server/records.mjs';
import { transcriptDir, usageOf, workerUsage } from '../server/usage.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const WEB = 'https://github.com/acme/webapp';

describe('refs in the fleet projection', () => {
  test('refsOf finds issue and PR URLs in title, body and links, lower-cased and de-duplicated', () => {
    const r = { title: `Fix ${WEB}/issues/12.`, links: [`${WEB}/pull/44`], body_lines: [`see (${WEB}/issues/12) and https://example.com/x/y/issues/1`] };
    assert.deepEqual(refsOf(r), [`${WEB}/issues/12`, `${WEB}/pull/44`]);
    assert.deepEqual(refsOf(null, [`${WEB.toUpperCase()}/PULL/7`]), [`${WEB}/pull/7`]);
  });

  test('queue cards and workers carry refs', () => {
    const snap = {
      generated: new Date().toISOString(),
      backlog: { records: [{ structured: true, state: 'queued', id: 'chat-task', title: 'Chat task', body_lines: [`${WEB}/issues/30`], links: [] }] },
      tasks: [{ id: 'w1', backlog: { title: 'w', links: [`${WEB}/issues/12`] }, pr: { url: `${WEB}/pull/44` } }],
    };
    const f = projectFleet(snap);
    assert.deepEqual(f.queue[0].refs, [`${WEB}/issues/30`]);
    assert.deepEqual(f.workers[0].refs.sort(), [`${WEB}/issues/12`, `${WEB}/pull/44`]);
  });
});

describe('radar status from any task that refers to an item', () => {
  const fleet = {
    waiting: { prs: [{ id: 'done-w', url: `${WEB}/pull/41` }], decisions: [] },
    workers: [
      { id: 'busy-w', pr: null, refs: [`${WEB}/issues/12`] },
      { id: 'done-w', pr: `${WEB}/pull/41`, refs: [`${WEB}/pull/41`, `${WEB}/issues/33`] },
    ],
    queue: [{ id: 'chat-task', refs: [`${WEB}/issues/30`, `${WEB}/issues/12`] }],
  };
  test('queued, in progress and ready, each naming the task', async () => {
    const fx = makeHome();
    const radar = createRadar({ root: ROOT, home: fx.home, records: { fleet: async () => fleet }, env: fx.env, selfDir: fx.selfDir });
    const { items } = await radar.list();
    const at = (n) => items.find((i) => i.repo === 'acme/webapp' && i.number === n);
    assert.deepEqual(at(30).task, { id: 'chat-task', state: 'queued' });
    assert.deepEqual(at(12).task, { id: 'busy-w', state: 'working' }, 'a worker outranks a queued item');
    assert.deepEqual(at(33).task, { id: 'done-w', state: 'ready' });
    assert.deepEqual(at(41).task, { id: 'done-w', state: 'ready' });
    assert.equal(at(30).queued, true);
    assert.equal(at(9).task, null);
    assert.equal(at(30).taskId, null, 'only a worker PR can be merged from the deck');
  });
});

describe('radar milestones', () => {
  test('each item carries its milestone, or null', async () => {
    const fx = makeHome();
    const radar = createRadar({ root: ROOT, home: fx.home, records: { fleet: async () => ({ waiting: { prs: [], decisions: [] }, workers: [], queue: [] }) }, env: fx.env, selfDir: fx.selfDir });
    const { items } = await radar.list();
    assert.equal(items.find((i) => i.repo === 'acme/webapp' && i.number === 12).milestone, 'v2.0');
    assert.equal(items.find((i) => i.repo === 'acme/webapp' && i.number === 41).milestone, 'v2.0');
    assert.equal(items.find((i) => i.repo === 'acme/webapp' && i.number === 30).milestone, null);
    // The detail carries it too: the item itself, not a refresh of the list.
    assert.equal((await radar.detail('acme/webapp', 'issue', 12)).milestone, 'v2.0');
  });
});

describe('worker usage from the Claude Code transcript', () => {
  const line = (id, u) => JSON.stringify({ type: 'assistant', message: { id, usage: u } });
  const text = [
    line('m1', { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 }),
    line('m1', { input_tokens: 10, output_tokens: 7, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 }), // the streamed repeat replaces the first
    JSON.stringify({ type: 'user', message: { content: 'hi' } }),
    'not json "usage"',
    line('m2', { input_tokens: 3, output_tokens: 4, cache_read_input_tokens: 200, cache_creation_input_tokens: 0 }),
  ].join('\n');

  test('context is the latest turn; totals count each message once', () => {
    assert.deepEqual(usageOf(text), { context: 203, total: 10 + 7 + 100 + 20 + 3 + 4 + 200, input: 13, output: 11, cacheRead: 300, cacheWrite: 20, turns: 2 });
    assert.equal(usageOf('{"type":"user"}\n'), null);
  });

  test('reads the newest transcript for the worktree and returns null when there is none', async () => {
    const base = mkdtempSync(join(tmpdir(), 'deck-claude-'));
    const worktree = '/work/tree.1/x';
    assert.equal(await workerUsage(worktree, base), null);
    const dir = transcriptDir(worktree, base);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'old.jsonl'), line('a', { input_tokens: 1, output_tokens: 1 }));
    utimesSync(join(dir, 'old.jsonl'), 1, 1);
    writeFileSync(join(dir, 'new.jsonl'), text);
    assert.equal((await workerUsage(worktree, base)).context, 203);
    assert.equal(await workerUsage(null, base), null);
  });
});
