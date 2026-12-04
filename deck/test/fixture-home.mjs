// api-shape has no live endpoint here, so its parked question stays open in the snapshot.
// Builds a throwaway Quartermaster home for tests and screenshots. Every record is
// written through the real bin tools (or the documented meta/status line formats),
// so the deck is exercised against the same formats a live home produces.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function makeHome({ populated = true } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'deck-fixture-'));
  for (const d of ['data', 'state', 'config', 'projects']) mkdirSync(join(home, d));
  // A stub tmux lets the bin tools see each fixture worker's endpoint without a real session.
  const fakebin = join(home, '.fakebin');
  mkdirSync(fakebin);
  writeFileSync(join(fakebin, 'tmux'), `#!/usr/bin/env bash
case "\${1:-}" in
  list-windows) for m in "\${FM_HOME:?}"/state/*.meta; do case "$m" in */api-shape.meta) ;; *) sed -n 's/^window=[^:]*://p' "$m" ;; esac; done ;;
  display-message) case "$*" in *pane_current_command*) printf 'claude\\n' ;; *) printf '%%1\\n' ;; esac ;;
esac
exit 0
`);
  chmodSync(join(fakebin, 'tmux'), 0o755);
  // A stand-in `gh` serves Radar from fixture data and logs every other call.
  const ghLog = join(home, 'gh.log');
  writeFileSync(join(fakebin, 'gh'), `#!/usr/bin/env bash\nexec node ${JSON.stringify(join(dirname(fileURLToPath(import.meta.url)), 'fake-gh.mjs'))} "$@"\n`);
  chmodSync(join(fakebin, 'gh'), 0o755);
  const env = { ...process.env, FM_HOME: home, FAKE_GH_LOG: ghLog, FAKE_GH_NOW: String(Date.now()), PATH: `${fakebin}:${process.env.PATH}` };
  // Clones the registry knows: two remote-backed projects, one local-only, and this repo's own checkout.
  const clone = (dir, origin) => {
    mkdirSync(dir, { recursive: true });
    execFileSync('git', ['-C', dir, 'init', '-q']);
    if (origin) execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', origin]);
  };
  const selfDir = join(home, '.self');
  clone(selfDir, 'git@github.com:acme/quartermaster.git');
  const tasks = (...args) => execFileSync(join(ROOT, 'bin', 'fm-tasks-axi.sh'), args, { env, stdio: 'pipe' });
  if (!populated) return { home, env, selfDir, ghLog };
  clone(join(home, 'projects', 'webapp'), 'https://github.com/acme/webapp.git');
  clone(join(home, 'projects', 'storefront'), 'git@github.com:acme/storefront.git');
  clone(join(home, 'projects', 'notes'), '');
  writeFileSync(join(home, 'data', 'projects.md'), '- webapp - the web app (added 2026-11-01)\n- storefront - the shop (added 2026-11-01)\n- notes [local-only] - private notes (added 2026-11-01)\n');

  const now = Math.floor(Date.now() / 1000);
  const worker = (id, title, repo, status, { pr } = {}) => {
    tasks('add', id, title, '--kind', 'ship', '--repo', repo);
    tasks('start', id);
    const meta = [`window=deck:fm-${id}`, `worktree=${home}/projects/${id}`, `project=${repo}`, 'harness=claude', 'kind=ship', 'mode=no-mistakes', 'yolo=off'];
    if (pr) meta.push(`pr=${pr}`);
    writeFileSync(join(home, 'state', `${id}.meta`), meta.join('\n') + '\n');
    mkdirSync(join(home, 'projects', id));
    execFileSync('git', ['-C', join(home, 'projects', id), 'init', '-q']);
    if (status) writeFileSync(join(home, 'state', `${id}.status`), status.replace('<now>', String(now)) + '\n');
  };
  worker('dark-mode', 'Add dark mode to settings', 'webapp', 'done [at=<now>]: PR https://github.com/acme/webapp/pull/41 checks green', { pr: 'https://github.com/acme/webapp/pull/41' });
  worker('api-shape', 'Design the export API', 'webapp', 'needs-decision [at=<now>] [key=api-shape-1]: Should the export API be REST or GraphQL?');
  worker('flaky-ci', 'Stabilize the flaky checkout test', 'storefront', 'working [at=<now>]: reproduced the race, writing the fix');
  const state = join(home, 'state');
  const busy = join(ROOT, 'bin', 'fm-busy-event.sh');
  const gen = execFileSync(busy, ['arm', state, 'flaky-ci'], { env }).toString().trim();
  execFileSync(busy, ['apply', state, 'flaky-ci', 'busy', '--gen', gen, '--source', 'claude-hook', '--event', 'user-prompt-submit'], { env });

  tasks('add', 'pick-db', 'Choose the reporting database', '--kind', 'captain');
  tasks('hold', 'pick-db', '--reason', 'Postgres or ClickHouse for the reporting tables?', '--kind', 'captain');
  tasks('add', 'sso-login', 'Add single sign-on', '--kind', 'ship', '--repo', 'webapp');
  tasks('add', 'invoice-pdf', 'Render invoices as PDF', '--kind', 'ship', '--repo', 'storefront');
  tasks('add', 'invoice-email', 'Email invoices after checkout', '--kind', 'ship', '--repo', 'storefront');
  tasks('block', 'invoice-email', '--by', 'invoice-pdf');
  return { home, env, selfDir, ghLog };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(makeHome().home);
}
