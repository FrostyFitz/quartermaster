// The Team reviews page: teammates' open spec PRs in the spec repository (acme/specs, served by fake-gh.mjs), their read view,
// and submitting a GitHub review. The viewer is "fitz" (FAKE_GH_VIEWER); nothing here may ever merge, close or edit a PR.
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createGithub } from '../server/github.mjs';
import { createRecords, run } from '../server/records.mjs';
import { threadsOf } from '../server/specs.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const dist = mkdtempSync(join(tmpdir(), 'deck-dist-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>deck</title>');

async function boot({ specRepo = 'acme/specs\n' } = {}) {
  const fixture = makeHome();
  Object.assign(fixture.env, { DECK_SPEC_REVIEW_TTL_MS: '0', DECK_SPEC_SYNC_MS: '60', FAKE_GH_VIEWER: 'fitz' });
  if (specRepo) writeFileSync(join(fixture.home, 'config', 'spec-repo'), specRepo);
  const fmSpecCalls = [];
  const exec = async (cmd, args, opts) => {
    if (cmd.endsWith('fm-spec.sh') && ['publish', 'approve', 'settle'].includes(args[0])) {
      fmSpecCalls.push(args.join(' '));
      return '';
    }
    return run(cmd, args, opts);
  };
  const deck = await startServer({ records: createRecords({ root: ROOT, home: fixture.home, env: fixture.env, exec }), distDir: dist, host: '127.0.0.1', port: 0 });
  const origin = `http://127.0.0.1:${deck.port}`;
  const ghLog = () => (existsSync(fixture.ghLog) ? readFileSync(fixture.ghLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return {
    deck, fixture, fmSpecCalls, ghLog,
    clearLog: () => writeFileSync(fixture.ghLog, ''),
    get: (p) => fetch(origin + p, { headers: { connection: 'close' } }),
    send: (method, p, body) => fetch(origin + p, { method, headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) }),
  };
}

const MUTATING = /^(merge|close|edit|ready|reopen)$/;
const mutations = (calls) => calls.filter((c) => (c.args[0] === 'pr' && MUTATING.test(c.args[1])) || c.args.some((a) => /\/merge$/.test(a)));
const reviews = (calls) => calls.filter((c) => c.args[0] === 'pr' && c.args[1] === 'review');
const T13 = '/api/team/acme/specs/13';

describe('Team reviews', () => {
  let ctx;
  before(async () => { ctx = await boot(); });
  after(() => ctx.deck.close());
  beforeEach(() => { ctx.clearLog(); ctx.fmSpecCalls.length = 0; });

  test('lists teammates\' open spec PRs with project, repository, author and reviewers', async () => {
    const body = await (await ctx.get('/api/team')).json();
    assert.equal(body.enabled, true);
    assert.equal(body.viewer, 'fitz');
    assert.deepEqual(body.items.map((i) => i.number), [13], 'only the other account\'s open spec PR');
    const [it] = body.items;
    assert.equal(it.repo, 'acme/specs');
    assert.equal(it.title, 'Spec: Add an audit log');
    assert.equal(it.author, 'joe');
    assert.equal(it.project, 'webapp');
    assert.equal(it.url, 'https://github.com/acme/specs/pull/13');
    assert.deepEqual(it.reviewers.map((r) => [r.who, r.verdict]), [['li', 'approved']]);
  });

  test('filters out the viewer\'s own PRs, whatever the case, and refuses to open or review them', async () => {
    const list = await (await ctx.get('/api/team')).json();
    assert.ok(!list.items.some((i) => [12, 17].includes(i.number)));
    ctx.clearLog();
    for (const n of [12, 17]) {
      const r = await ctx.get(`/api/team/acme/specs/${n}`);
      assert.ok(r.status >= 400 && r.status < 500, `opening your own PR ${n} is refused`);
      assert.match((await r.json()).error, /your own/i);
      for (const event of ['approve', 'request-changes']) {
        const x = await ctx.send('POST', `/api/team/acme/specs/${n}/review`, { event, body: 'because' });
        assert.ok(x.status >= 400 && x.status < 500);
      }
    }
    assert.equal(reviews(ctx.ghLog()).length, 0, 'nothing reached GitHub');
  });

  test('lists every configured repository once, and none for a project that keeps specs local', async () => {
    const c = await boot();
    try {
      writeFileSync(join(c.fixture.home, 'data', 'projects.md'), '- webapp [specs=acme/other] - the web app (added 2026-11-01)\n- storefront [specs=acme/specs] - the shop (added 2026-11-01)\n- notes [local-only specs=none] - private notes (added 2026-11-01)\n');
      const body = await (await c.get('/api/team')).json();
      assert.deepEqual([...body.repos].sort(), ['acme/other', 'acme/specs']);
    } finally {
      await c.deck.close();
    }
  });

  test('with no spec repository it says so, with how to set one, and calls nothing', async () => {
    const c = await boot({ specRepo: '' });
    try {
      const r = await c.get('/api/team');
      assert.equal(r.status, 200);
      const body = await r.json();
      assert.equal(body.enabled, false);
      assert.deepEqual(body.items, []);
      assert.match(body.message, /spec repository/i);
      assert.match(body.message, /config\/spec-repo/);
      assert.equal(c.ghLog().length, 0);
    } finally {
      await c.deck.close();
    }
  });

  test('the read view has the files, titled drawings, and threads from the same builder the owner\'s page uses', async () => {
    const v = await (await ctx.get(T13)).json();
    assert.equal(v.title, 'Spec: Add an audit log');
    assert.equal(v.files.spec.content, '# Audit log\n\nRecord who did what.\nKeep it for 90 days.\n');
    assert.equal(v.files.testing.content, 'One test per event type.\n');
    assert.deepEqual(v.drawings.map((d) => [d.id, d.title]), [['architecture', 'The big picture'], ['program', 'Program design']]);
    assert.match(v.drawings[0].svg, /<svg/);
    // The same PR through the shared builder:
    const gh = createGithub({ exec: run, env: () => ctx.fixture.env });
    const d = await gh.detail('acme/specs', 'pr', 13);
    const expected = threadsOf('audit-log', d, { spec: v.files.spec, testing: v.files.testing }, ['architecture', 'program']);
    assert.deepEqual(v.review.threads, expected);
    assert.ok(v.review.threads.some((t) => t.kind === 'line' && t.file === 'spec.md' && t.line === 3 && t.quote === 'Record who did what.'));
    assert.ok(v.review.threads.some((t) => t.kind === 'diagram' && t.diagram === 'architecture'));
  });

  test('Approve submits one approving review and never merges, closes or edits', async () => {
    const r = await ctx.send('POST', `${T13}/review`, { event: 'approve' });
    assert.equal(r.status, 200);
    const calls = ctx.ghLog();
    assert.equal(reviews(calls).length, 1);
    assert.deepEqual(reviews(calls)[0].args, ['pr', 'review', '13', '-R', 'acme/specs', '--approve']);
    assert.equal(mutations(calls).length, 0);
    assert.deepEqual(ctx.fmSpecCalls, [], 'no fm-spec.sh approve, so the owner\'s hold is untouched');
  });

  test('Request changes needs a reason, sends it as the review body, and never merges', async () => {
    for (const body of [undefined, '', '   ']) {
      const r = await ctx.send('POST', `${T13}/review`, { event: 'request-changes', body });
      assert.equal(r.status, 400);
    }
    assert.equal(ctx.ghLog().length, 0, 'refused before any GitHub call');
    const ok = await ctx.send('POST', `${T13}/review`, { event: 'request-changes', body: 'Say how long logs are kept.' });
    assert.equal(ok.status, 200);
    const [c] = reviews(ctx.ghLog());
    assert.ok(c.args.includes('--request-changes'));
    assert.equal(c.stdin, 'Say how long logs are kept.');
    assert.equal(mutations(ctx.ghLog()).length, 0);
  });

  test('refuses a merged PR, a branch that is not a spec, an unconfigured repository and an unknown event', async () => {
    for (const path of ['/api/team/acme/specs/15/review', '/api/team/acme/specs/16/review', '/api/team/acme/webapp/44/review']) {
      const r = await ctx.send('POST', path, { event: 'approve' });
      assert.ok(r.status >= 400 && r.status < 500, path);
    }
    assert.equal((await ctx.send('POST', `${T13}/review`, { event: 'merge' })).status, 400);
    assert.equal((await ctx.get('/api/team/acme/webapp/44')).status >= 400, true);
    assert.equal(reviews(ctx.ghLog()).length, 0);
  });

  test('comments reach GitHub as the viewer without pushing any local edits', async () => {
    const post = (body, on) => ctx.send('POST', `${T13}/comments`, { body, on });
    assert.equal((await post('Which retention?', { kind: 'line', file: 'spec.md', line: 4 })).status, 201);
    assert.equal((await post('Ninety is fine.', { kind: 'reply', thread: '521' })).status, 201);
    assert.equal((await post('Draw the queue.', { kind: 'diagram', diagram: 'architecture' })).status, 201);
    assert.equal((await post('Overall good.', { kind: 'general' })).status, 201);
    const calls = ctx.ghLog();
    const line = calls.find((c) => c.args.includes('repos/acme/specs/pulls/13/comments'));
    assert.ok(line.args.includes('path=webapp/audit-log/spec.md') && line.args.includes('line=4') && line.args.includes('commit_id=abc13def'));
    assert.ok(calls.some((c) => c.args.includes('repos/acme/specs/pulls/13/comments/521/replies')));
    const marked = calls.find((c) => c.stdin?.startsWith('<!-- qm-diagram:architecture -->'));
    assert.match(marked.stdin, /Draw the queue\./);
    assert.ok(calls.some((c) => c.args[0] === 'pr' && c.args[1] === 'comment' && c.stdin === 'Overall good.'));
    assert.deepEqual(ctx.fmSpecCalls, []);
    assert.equal(mutations(calls).length, 0);
  });

  test('the owner\'s review lists each other reviewer\'s latest standing review', async () => {
    const c = await boot();
    try {
      // The owner's own spec, linked to PR 12 (as spec-review.test.mjs does).
      const { execFileSync } = await import('node:child_process');
      const dir = join(c.fixture.home, 'data', 'sso-login', 'spec');
      execFileSync(join(ROOT, 'bin', 'fm-spec.sh'), ['init', 'sso-login', '--title', 'Add single sign-on', '--project', 'webapp'], { env: c.fixture.env, stdio: 'pipe' });
      const j = JSON.parse(readFileSync(join(dir, 'spec.json'), 'utf8'));
      writeFileSync(join(dir, 'spec.json'), JSON.stringify({ ...j, review: { repo: 'acme/specs', branch: 'spec/sso-login', number: 12, url: 'https://github.com/acme/specs/pull/12' } }));
      appendFileSync(join(dir, 'spec.md'), '\n');
      const item = await (await c.get('/api/specs/sso-login')).json();
      assert.deepEqual(item.review.reviewers.map((r) => [r.who, r.verdict]), [['li', 'requested changes']], 'latest wins; the owner, a plain comment and a dismissed review are not shown');
    } finally {
      await c.deck.close();
    }
  });
});
