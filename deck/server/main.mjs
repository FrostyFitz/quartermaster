// CLI entry: node server/main.mjs [--port N] [--host ADDR] [--no-token]
// Environment: FM_HOME (which home to read), DECK_PORT, DECK_HOST, DECK_TOKEN.
// The token is environment-only so it never shows up in a process listing.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './app.mjs';
import { createRadar } from './radar.mjs';
import { createPosts } from './posts.mjs';
import { createBuilds } from './builds.mjs';
import { createQuota } from './quota.mjs';
import { createRecords } from './records.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = process.env.FM_ROOT_OVERRIDE || resolve(here, '..', '..');
const home = resolve(process.env.FM_HOME || root);

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

try {
  const records = createRecords({ root, home });
  const radar = createRadar({ root, home, records });
  const deck = await startServer({
    records,
    radar,
    builds: createBuilds({ home, radar, selfDir: root }),
    quota: createQuota(),
    posts: createPosts(),
    distDir: join(here, '..', 'dist'),
    host: arg('host') ?? process.env.DECK_HOST ?? '127.0.0.1',
    port: Number(arg('port') ?? process.env.DECK_PORT ?? 4390),
    token: process.env.DECK_TOKEN ?? '',
    noToken: process.argv.includes('--no-token'),
  });
  console.log(`quartermaster deck listening on ${deck.url}`);
  const stop = () => deck.close().then(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
} catch (e) {
  console.error(`quartermaster deck: ${e.message}`);
  process.exit(1);
}
