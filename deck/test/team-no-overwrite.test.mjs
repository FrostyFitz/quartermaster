// A clash with a newer server copy is refused and shown as "changed elsewhere"; nothing in the deck can overwrite the server copy.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createRecords } from '../server/records.mjs';
import { startTeamServer } from '../team/server.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const dist = mkdtempSync(join(tmpdir(), 'deck-dist-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>deck</title>');
const scene = JSON.stringify({ type: 'excalidraw', version: 2, elements: [{ type: 'rectangle', id: 'a', x: 0, y: 0, width: 90, height: 50, label: { text: 'A' } }] });
const bundle = (text) => ({ title: 'Sso', project: 'webapp', issue: null, files: { spec: text, testing: 't\n', report: '' }, diagrams: [{ id: 'architecture', title: 'Architecture', content: scene }, { id: 'program', title: 'Program design', content: scene }], tests: { files: [] }, states: { spec: 'draft', tests: 'none' } });

let team, deck, records, origin, token, home, env;
before(async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'team-data-'));
  team = await startTeamServer({ dataDir, host: '127.0.0.1', port: 0 });
  token = execFileSync(process.execPath, [join(ROOT, 'deck', 'team', 'main.mjs'), 'member', 'add', 'alice'], { env: { ...process.env, TEAM_DATA_DIR: dataDir } }).toString().trim();
  ({ home, env } = makeHome());
  writeFileSync(join(home, 'config', 'team'), JSON.stringify({ url: team.url }));
  writeFileSync(join(home, 'config', 'team-token'), token + '\n');
  chmodSync(join(home, 'config', 'team-token'), 0o600);
  records = createRecords({ root: ROOT, home, env });
  deck = await startServer({ records, distDir: dist, host: '127.0.0.1', port: 0 });
  origin = `http://127.0.0.1:${deck.port}`;
});
after(async () => {
  await deck.close();
  await team.close();
});

test('a push that loses to a newer server copy is refused, offers no overwrite, and leaves the server copy as it was', async () => {
  const sh = (...a) => execFileSync(join(ROOT, 'bin', 'fm-spec.sh'), a, { env, stdio: 'pipe' });
  sh('init', 'sso', '--title', 'Sso', '--project', 'webapp');
  const dir = join(home, 'data', 'sso', 'spec');
  writeFileSync(join(dir, 'spec.md'), '# Sso\n\n## What changes\nIt changes.\n');
  writeFileSync(join(dir, 'testing.md'), 'One test.\n');
  writeFileSync(join(dir, 'architecture.excalidraw'), scene);
  writeFileSync(join(dir, 'program.excalidraw'), scene);
  sh('share', 'sso');
  await records.team.tick();
  const api = (method, path, body) => fetch(team.url + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const rev = (await (await api('GET', '/v1/specs')).json()).items[0].rev;
  assert.equal((await api('PUT', '/v1/specs/sso', { baseRev: rev, bundle: bundle('from another deck\n') })).status, 200);
  writeFileSync(join(dir, 'spec.md'), '# Sso\n\n## What changes\nLocal edit.\n');
  await records.team.tick();
  const status = await (await fetch(origin + '/api/team')).json();
  assert.equal(status.sync.sso.state, 'conflict');
  assert.match(status.sync.sso.detail, /nothing was overwritten/i);
  assert.doesNotMatch(status.sync.sso.detail, /overwrite (the|it) .*with this one/i);
  for (const path of ['/api/team/sync/sso/overwrite', '/api/team/sync/sso', '/api/team/overwrite']) {
    for (const method of ['POST', 'PUT']) {
      const res = await fetch(origin + path, { method, headers: { 'content-type': 'application/json', origin }, body: '{}' });
      assert.ok([404, 405].includes(res.status), `${method} ${path} answered ${res.status}`);
    }
  }
  await records.team.tick();
  assert.equal((await (await fetch(origin + '/api/team')).json()).sync.sso.state, 'conflict');
  const server = await (await api('GET', `/v1/specs/alice/sso`)).json();
  assert.equal(server.bundle.files.spec, 'from another deck\n');
});
