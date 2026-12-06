// Serves the built deck over a throwaway fixture home with a stand-in `gh`, for
// looking at the UI and taking screenshots without touching a real home or GitHub.
//   node test/serve-fixture.mjs [port]      (run `npm run build` first)
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/app.mjs';
import { createPush } from '../server/push.mjs';
import { createRadar } from '../server/radar.mjs';
import { createRecords } from '../server/records.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

const fixture = makeHome();
const records = createRecords({ root: ROOT, home: fixture.home, env: fixture.env });
const radar = createRadar({ root: ROOT, home: fixture.home, records, env: fixture.env, selfDir: fixture.selfDir });
const deck = await startServer({ records, radar, push: createPush({ home: fixture.home, records }), distDir: join(fileURLToPath(import.meta.url), '..', '..', 'dist'), host: '127.0.0.1', port: Number(process.argv[2] ?? 4391) });
console.log(`fixture deck on ${deck.url} (home ${fixture.home})`);
