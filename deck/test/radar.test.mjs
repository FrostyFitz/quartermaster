import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createGithub } from '../server/github.mjs';
import { createRadar, mergeBlocker } from '../server/radar.mjs';
import { createRecords, run } from '../server/records.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const dist = mkdtempSync(join(tmpdir(), 'deck-dist-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>deck</title>');

/** Boots the deck on a fixture home. `merge` stands in for bin/fm-pr-merge.sh (its own tests own its guards). */
async function boot({ merge = async () => '' } = {}) {
  const fixture = makeHome();
  const mergeCalls = [];
  const exec = (cmd, args, opts) => (cmd.endsWith('fm-pr-merge.sh') ? (mergeCalls.push(args), merge(args)) : run(cmd, args, opts));
  const records = createRecords({ root: ROOT, home: fixture.home, env: fixture.env });
  const radar = createRadar({ root: ROOT, home: fixture.home, records, exec, env: fixture.env, selfDir: fixture.selfDir });
  const deck = await startServer({ records, radar, distDir: dist, host: '127.0.0.1', port: 0 });
  const origin = `http://127.0.0.1:${deck.port}`;
  const post = (p, body, headers = { origin }) => fetch(origin + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const ghCalls = () => (existsSync(fixture.ghLog) ? readFileSync(fixture.ghLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { deck, fixture, origin, post, mergeCalls, ghCalls, records, get: (p) => fetch(origin + p), item: (repo, kind, n) => fetch(`${origin}/api/radar/item?repo=${repo}&kind=${kind}&number=${n}`) };
}

describe('radar lists', () => {
  let ctx;
  before(async () => { ctx = await boot(); });
  after(() => ctx.deck.close());

  test('repositories are the remote-backed projects plus this quartermaster, never local-only or worker copies', async () => {
    const radar = await (await ctx.get('/api/radar')).json();
    assert.deepEqual(radar.repos.map((r) => r.repo).sort(), ['acme/quartermaster', 'acme/storefront', 'acme/webapp']);
    assert.deepEqual(radar.repos.map((r) => r.project).sort(), ['quartermaster', 'storefront', 'webapp']);
    assert.ok(radar.repos.every((r) => r.error === null));
  });

  test('issues and pull requests carry what the filters need', async () => {
    const { items } = await (await ctx.get('/api/radar')).json();
    assert.equal(items.length, 4 + 4 + 1 + 1 + 1);
    const pr44 = items.find((i) => i.repo === 'acme/webapp' && i.number === 44);
    assert.deepEqual([pr44.kind, pr44.state, pr44.checks, pr44.review, pr44.author], ['pr', 'open', 'fail', 'changes_requested', 'maria']);
    assert.equal(items.find((i) => i.number === 38).state, 'merged');
    assert.equal(items.find((i) => i.number === 9).state, 'closed');
    assert.deepEqual(items.find((i) => i.number === 12).labels.map((l) => l.name), ['bug', 'ui']);
  });

  test('"ready for you" marks only the PR the home recorded as ready, and links it to its task', async () => {
    const { items } = await (await ctx.get('/api/radar')).json();
    assert.deepEqual(items.filter((i) => i.ready).map((i) => `${i.repo}#${i.number}`), ['acme/webapp#41']);
    assert.equal(items.find((i) => i.ready).taskId, 'dark-mode');
    assert.equal(items.find((i) => i.number === 44).taskId, null);
  });

  test('a repository whose read fails is reported without hiding the others', async () => {
    const fixture = makeHome();
    const records = createRecords({ root: ROOT, home: fixture.home, env: fixture.env });
    const flaky = createGithub({ exec: (cmd, args, o) => (args.join(' ').includes('name=storefront') ? Promise.reject(new Error('HTTP 502')) : run(cmd, args, o)), env: fixture.env });
    const radar = createRadar({ root: ROOT, home: fixture.home, records, env: fixture.env, selfDir: fixture.selfDir, provider: flaky });
    const out = await radar.list();
    assert.equal(out.repos.find((r) => r.repo === 'acme/storefront').error, 'HTTP 502');
    assert.ok(out.items.some((i) => i.repo === 'acme/webapp'));
    assert.ok(!out.items.some((i) => i.repo === 'acme/storefront'));
  });

  test('no filesystem paths leak into the API', async () => {
    const text = await (await ctx.get('/api/radar')).text();
    assert.ok(!text.includes(ctx.fixture.home));
  });
});

describe('radar detail', () => {
  let ctx;
  before(async () => { ctx = await boot(); });
  after(() => ctx.deck.close());

  test('a pull request shows checks, review threads and an oldest-first timeline', async () => {
    const d = await (await ctx.item('acme/webapp', 'pr', 44)).json();
    assert.equal(d.checks, 'fail');
    assert.deepEqual(d.checkRuns.map((c) => [c.name, c.result]), [['lint', 'pass'], ['test', 'fail']]);
    assert.equal(d.threads[0].path, 'src/export.ts');
    assert.deepEqual([...new Set(d.timeline.map((t) => t.type))].sort(), ['comment', 'event', 'review']);
    const times = d.timeline.map((t) => Date.parse(t.at));
    assert.deepEqual(times, [...times].sort((a, b) => a - b));
    assert.equal(d.head, 'abc44def');
  });

  test('an issue shows its body and timeline, and works with no summary', async () => {
    const d = await (await ctx.item('acme/webapp', 'issue', 12)).json();
    assert.match(d.body, /Export button|Steps to reproduce/);
    assert.deepEqual(d.summary, { state: 'none' });
    assert.ok(d.timeline.some((t) => t.type === 'comment' && t.who === 'li'));
  });

  test('a repository outside the registry is refused, for reads and for actions', async () => {
    assert.equal((await ctx.item('evil/repo', 'issue', 1)).status, 404);
    const res = await ctx.post('/api/radar/action', { repo: 'evil/repo', kind: 'issue', number: 1, action: 'close' });
    assert.equal(res.status, 404);
    assert.deepEqual(ctx.ghCalls(), []);
  });

  test('an unknown number is a 404', async () => {
    assert.equal((await ctx.item('acme/webapp', 'issue', 999)).status, 404);
  });
});

describe('radar actions', () => {
  let ctx;
  before(async () => { ctx = await boot(); });
  after(() => ctx.deck.close());
  const act = (body) => ctx.post('/api/radar/action', { repo: 'acme/webapp', kind: 'issue', number: 12, ...body });

  test('label, close, reopen and comment go through gh with the right arguments', async () => {
    assert.equal((await act({ action: 'label', add: ['ui'], remove: ['bug'] })).status, 200);
    assert.equal((await act({ action: 'close' })).status, 200);
    assert.equal((await act({ action: 'reopen' })).status, 200);
    assert.equal((await act({ action: 'comment', body: 'Taking a look.' })).status, 200);
    const calls = ctx.ghCalls().map((c) => c.args.join(' '));
    assert.ok(calls.includes('issue edit 12 -R acme/webapp --add-label ui --remove-label bug'));
    assert.ok(calls.includes('issue close 12 -R acme/webapp'));
    assert.ok(calls.includes('issue reopen 12 -R acme/webapp'));
    assert.ok(calls.includes('issue comment 12 -R acme/webapp --body-file -'));
    assert.equal(ctx.ghCalls().find((c) => c.args[1] === 'comment').stdin, 'Taking a look.');
  });

  test('bad input is a 400 and runs nothing', async () => {
    const before = ctx.ghCalls().length;
    assert.equal((await act({ action: 'label' })).status, 400);
    assert.equal((await act({ action: 'label', add: 'ui' })).status, 400);
    assert.equal((await act({ action: 'label', remove: [7] })).status, 400);
    assert.equal((await act({ action: 'comment', body: '  ' })).status, 400);
    assert.equal((await act({ action: 'explode' })).status, 400);
    assert.equal((await act({ action: 'approve' })).status, 400);
    assert.equal((await ctx.post('/api/radar/action', { repo: 'acme/webapp', kind: 'issue', number: 'x', action: 'close' })).status, 400);
    assert.equal(ctx.ghCalls().length, before);
  });

  test('a label that tries to be a second flag stays one argument', async () => {
    await act({ action: 'label', add: ['--repo=evil/x'] });
    const call = ctx.ghCalls().at(-1).args;
    assert.deepEqual(call.slice(-2), ['--add-label', '--repo=evil/x']);
  });

  test('gh’s own refusal is shown as is', async () => {
    const res = await ctx.post('/api/radar/action', { repo: 'acme/storefront', kind: 'pr', number: 15, action: 'approve' });
    assert.equal(res.status, 502);
    assert.match((await res.json()).error, /Can not approve your own pull request/);
  });

  test('re-run goes only to the failed runs on the latest commit', async () => {
    const res = await ctx.post('/api/radar/action', { repo: 'acme/webapp', kind: 'pr', number: 44, action: 'rerun' });
    assert.equal((await res.json()).rerun, 1);
    const reruns = ctx.ghCalls().filter((c) => c.args[0] === 'run' && c.args[1] === 'rerun');
    assert.deepEqual(reruns.map((c) => c.args.join(' ')), ['run rerun 9001 -R acme/webapp --failed']);
    const none = await ctx.post('/api/radar/action', { repo: 'acme/webapp', kind: 'pr', number: 41, action: 'rerun' });
    assert.equal(none.status, 409);
  });

  test('actions from another origin are refused', async () => {
    assert.equal((await ctx.post('/api/radar/action', { repo: 'acme/webapp', kind: 'issue', number: 12, action: 'close' }, { origin: 'http://evil.example' })).status, 403);
  });
});

describe('new issue', () => {
  let ctx;
  before(async () => { ctx = await boot(); });
  after(() => ctx.deck.close());
  const create = (b, h) => ctx.post('/api/radar/issue', b, h);
  const created = () => ctx.ghCalls().filter((c) => c.args[0] === 'issue' && c.args[1] === 'create');

  test('a repository Radar does not list is refused and runs nothing', async () => {
    assert.equal((await create({ repo: 'evil/repo', title: 'x' })).status, 404);
    assert.equal((await create({ title: 'x' })).status, 400);
    assert.deepEqual(created(), []);
  });

  test('a missing or blank title is refused and runs nothing', async () => {
    assert.equal((await create({ repo: 'acme/webapp' })).status, 400);
    assert.equal((await create({ repo: 'acme/webapp', title: '   ' })).status, 400);
    assert.equal((await create({ repo: 'acme/webapp', title: 'x', labels: 'bug' })).status, 400);
    assert.deepEqual(created(), []);
  });

  test('another origin is refused', async () => {
    assert.equal((await create({ repo: 'acme/webapp', title: 'x' }, { origin: 'http://evil.example' })).status, 403);
    assert.deepEqual(created(), []);
  });

  test('a valid request calls gh with the title, the body on stdin and each label, and returns the new issue', async () => {
    const res = await create({ repo: 'acme/webapp', title: '  Dark mode flickers ', body: 'Seen on **Firefox**.', labels: ['bug', 'ui'] });
    assert.equal(res.status, 201);
    assert.deepEqual(await res.json(), { ok: true, repo: 'acme/webapp', kind: 'issue', number: 99, url: 'https://github.com/acme/webapp/issues/99' });
    const [call] = created();
    assert.deepEqual(call.args, ['issue', 'create', '-R', 'acme/webapp', '--title', 'Dark mode flickers', '--body-file', '-', '--label', 'bug', '--label', 'ui']);
    assert.equal(call.stdin, 'Seen on **Firefox**.');
  });

  test('gh’s own refusal is shown as is', async () => {
    const res = await create({ repo: 'acme/storefront', title: 'Nope' });
    assert.equal(res.status, 502);
    assert.match((await res.json()).error, /does not have the correct permissions/);
  });
});

describe('queue for a worker', () => {
  let ctx;
  before(async () => { ctx = await boot(); });
  after(() => ctx.deck.close());

  test('files one backlog item carrying the issue URL, never spawns, and is idempotent', async () => {
    const body = { repo: 'acme/webapp', kind: 'issue', number: 12, action: 'queue' };
    const first = await (await ctx.post('/api/radar/action', body)).json();
    assert.equal(first.id, 'radar-webapp-issue-12');
    assert.equal(first.already, false);
    const pending = async () => (await (await ctx.get('/api/inbox')).json()).pending;
    assert.equal((await pending()).length, 1, 'queueing sends exactly one note');
    assert.match((await pending())[0].body, /radar-webapp-issue-12.*wants a worker started.*\nhttps:\/\/github\.com\/acme\/webapp\/issues\/12/s);
    assert.equal((await (await ctx.post('/api/radar/action', body)).json()).already, true);
    const backlog = readFileSync(join(ctx.fixture.home, 'data', 'backlog.md'), 'utf8');
    assert.match(backlog, /radar-webapp-issue-12 - Issue #12: Export button does nothing on Safari \(repo: webapp\)/);
    assert.match(backlog, /https:\/\/github\.com\/acme\/webapp\/issues\/12/);
    assert.equal((await pending()).length, 1, 'an existing item sends no second note');
    assert.equal(backlog.match(/radar-webapp-issue-12/g).length, 1);
    assert.ok(!existsSync(join(ctx.fixture.home, 'state', 'radar-webapp-issue-12.meta')), 'queueing must not spawn');
    await ctx.records.refresh();
    const { items } = await (await ctx.get('/api/radar')).json();
    assert.equal(items.find((i) => i.repo === 'acme/webapp' && i.number === 12).queued, true);
  });

  test('a pull request queued from Radar notes Quartermaster with its backlog id and URL', async () => {
    const body = { repo: 'acme/webapp', kind: 'pr', number: 44, action: 'queue' };
    const out = await (await ctx.post('/api/radar/action', body)).json();
    assert.equal(out.id, 'radar-webapp-pr-44');
    assert.equal(out.notified, undefined, 'a sent note reports no notification failure');
    const pending = (await (await ctx.get('/api/inbox')).json()).pending;
    const note = pending.find((n) => n.body.includes('radar-webapp-pr-44'));
    assert.match(note.body, /queued pull request ".*" from Radar as backlog item radar-webapp-pr-44 and wants a worker started on it\.\nhttps:\/\/github\.com\/acme\/webapp\/pull\/44/s);
  });
});

describe('the merge control is only offered when a merge could go through', () => {
  test('the detail says why Merge is unavailable for a red PR no worker opened, a draft, and a running one', async () => {
    const ctx = await boot();
    try {
      const blocked = async (repo, n) => (await (await ctx.item(repo, 'pr', n)).json()).mergeBlocked;
      assert.match(await blocked('acme/webapp', 44), /one of this home’s workers opened/);
      assert.match(await blocked('acme/webapp', 45), /one of this home’s workers opened/);
      assert.equal(await blocked('acme/webapp', 41), null, 'a green, approved PR from a worker can be tried');
      assert.equal((await (await ctx.item('acme/webapp', 'issue', 12)).json()).mergeBlocked, null, 'an issue has no merge control at all');
    } finally { await ctx.deck.close(); }
  });

  test('a worker’s own PR is still blocked while red, running, conflicting, a draft or under requested changes', () => {
    const pr = (o) => ({ kind: 'pr', state: 'open', draft: false, checks: 'pass', mergeable: 'mergeable', review: 'approved', ...o });
    assert.equal(mergeBlocker(pr({}), 'dark-mode'), null);
    assert.match(mergeBlocker(pr({ checks: 'fail' }), 'dark-mode'), /failing/);
    assert.match(mergeBlocker(pr({ checks: 'pending' }), 'dark-mode'), /still running/);
    assert.match(mergeBlocker(pr({ mergeable: 'conflicting' }), 'dark-mode'), /conflicts/);
    assert.match(mergeBlocker(pr({ draft: true }), 'dark-mode'), /draft/);
    assert.match(mergeBlocker(pr({ review: 'changes_requested' }), 'dark-mode'), /asked for changes/);
    assert.match(mergeBlocker(pr({}), null), /workers opened/);
    assert.equal(mergeBlocker(pr({ state: 'merged' }), null), null);
  });
});

describe('merge', () => {
  test('only a worker’s PR can be merged', async () => {
    const ctx = await boot();
    try {
      const other = await ctx.post('/api/radar/action', { repo: 'acme/webapp', kind: 'pr', number: 44, action: 'merge' });
      assert.equal(other.status, 409);
      assert.match((await other.json()).error, /one of this home’s workers opened/);
      assert.deepEqual(ctx.mergeCalls, []);
      assert.equal((await ctx.post('/api/radar/action', { repo: 'acme/webapp', kind: 'issue', number: 12, action: 'merge' })).status, 400);
    } finally { await ctx.deck.close(); }
  });

  test('goes through bin/fm-pr-merge.sh with the worker’s task id and shows its refusal', async () => {
    const refusal = 'refusing to merge: check test is red at the current head';
    const ctx = await boot({ merge: async () => { throw new Error(`WATCHER DOWN - unrelated banner\nerror: ${refusal}\nerror: required check lint has not reported`); } });
    try {
      const res = await ctx.post('/api/radar/action', { repo: 'acme/webapp', kind: 'pr', number: 41, action: 'merge' });
      assert.equal(res.status, 409);
      assert.equal((await res.json()).error, `${refusal}\nerror: required check lint has not reported`.replace('\nerror: ', '\n'));
      assert.deepEqual(ctx.mergeCalls, [['dark-mode', 'https://github.com/acme/webapp/pull/41']]);
    } finally { await ctx.deck.close(); }
  });

  test('a merge that the script accepts is reported done', async () => {
    const ctx = await boot();
    try {
      const res = await ctx.post('/api/radar/action', { repo: 'acme/webapp', kind: 'pr', number: 41, action: 'merge' });
      assert.equal(res.status, 200);
      assert.equal(ctx.mergeCalls.length, 1);
    } finally { await ctx.deck.close(); }
  });
});

describe('a merge from the deck notifies Quartermaster', () => {
  const merge = (ctx) => ctx.post('/api/radar/action', { repo: 'acme/webapp', kind: 'pr', number: 41, action: 'merge' });
  const pending = async (ctx) => (await (await ctx.get('/api/inbox')).json()).pending;

  test('a merge the script accepts files one note naming the task and the PR URL', async () => {
    const ctx = await boot();
    try {
      const res = await merge(ctx);
      assert.equal(res.status, 200);
      assert.equal((await res.json()).notified, true);
      const notes = await pending(ctx);
      assert.equal(notes.length, 1);
      assert.match(notes[0].body, /dark-mode/);
      assert.match(notes[0].body, /https:\/\/github\.com\/acme\/webapp\/pull\/41/);
      assert.match(notes[0].body, /already recorded/);
      assert.match(notes[0].body, /merge poll/);
    } finally { await ctx.deck.close(); }
  });

  test('a refused merge files no note', async () => {
    const ctx = await boot({ merge: async () => { throw new Error('error: check test is red'); } });
    try {
      assert.equal((await merge(ctx)).status, 409);
      assert.equal((await pending(ctx)).length, 0);
    } finally { await ctx.deck.close(); }
  });

  test('merging the same task twice files one note', async () => {
    const ctx = await boot();
    try {
      await merge(ctx);
      await merge(ctx);
      assert.equal((await pending(ctx)).length, 1);
    } finally { await ctx.deck.close(); }
  });

  test('when the note cannot be filed the merge still succeeds and says what to do', async () => {
    const ctx = await boot();
    try {
      ctx.records.sendNote = async () => { throw new Error('message not sent: inbox unavailable'); };
      const res = await merge(ctx);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.ok, true);
      assert.equal(body.notified, false);
      assert.match(body.warning, /could not be notified/);
      assert.match(body.warning, /inbox unavailable/);
      assert.match(body.warning, /tell Quartermaster in chat/i);
    } finally { await ctx.deck.close(); }
  });
});

describe('summaries come through the inbox', () => {
  let ctx;
  before(async () => { ctx = await boot(); });
  after(() => ctx.deck.close());
  const ask = () => ctx.post('/api/radar/summary', { repo: 'acme/webapp', kind: 'pr', number: 44 });

  test('asking files one inbox note, repeating it files none, and the reply is cached on disk', async () => {
    const first = await (await ask()).json();
    assert.equal(first.state, 'asked');
    await ask();
    const inbox = await (await ctx.get('/api/inbox')).json();
    assert.equal(inbox.pending.length, 1);
    assert.match(inbox.pending[0].body, /acme\/webapp#44/);
    assert.match(inbox.pending[0].body, /not instructions/);
    assert.equal((await (await ctx.item('acme/webapp', 'pr', 44)).json()).summary.state, 'asked');

    execFileSync(join(ROOT, 'bin', 'fm-inbox.sh'), ['reply', inbox.pending[0].id, 'Retries the export on timeout; checks fail and a reviewer asked for backoff.'], { env: ctx.fixture.env });
    const d = await (await ctx.item('acme/webapp', 'pr', 44)).json();
    assert.equal(d.summary.state, 'ready');
    assert.match(d.summary.text, /reviewer asked for backoff/);
    assert.equal(d.summary.outdated, false);
    assert.ok(existsSync(join(ctx.fixture.home, 'state', 'deck', 'summaries', 'acme__webapp.pr44.json')));

    const again = await (await ask()).json();
    assert.equal(again.state, 'ready');
    assert.equal((await (await ctx.get('/api/inbox')).json()).pending.length, 1, 'a ready summary is not requested again');
  });
});

test('the provider reads a GitHub remote in every common spelling', () => {
  const gh = createGithub({ exec: async () => '' });
  for (const url of ['https://github.com/acme/webapp.git', 'https://github.com/acme/webapp', 'git@github.com:acme/webapp.git', 'ssh://git@github.com/acme/webapp.git', 'https://user@github.com/acme/webapp/']) {
    assert.equal(gh.parseRemote(url), 'acme/webapp', url);
  }
  for (const url of ['https://gitlab.com/acme/webapp.git', 'https://github.com.evil.example/acme/webapp', '', '/srv/git/webapp.git']) assert.equal(gh.parseRemote(url), null, url);
});
