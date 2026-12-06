import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { extensionDirs, loadExtensions } from '../server/extensions.mjs';

const home = mkdtempSync(join(tmpdir(), 'deck-ext-'));
const ext = join(home, 'hello');
mkdirSync(ext);
writeFileSync(join(ext, 'server.mjs'), `export default ({ home }) => async (req, res, url) => {
  if (url.pathname !== '/api/hello') return false;
  res.writeHead(200, { 'content-type': 'text/plain' });
  res.end('hi from ' + home);
  return true;
};`);

describe('local extensions', () => {
  test('no config means no extensions', async () => {
    assert.deepEqual(extensionDirs(home), []);
    assert.deepEqual(await loadExtensions(home, {}), []);
  });

  test('a listed directory answers its own routes and nothing else', async () => {
    mkdirSync(join(home, 'config'));
    writeFileSync(join(home, 'config', 'deck-extensions.json'), JSON.stringify({ extensions: ['hello', join(home, 'no-server')] }));
    assert.deepEqual(extensionDirs(home), [ext, join(home, 'no-server')]);
    const extensions = await loadExtensions(home, {});
    assert.equal(extensions.length, 1);
    const deck = await startServer({ records: {}, extensions, distDir: home, host: '127.0.0.1', port: 0 });
    try {
      const base = `http://127.0.0.1:${deck.port}`;
      assert.equal(await (await fetch(`${base}/api/hello`)).text(), `hi from ${home}`);
      assert.equal((await fetch(`${base}/api/other`)).status, 404);
    } finally {
      await deck.close();
    }
  });

  test('a malformed config is an error, not silently no extensions', () => {
    writeFileSync(join(home, 'config', 'deck-extensions.json'), '{ nope');
    assert.throws(() => extensionDirs(home), /not valid JSON/);
  });
});
