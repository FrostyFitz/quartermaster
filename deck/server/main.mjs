// CLI entry: node server/main.mjs [--port N] [--host ADDR] [--no-token] [--public-host NAME]
// Environment: FM_HOME (which home to read), DECK_PORT, DECK_HOST, DECK_PUBLIC_HOST, DECK_TOKEN.
// The token is environment-only so it never shows up in a process listing.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './app.mjs';
import { createRadar } from './radar.mjs';
import { loadExtensions } from './extensions.mjs';
import { createBuilds } from './builds.mjs';
import { createQuota } from './quota.mjs';
import { createPush } from './push.mjs';
import { HttpError, createRecords, run } from './records.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = process.env.FM_ROOT_OVERRIDE || resolve(here, '..', '..');
const home = resolve(process.env.FM_HOME || root);

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

try {
  const records = createRecords({ root, home });
  const push = createPush({ home, records });
  const radar = createRadar({ root, home, records });
  const deck = await startServer({
    records,
    push,
    radar,
    builds: createBuilds({ home, radar, selfDir: root }),
    quota: createQuota(),
    extensions: await loadExtensions(home, { HttpError, run }),
    distDir: join(here, '..', 'dist'),
    host: arg('host') ?? process.env.DECK_HOST ?? '127.0.0.1',
    port: Number(arg('port') ?? process.env.DECK_PORT ?? 4390),
    token: process.env.DECK_TOKEN ?? '',
    noToken: process.argv.includes('--no-token'),
    publicHost: arg('public-host') ?? process.env.DECK_PUBLIC_HOST ?? '',
  });
  push.start();
  records.team?.start();
  console.log(`quartermaster deck listening on ${deck.url}`);
  const stop = () => deck.close().then(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
} catch (e) {
  console.error(`quartermaster deck: ${e.message}`);
  process.exit(1);
}
