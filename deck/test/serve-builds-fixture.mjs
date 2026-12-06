// Serves the built deck with the build board over canned runs, for screenshots.
//   node test/serve-builds-fixture.mjs [port]      (run `npm run build` first)
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/app.mjs';
import { createBuilds } from '../server/builds.mjs';
import { exec } from './builds-fixture.mjs';

const home = mkdtempSync(join(tmpdir(), 'deck-builds-'));
for (const [p, ...names] of [['webapp', 'release.yml', 'deploy-staging.yml', 'ci.yml'], ['storefront', 'android-release-build.yml', 'ios-release.yml']]) {
  mkdirSync(join(home, 'projects', p, '.github', 'workflows'), { recursive: true });
  for (const n of names) writeFileSync(join(home, 'projects', p, '.github', 'workflows', n), 'name: x\n');
}
const radar = { repos: async () => [{ repo: 'acme/webapp', project: 'webapp' }, { repo: 'acme/storefront', project: 'storefront' }] };
const builds = createBuilds({ home, radar, selfDir: home, exec });
const records = {
  fleet: async () => ({ waiting: { prs: [], decisions: [], questions: [] }, workers: [], queue: [] }),
  receipts: async () => ({ generated: new Date().toISOString(), pending: [], handled: [] }),
  reviews: { list: async () => ({ items: [], open: 0 }) },
};
const deck = await startServer({ records, builds, distDir: join(fileURLToPath(import.meta.url), '..', '..', 'dist'), host: '127.0.0.1', port: Number(process.argv[2] ?? 4392) });
console.log(`builds fixture deck on ${deck.url}`);
