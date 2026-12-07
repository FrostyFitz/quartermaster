// Radar and the build board on a home with both GitHub and Azure DevOps projects (the `az` side is test/fake-az.mjs).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createBuilds } from '../server/builds.mjs';
import { createRadar, mergeBlocker } from '../server/radar.mjs';
import { createRecords, refsOf, run } from '../server/records.mjs';
import { exec as ghBuildsExec } from './builds-fixture.mjs';
import { fakeAz, ORG, REPO, TOOLS } from './fake-az.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const dist = mkdtempSync(join(tmpdir(), 'deck-dist-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>deck</title>');
const PR7 = `https://dev.azure.com/${ORG}/Firmware%20DevOps/_git/firmware/pullrequest/7`;

/** A fixture home plus two Azure DevOps projects (two repos in one project, so one set of work items) and a worker whose PR is ado#7. */
async function boot({ azFail, merge = async () => '' } = {}) {
  const fixture = makeHome();
  const clone = (dir, origin) => {
    mkdirSync(dir, { recursive: true });
    execFileSync('git', ['-C', dir, 'init', '-q']);
    execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', origin]);
  };
  clone(join(fixture.home, 'projects', 'firmware'), 'git@ssh.dev.azure.com:v3/acme-org/Firmware DevOps/firmware');
  clone(join(fixture.home, 'projects', 'tools'), 'https://acme-org.visualstudio.com/Firmware%20DevOps/_git/tools');
  writeFileSync(join(fixture.home, 'data', 'projects.md'), `${(await import('node:fs')).readFileSync(join(fixture.home, 'data', 'projects.md'), 'utf8')}- firmware - the firmware (added 2026-11-01)\n- tools - firmware tooling (added 2026-11-01)\n`);
  const tasks = (...a) => execFileSync(join(ROOT, 'bin', 'fm-tasks-axi.sh'), a, { env: fixture.env, stdio: 'pipe' });
  tasks('add', 'boot-update', 'Add the boot-loader update path', '--kind', 'ship', '--repo', 'firmware');
  tasks('start', 'boot-update');
  writeFileSync(join(fixture.home, 'state', 'boot-update.meta'), ['window=deck:fm-boot-update', `worktree=${fixture.home}/projects/boot-update`, 'project=firmware', 'harness=claude', 'kind=ship', 'mode=no-mistakes', 'yolo=off', `pr=${PR7}`].join('\n') + '\n');
  mkdirSync(join(fixture.home, 'projects', 'boot-update'));
  execFileSync('git', ['-C', join(fixture.home, 'projects', 'boot-update'), 'init', '-q']);
  writeFileSync(join(fixture.home, 'state', 'boot-update.status'), `done [at=${Math.floor(Date.now() / 1000)}]: PR ${PR7} checks green\n`);

  const az = fakeAz({ fail: azFail });
  const mergeCalls = [];
  const exec = (cmd, args, opts) => (cmd === 'az' ? az.exec(cmd, args, opts) : cmd.endsWith('fm-pr-merge.sh') ? (mergeCalls.push(args), merge(args)) : run(cmd, args, opts));
  const records = createRecords({ root: ROOT, home: fixture.home, env: fixture.env });
  const radar = createRadar({ root: ROOT, home: fixture.home, records, exec, env: fixture.env, selfDir: fixture.selfDir });
  const deck = await startServer({ records, radar, distDir: dist, host: '127.0.0.1', port: 0 });
  const origin = `http://127.0.0.1:${deck.port}`;
  const post = (p, body) => fetch(origin + p, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) });
  return { deck, fixture, az, mergeCalls, post, get: (p) => fetch(origin + p), item: (repo, kind, n) => fetch(`${origin}/api/radar/item?repo=${encodeURIComponent(repo)}&kind=${kind}&number=${n}`) };
}

