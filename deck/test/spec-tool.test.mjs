import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createRecords } from '../server/records.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const dist = mkdtempSync(join(tmpdir(), 'deck-dist-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>deck</title>');

describe('spec pages with an external spec tool', () => {
  let ctx;
  let repo;
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'pipe' }).toString();
  const spec = (...args) => execFileSync(join(ROOT, 'bin', 'fm-spec.sh'), args, { env: ctx.fixture.env, cwd: repo, stdio: 'pipe' }).toString();
  const specDir = () => join(ctx.fixture.home, 'data', 'tooled', 'spec');

  before(async () => {
    const fixture = makeHome();
    repo = mkdtempSync(join(tmpdir(), 'deck-toolrepo-'));
    git('init', '-q');
    git('config', 'user.email', 't@example.com');
    git('config', 'user.name', 't');
    mkdirSync(join(repo, 'feat'));
    writeFileSync(join(repo, 'feat', 'spec.md'), '# Tool spec\n');
    git('add', '.');
    git('commit', '-qm', 'spec');
    mkdirSync(join(fixture.home, 'config', 'spec-tools'), { recursive: true });
    writeFileSync(join(fixture.home, 'config', 'spec-tools', 'mini.json'), JSON.stringify({
      name: 'mini', skills: [{ id: 'specify', run: 'mini-specify' }], locate: 'echo feat', spec_files: ['spec.md'], approval_covers: ['spec.md'],
    }));
    const deck = await startServer({ records: createRecords({ root: ROOT, home: fixture.home, env: fixture.env }), distDir: dist, host: '127.0.0.1', port: 0 });
    const origin = `http://127.0.0.1:${deck.port}`;
    ctx = {
      deck, fixture, origin,
      get: (p) => fetch(origin + p, { headers: { connection: 'close' } }),
      send: (method, p, body) => fetch(origin + p, { method, headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) }),
    };
    writeFileSync(join(fixture.home, 'data', 'projects.md'), '- webapp [no-mistakes spec-tool=mini] - app\n');
    spec('init', 'tooled', '--title', 'Tooled', '--project', 'webapp');
    spec('adopt', 'tooled', '--repo', repo);
  });
  after(() => ctx.deck.close());

  test('the Spec page serves the covered files read-only, and a change to one changes the approval revision', async () => {
    const one = await (await ctx.get('/api/specs/tooled')).json();
    assert.equal(one.tool.name, 'mini');
    assert.deepEqual(one.tool.files.map((f) => [f.path, f.text]), [['feat/spec.md', '# Tool spec\n']]);
    const res = await ctx.send('PUT', '/api/specs/tooled/files/feat/spec.md', { text: 'edited' });
    assert.ok(res.status >= 400, 'the deck must not edit a tool file');
    writeFileSync(join(specDir(), 'tool', 'feat', 'spec.md'), '# Tool spec\nmore\n');
    const two = await (await ctx.get('/api/specs/tooled')).json();
    assert.notEqual(two.rev, one.rev);
    const stale = await ctx.send('POST', '/api/specs/tooled/approve', { rev: one.rev });
    assert.equal(stale.status, 409);
  });

  test('a malformed declaration is reported naming the file, not the built-in pane', async () => {
    writeFileSync(join(ctx.fixture.home, 'config', 'spec-tools', 'mini.json'), '{nope');
    const one = await (await ctx.get('/api/specs/tooled')).json();
    assert.match(one.toolError, /spec-tools\/mini\.json/);
  });
});
