import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createBuilds, errorLines } from '../server/builds.mjs';
import { calls, exec } from './builds-fixture.mjs';

function setup(config) {
  const home = mkdtempSync(join(tmpdir(), 'deck-builds-'));
  mkdirSync(join(home, 'config'));
  const wf = (dir, ...names) => { mkdirSync(join(dir, '.github', 'workflows'), { recursive: true }); for (const n of names) writeFileSync(join(dir, '.github', 'workflows', n), 'name: x\n'); };
  wf(join(home, 'projects', 'webapp'), 'release.yml', 'deploy-staging.yml', 'ci.yml');
  wf(join(home, 'projects', 'storefront'), 'android-release-build.yml', 'ios-release.yml');
  wf(join(home, 'self'), 'build.yml');
  const radar = { repos: async () => [{ repo: 'acme/webapp', project: 'webapp' }, { repo: 'acme/storefront', project: 'storefront' }, { repo: 'acme/quartermaster', project: 'quartermaster' }] };
  if (config) writeFileSync(join(home, 'config', 'deck-builds.json'), JSON.stringify(config));
  let t = 1_000_000;
  return { builds: createBuilds({ home, radar, selfDir: join(home, 'self'), exec, now: () => t }), tick: (ms) => { t += ms; } };
}

describe('build board', () => {
  test('errorLines drops prefixes and keeps only error-looking lines', () => {
    assert.deepEqual(errorLines('a\tb\t2026-12-05T10:00:01.2Z error: boom\na\tb\t2026-12-05T10:00:01.3Z fine\n'), ['error: boom']);
  });

  test('without a config it watches release-looking workflows and lists the rest as not watched', async () => {
    const { builds } = setup();
    const b = await builds.get();
    assert.equal(b.source, 'default');
    assert.deepEqual(b.rows.map((r) => `${r.repo}/${r.workflow}`), [
      'acme/storefront/android-release-build.yml', 'acme/storefront/ios-release.yml', 'acme/webapp/deploy-staging.yml', 'acme/quartermaster/build.yml', 'acme/webapp/release.yml',
    ]);
    assert.deepEqual(b.unwatched, [{ repo: 'acme/webapp', workflow: 'ci.yml' }]);
  });

  test('a red row carries the failing job and step, the runner annotation and the log error lines', async () => {
    const { builds } = setup({ workflows: [{ repo: 'acme/storefront', workflow: 'android-release-build.yml' }, { repo: 'acme/storefront', workflow: 'ios-release.yml' }] });
    const { source, rows } = await builds.get();
    assert.equal(source, 'config');
    const [android, ios] = rows;
    assert.equal(android.state, 'failure');
    assert.deepEqual([android.failure.job, android.failure.step], ['build-android', 'Build release APK']);
    assert.match(android.failure.annotations[0], /^The self-hosted runner lost communication/);
    assert.equal(android.failure.annotations.length, 1, 'notices are not failures');
    assert.deepEqual([android.actor, android.event, android.branch], ['maria', 'workflow_dispatch', 'main']);
    assert.equal(android.url, 'https://github.com/acme/storefront/actions/runs/601');
    assert.deepEqual(ios.failure.lines, ['** ARCHIVE FAILED **', 'error: No signing certificate "iOS Distribution" found']);
  });

  test('green, running (with the previous result) and a workflow with no runs', async () => {
    const { builds } = setup({ workflows: [{ repo: 'acme/webapp', workflow: 'release.yml' }, { repo: 'acme/webapp', workflow: 'deploy-staging.yml' }, { repo: 'acme/quartermaster', workflow: 'build.yml' }, { repo: 'acme/webapp', workflow: 'gone.yml' }] });
    const by = Object.fromEntries((await builds.get()).rows.map((r) => [r.workflow, r]));
    assert.equal(by['release.yml'].state, 'success');
    assert.equal(by['release.yml'].failure, null);
    assert.equal(by['deploy-staging.yml'].state, 'running');
    assert.equal(by['deploy-staging.yml'].previous.result, 'failure');
    assert.equal(by['build.yml'].state, 'none');
    assert.equal(by['gone.yml'].state, 'error', 'one broken row does not fail the board');
  });

  test('reads are cached briefly and a finished failure is never re-fetched', async () => {
    const { builds, tick } = setup({ workflows: [{ repo: 'acme/storefront', workflow: 'ios-release.yml' }] });
    calls.length = 0;
    await builds.get();
    const first = calls.length;
    await builds.get();
    assert.equal(calls.length, first, 'served from cache');
    tick(61_000);
    await builds.get();
    assert.equal(calls.filter((c) => c.includes('/jobs')).length, 1, 'failure detail is kept per run');
  });

  test('a malformed config is a clear error, and /api/builds serves the board', async () => {
    const bad = setup({ workflows: [{ repo: 'nope', workflow: '../x' }] });
    await assert.rejects(bad.builds.get(), /config\/deck-builds\.json/);
    const { builds } = setup({ workflows: [{ repo: 'acme/webapp', workflow: 'release.yml' }] });
    const deck = await startServer({ records: {}, builds, distDir: tmpdir(), host: '127.0.0.1', port: 0 });
    try {
      const b = await (await fetch(`http://127.0.0.1:${deck.port}/api/builds`)).json();
      assert.equal(b.rows[0].state, 'success');
    } finally {
      await deck.close();
    }
  });
});