describe('a home with GitHub and Azure DevOps projects', () => {
  let ctx;
  before(async () => { ctx = await boot(); });
  after(() => ctx.deck.close());

  test('both forges’ repositories are listed, each with its forge, and neither has an error', async () => {
    const { repos } = await (await ctx.get('/api/radar')).json();
    assert.deepEqual(repos.map((r) => [r.repo, r.forge, r.forgeName]).sort(), [
      [TOOLS, 'azure', 'Azure DevOps'], [REPO, 'azure', 'Azure DevOps'], ['acme/quartermaster', 'github', 'GitHub'], ['acme/storefront', 'github', 'GitHub'], ['acme/webapp', 'github', 'GitHub'],
    ].sort());
    assert.ok(repos.every((r) => r.error === null));
  });

  test('open PRs and work items from both are listed, each tagged with its own repo', async () => {
    const { items } = await (await ctx.get('/api/radar')).json();
    const keys = items.filter((i) => i.state === 'open').map((i) => `${i.repo}|${i.kind}#${i.number}|${i.forge}`);
    for (const k of ['acme/webapp|pr#44|github', 'acme/webapp|issue#12|github', `${REPO}|pr#7|azure`, `${REPO}|pr#8|azure`, `${REPO}|issue#101|azure`, `${TOOLS}|pr#11|azure`]) assert.ok(keys.includes(k), k);
    assert.equal(items.filter((i) => i.forge === 'azure' && i.kind === 'issue' && i.repo === TOOLS).length, 0, 'a project’s work items are listed once, under its first repository');
  });

  test('the worker’s ADO PR is matched to its task and shown as ready for review', async () => {
    const { items } = await (await ctx.get('/api/radar')).json();
    const pr7 = items.find((i) => i.repo === REPO && i.number === 7 && i.kind === 'pr');
    assert.deepEqual([pr7.taskId, pr7.ready], ['boot-update', true]);
    assert.equal(items.find((i) => i.repo === REPO && i.number === 8 && i.kind === 'pr').taskId, null);
  });

  test('an ADO PR’s detail has reviewers, policy runs and no merge blocker when a worker opened it', async () => {
    const d = await (await ctx.item(REPO, 'pr', 7)).json();
    assert.deepEqual([d.forge, d.checks, d.review, d.mergeBlocked], ['azure', 'pass', 'approved', null]);
    assert.equal(d.reviewers[0].name, 'Li Wei');
    assert.equal(d.checkRuns[0].name, 'firmware-ci');
  });

  test('a work item’s detail and a missing item are served and refused like a GitHub issue’s', async () => {
    assert.equal((await (await ctx.item(REPO, 'issue', 101)).json()).title, 'Flash fails on cold boot');
    assert.equal((await ctx.item(REPO, 'issue', 999)).status, 404);
    assert.equal((await ctx.item('acme-org/Firmware DevOps/missing', 'issue', 101)).status, 404);
  });
});

describe('actions on Azure DevOps items', () => {
  let ctx;
  before(async () => { ctx = await boot(); });
  after(() => ctx.deck.close());
  const act = (body) => ctx.post('/api/radar/action', body);
  const calls = (...head) => ctx.az.calls.filter((c) => head.every((h, i) => c.args[i] === h));

  test('tag, comment, close, approve and re-run reach az and refresh the list afterwards', async () => {
    const before = ctx.az.calls.filter((c) => c.args[0] === 'repos' && c.args[2] === 'list').length;
    assert.equal((await act({ repo: REPO, kind: 'issue', number: 101, action: 'label', add: ['urgent'], remove: [] })).status, 200);
    assert.equal((await act({ repo: REPO, kind: 'issue', number: 101, action: 'comment', body: 'Looking' })).status, 200);
    assert.equal((await act({ repo: REPO, kind: 'pr', number: 7, action: 'approve' })).status, 200);
    assert.equal((await act({ repo: REPO, kind: 'pr', number: 8, action: 'rerun' })).status, 200);
    assert.equal((await act({ repo: REPO, kind: 'pr', number: 7, action: 'close' })).status, 200);
    assert.equal(calls('boards', 'work-item', 'update').length, 2);
    assert.equal(calls('repos', 'pr', 'set-vote').length, 1);
    assert.equal(calls('repos', 'pr', 'policy', 'queue').length, 2);
    assert.equal(ctx.az.calls.filter((c) => c.args[0] === 'repos' && c.args[2] === 'list').length - before, 5, 'the repo is re-read after each action');
  });

  test('an action the item does not support is a 400 with the reason', async () => {
    const res = await act({ repo: REPO, kind: 'issue', number: 101, action: 'approve' });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /only a pull request can be approved/);
  });

  test('queueing a work item files a backlog item that carries its URL and calls it a work item', async () => {
    const out = await (await act({ repo: REPO, kind: 'issue', number: 102, action: 'queue' })).json();
    assert.equal(out.id, 'radar-firmware-issue-102');
    assert.equal(out.already, false);
    const note = (await (await ctx.get('/api/inbox')).json()).pending.find((n) => n.body.includes(out.id));
    assert.match(note.body, /queued work item "Document the UART pinout" from Radar/);
    assert.match(note.body, /https:\/\/dev\.azure\.com\/acme-org\/Firmware%20DevOps\/_workitems\/edit\/102/);
  });
});

