// Regression tests for issues #117, #120 and #121: a spec or its tests must never read as approved, or be approved, without the real approval path.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createRecords } from '../server/records.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const dist = mkdtempSync(join(tmpdir(), 'deck-dist-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>deck</title>');
const PR = 'https://github.com/acme/specs/pull/12';

describe('spec approval cannot be bypassed', () => {
  let ctx;
  const bin = (name, ...args) => execFileSync(join(ROOT, 'bin', name), args, { env: ctx.fixture.env, stdio: 'pipe' }).toString();
  const close = (task, text, label) => execFileSync(join(ROOT, 'bin', 'fm-captain-hold.sh'), ['answers', '--any-origin', '--source', 'test'], { env: ctx.fixture.env, input: `${task}\t${text}\t${label}\tdone\n` });
  const scene = (...elements) => JSON.stringify({ type: 'excalidraw', version: 2, elements });
  const box = (id, label) => ({ type: 'rectangle', id, x: 0, y: 0, width: 120, height: 60, label: { text: label } });
  const specOf = (id) => join(ctx.fixture.home, 'data', id, 'spec');
  const finished = (id, { review = false } = {}) => {
    bin('fm-spec.sh', 'init', id, '--title', id, '--project', 'webapp');
    const d = specOf(id);
    writeFileSync(join(d, 'spec.md'), '# Spec\n\n## What changes\nSomething.\n');
    writeFileSync(join(d, 'testing.md'), 'A test.\n');
    writeFileSync(join(d, 'architecture.excalidraw'), scene(box('a', 'A')));
    writeFileSync(join(d, 'program.excalidraw'), scene(box('p', 'P')));
    bin('fm-spec.sh', 'issue', id, 'https://github.com/acme/webapp/issues/7');
    if (review) {
      const j = JSON.parse(readFileSync(join(d, 'spec.json'), 'utf8'));
      writeFileSync(join(d, 'spec.json'), JSON.stringify({ ...j, review: { repo: 'acme/specs', branch: `spec/${id}`, number: 12, url: PR } }, null, 2));
    }
    bin('fm-spec.sh', 'request', id);
  };
  const spec = async (id) => (await ctx.get(`/api/specs/${id}`)).json();

  before(async () => {
    const fixture = makeHome();
    Object.assign(fixture.env, { DECK_SPEC_REVIEW_TTL_MS: '0' });
    writeFileSync(join(fixture.home, 'config', 'spec-repo'), 'acme/specs\n');
    const deck = await startServer({ records: createRecords({ root: ROOT, home: fixture.home, env: fixture.env }), distDir: dist, host: '127.0.0.1', port: 0 });
    const origin = `http://127.0.0.1:${deck.port}`;
    ctx = {
      deck, fixture, origin,
      get: (p) => fetch(origin + p, { headers: { connection: 'close' } }),
      send: (method, p, body, headers = { origin }) => fetch(origin + p, { method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }),
    };
  });
  after(() => ctx.deck.close());

  test('#117 the Waiting page offers no Approve spec for a spec-approval hold, and refuses it if sent', async () => {
    finished('gate-117');
    const fleet = await (await ctx.get('/api/fleet')).json();
    const d = fleet.waiting.decisions.find((x) => x.id === 'gate-117-spec-approval');
    assert.deepEqual(d.holdOptions.map((o) => o.label), [], 'Approve spec belongs on the Spec page');
    assert.equal(d.specId, 'gate-117', 'the card links to the Spec page');
    const refused = await ctx.send('POST', '/api/waiting/decision', { task: 'gate-117-spec-approval', option: 'Approve spec' });
    assert.equal(refused.status, 409);
    assert.match((await refused.json()).error, /Spec page/);
    assert.equal((await spec('gate-117')).state, 'awaiting', 'the hold stays open');
    // A reply is still the captain's own words.
    const reply = await ctx.send('POST', '/api/waiting/decision', { task: 'gate-117-spec-approval', text: 'Please reword the scope.' });
    assert.equal(reply.status, 200);
  });

  test('#120 a dropped tests decision is not shown as approved; Approve tests is', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'deck-120-repo-'));
    const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.email=t@example.com', '-c', 'user.name=t', ...a], { stdio: 'pipe' });
    git('init', '-q');
    writeFileSync(join(repo, 'a.test'), 'assert 1\n');
    git('add', '.'); git('commit', '-qm', 'tests');
    const inRepo = (...a) => execFileSync(join(ROOT, 'bin', 'fm-spec.sh'), a, { cwd: repo, env: ctx.fixture.env, stdio: 'pipe' }).toString();
    for (const [id, text, label, want] of [['drop-120', 'Drop this; no longer needed.', 'Dropped', 'draft'], ['yes-120', 'Tests approved.', 'Approve tests', 'approved']]) {
      finished(id);
      writeFileSync(join(specOf(id), 'test-report.md'), '- a.test proves a thing\n');
      inRepo('tests', id, 'a.test');
      inRepo('test-review', id, 'off');
      inRepo('request', id, '--tests');
      assert.equal((await spec(id)).tests.state, 'awaiting');
      close(`${id}-tests-approval`, text, label);
      // The deck serves a cached hold state once while it refreshes, so read until it has caught up.
      for (let i = 0; i < 40 && (await spec(id)).tests.state === 'awaiting'; i++) await new Promise((r) => setTimeout(r, 250));
      assert.equal(bin('fm-spec.sh', 'hold-state', `${id}-tests-approval`).trim(), want === 'draft' ? 'closed' : 'approved', id);
      assert.equal((await spec(id)).tests.state, want, id);
      assert.equal((await (await ctx.get('/api/specs')).json()).items.find((i) => i.id === id).tests?.state ?? want, want);
    }
  });

  test('#121 approving while GitHub cannot be read is refused and records nothing', async () => {
    finished('gh-121', { review: true });
    ctx.fixture.env.FAKE_GH_SPEC_DOWN = '1';
    try {
      const cur = await spec('gh-121');
      assert.equal(cur.review.state, 'unavailable');
      const res = await ctx.send('POST', '/api/specs/gh-121/approve', { rev: cur.rev });
      assert.equal(res.status, 502);
      assert.match((await res.json()).error, /could not read the review on GitHub/);
      assert.equal((await spec('gh-121')).state, 'awaiting', 'the hold stays open');
    } finally {
      delete ctx.fixture.env.FAKE_GH_SPEC_DOWN;
    }
  });
});