describe('create from Radar on an ADO repository', () => {
  test('creates a work item and returns its URL and the repository that lists it', async () => {
    const ctx = await boot();
    try {
      const res = await ctx.post('/api/radar/issue', { repo: TOOLS, title: 'Packaging drops the map file', labels: ['bug'] });
      assert.equal(res.status, 201);
      const out = await res.json();
      assert.deepEqual([out.number, out.url, out.repo], [150, `https://dev.azure.com/${ORG}/Firmware%20DevOps/_workitems/edit/150`, REPO]);
      assert.equal(ctx.az.calls.find((c) => c.args[1] === 'work-item' && c.args[2] === 'create').args.includes('User Story'), true);
    } finally { await ctx.deck.close(); }
  });
});

describe('merging an ADO PR', () => {
  test('a PR one of this home’s workers opened goes through bin/fm-pr-merge.sh with its task and canonical URL', async () => {
    const ctx = await boot();
    try {
      const res = await ctx.post('/api/radar/action', { repo: REPO, kind: 'pr', number: 7, action: 'merge' });
      assert.equal(res.status, 200);
      assert.deepEqual(ctx.mergeCalls, [['boot-update', PR7]]);
    } finally { await ctx.deck.close(); }
  });

  test('the script’s refusal is shown as it is for GitHub', async () => {
    const ctx = await boot({ merge: async () => { throw new Error('error: required policy firmware-ci has not passed'); } });
    try {
      const res = await ctx.post('/api/radar/action', { repo: REPO, kind: 'pr', number: 7, action: 'merge' });
      assert.equal(res.status, 409);
      assert.equal((await res.json()).error, 'required policy firmware-ci has not passed');
    } finally { await ctx.deck.close(); }
  });

  test('a PR this home’s workers did not open is refused with the GitHub wording and the forge’s own name, and nothing runs', async () => {
    const ctx = await boot();
    try {
      const ado = await ctx.post('/api/radar/action', { repo: REPO, kind: 'pr', number: 8, action: 'merge' });
      const gh = await ctx.post('/api/radar/action', { repo: 'acme/webapp', kind: 'pr', number: 44, action: 'merge' });
      assert.deepEqual([ado.status, gh.status], [409, 409]);
      const [a, g] = [(await ado.json()).error, (await gh.json()).error];
      assert.equal(a, g.replace('GitHub', 'Azure DevOps'));
      assert.match(a, /Merge this one on Azure DevOps/);
      assert.deepEqual(ctx.mergeCalls, []);
    } finally { await ctx.deck.close(); }
  });

  test('mergeBlocker names the forge and defaults to GitHub', () => {
    const pr = { kind: 'pr', state: 'open', draft: false, checks: 'pass', mergeable: 'mergeable', review: 'approved' };
    assert.match(mergeBlocker(pr, null), /Merge this one on GitHub/);
    assert.match(mergeBlocker(pr, null, 'Azure DevOps'), /Merge this one on Azure DevOps/);
    assert.equal(mergeBlocker(pr, 'boot-update', 'Azure DevOps'), null);
  });
});

describe('az missing or signed out', () => {
  test('ADO repositories say how to fix it, GitHub is unaffected, and no route crashes', async () => {
    const ctx = await boot({ azFail: { code: 'ENOENT', message: 'spawn az ENOENT' } });
    try {
      const res = await ctx.get('/api/radar');
      assert.equal(res.status, 200);
      const { repos, items } = await res.json();
      for (const r of repos.filter((x) => x.forge === 'azure')) assert.match(r.error, /Azure CLI \(az\) is not installed.*az extension add --name azure-devops/);
      for (const r of repos.filter((x) => x.forge === 'github')) assert.equal(r.error, null);
      assert.ok(items.some((i) => i.repo === 'acme/webapp') && !items.some((i) => i.forge === 'azure'));
      const detail = await ctx.item(REPO, 'pr', 7);
      assert.equal(detail.status, 502);
      assert.match((await detail.json()).error, /az extension add/);
      assert.equal((await ctx.post('/api/radar/action', { repo: REPO, kind: 'pr', number: 7, action: 'approve' })).status, 502);
      assert.equal((await ctx.post('/api/radar/issue', { repo: REPO, title: 'x' })).status, 502);
      assert.equal((await ctx.item('acme/webapp', 'issue', 12)).status, 200);
    } finally { await ctx.deck.close(); }
  });

  test('signed out names `az login`', async () => {
    const ctx = await boot({ azFail: { message: 'ERROR: Please run "az login" to setup account.' } });
    try {
      assert.match((await (await ctx.get('/api/radar')).json()).repos.find((r) => r.repo === REPO).error, /az login/);
    } finally { await ctx.deck.close(); }
  });
});

describe('ADO URLs in records', () => {
  test('a backlog record’s ADO PR and work item URLs are found in either host spelling, canonical and lower-case', () => {
    const r = { title: 'Fix https://acme-org.visualstudio.com/Firmware%20DevOps/_git/firmware/pullrequest/7?_a=files', links: ['https://dev.azure.com/acme-org/Firmware%20DevOps/_workitems/edit/101'], body_lines: ['see https://github.com/acme/webapp/pull/41'] };
    assert.deepEqual(refsOf(r).sort(), [PR7.toLowerCase(), 'https://dev.azure.com/acme-org/firmware%20devops/_workitems/edit/101', 'https://github.com/acme/webapp/pull/41'].sort());
  });
});

test('a legacy DefaultCollection URL in a record is the same canonical reference', () => {
  const r = { title: 'see https://acme-org.visualstudio.com/DefaultCollection/Firmware%20DevOps/_workitems/edit/101 and https://acme-org.visualstudio.com/DefaultCollection/Firmware%20DevOps/_git/firmware/pullrequest/7' };
  assert.deepEqual(refsOf(r).sort(), [PR7.toLowerCase(), 'https://dev.azure.com/acme-org/firmware%20devops/_workitems/edit/101'].sort());
});

describe('build board with an Azure DevOps pipeline', () => {
  function setup(config) {
    const home = mkdtempSync(join(tmpdir(), 'deck-builds-ado-'));
    mkdirSync(join(home, 'config'));
    mkdirSync(join(home, 'projects', 'firmware'), { recursive: true });
    writeFileSync(join(home, 'projects', 'firmware', 'azure-pipelines-release.yml'), 'trigger: none\n');
    writeFileSync(join(home, 'projects', 'firmware', 'azure-pipelines.yml'), 'trigger: none\n');
    const az = fakeAz();
    const exec = (cmd, args, o) => (cmd === 'az' ? az.exec(cmd, args, o) : ghBuildsExec(cmd, args));
    const radar = { repos: async () => [{ repo: REPO, project: 'firmware' }] };
    if (config) writeFileSync(join(home, 'config', 'deck-builds.json'), JSON.stringify(config));
    return { builds: createBuilds({ home, radar, selfDir: join(home, 'self'), exec }), az };
  }

  test('without a config it watches the release-looking pipeline file in the ADO clone and lists the other as not watched', async () => {
    const b = await setup().builds.get();
    assert.deepEqual(b.rows.map((r) => `${r.repo}/${r.workflow}`), [`${REPO}/azure-pipelines-release.yml`]);
    assert.deepEqual(b.unwatched, [{ repo: REPO, workflow: 'azure-pipelines.yml' }]);
  });

  test('a configured pipeline row is green or red, and red names the failing stage and task', async () => {
    const { rows } = await setup({ workflows: [{ repo: REPO, pipeline: 'firmware-release' }, { repo: REPO, pipeline: 13 }, { repo: REPO, workflow: 'azure-pipelines-release.yml' }] }).builds.get();
    const red = rows.filter((r) => r.state === 'failure');
    assert.equal(red.length, 2);
    assert.deepEqual([red[0].failure.job, red[0].failure.step, red[0].failure.annotations[0]], ['Release', 'Sign the image', 'No signing key in the vault']);
    assert.match(red[0].url, /_build\/results\?buildId=901$/);
    assert.deepEqual(rows.filter((r) => r.state === 'success').map((r) => r.name), ['firmware-ci']);
  });

  test('a bad ADO entry is a config error, and a signed-out az is an error row', async () => {
    await assert.rejects(setup({ workflows: [{ repo: REPO }] }).builds.get(), /org\/project\/repo/);
    const home = mkdtempSync(join(tmpdir(), 'deck-builds-ado-'));
    mkdirSync(join(home, 'config'));
    writeFileSync(join(home, 'config', 'deck-builds.json'), JSON.stringify({ workflows: [{ repo: REPO, pipeline: '12' }, { repo: 'acme/webapp', workflow: 'release.yml' }] }));
    const az = fakeAz({ fail: { message: 'Please run "az login"' } });
    const builds = createBuilds({ home, radar: { repos: async () => [] }, selfDir: home, exec: (cmd, args, o) => (cmd === 'az' ? az.exec(cmd, args, o) : ghBuildsExec(cmd, args)) });
    const { rows } = await builds.get();
    assert.match(rows.find((r) => r.repo === REPO).error, /az login/);
    assert.equal(rows.find((r) => r.repo === 'acme/webapp').state, 'success', 'GitHub rows are unaffected');
  });
});
