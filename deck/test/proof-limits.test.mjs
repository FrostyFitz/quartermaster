import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { createGithub } from '../server/github.mjs';
import { createRecords } from '../server/records.mjs';
import { makeHome, ROOT } from './fixture-home.mjs';

describe('proof streaming', () => {
  let deck, origin, records;
  before(async () => {
    const fixture = makeHome({ populated: false });
    const data = join(realpathSync(fixture.home), 'data');
    const dir = join(data, 't', 'proof');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'empty.log'), '');
    writeFileSync(join(dir, 'big.mp4'), Buffer.alloc(32 * 1024 * 1024));
    writeFileSync(join(data, 'deliverables.jsonl'), JSON.stringify({ id: '0123456789ab', path: join(dir, 'big.mp4'), title: 'big', registered: 1 }));
    records = createRecords({ root: ROOT, home: fixture.home, env: fixture.env });
    const distDir = mkdtempSync(join(tmpdir(), 'deck-dist-'));
    deck = await startServer({ records, distDir, host: '127.0.0.1', port: 0 });
    origin = `http://127.0.0.1:${deck.port}`;
  });
  after(() => deck.close());

  test('an empty file is served empty and the deck stays up', async () => {
    for (let i = 0; i < 2; i += 1) {
      const res = await fetch(`${origin}/api/proof/t/empty.log`);
      assert.equal(res.status, 200);
      assert.equal(await res.text(), '');
    }
  });

  test('a request dropped mid-stream closes the file', { timeout: 5000 }, async () => {
    for (const [source, path] of [[records.proof, '/api/proof/t/big.mp4'], [records.deliverables, '/api/deliverables/0123456789ab/file']]) {
      const real = source.file;
      let closed;
      source.file = async (...args) => {
        const f = await real(...args);
        return { ...f, stream: () => { const s = f.stream(); closed = new Promise((done) => s.once('close', done)); return s; } };
      };
      const req = get(origin + path);
      const [res] = await once(req, 'response');
      res.destroy();
      await closed;
      source.file = real;
    }
  });

  test('a request dropped while the file is still opening closes it and the deck stays up', { timeout: 5000 }, async () => {
    for (const [source, path] of [[records.proof, '/api/proof/t/big.mp4'], [records.deliverables, '/api/deliverables/0123456789ab/file']]) {
      const real = source.file;
      const opening = Promise.withResolvers();
      const release = Promise.withResolvers();
      const closed = Promise.withResolvers();
      source.file = async (...args) => {
        const f = await real(...args);
        opening.resolve();
        await release.promise;
        return { ...f, stream: () => f.stream().once('close', closed.resolve) };
      };
      const arrived = once(deck.server, 'request');
      const req = get(origin + path).on('error', () => {});
      const [, res] = await arrived;
      await opening.promise;
      req.destroy();
      await once(res, 'close');
      release.resolve();
      await closed.promise;
      source.file = real;
    }
    assert.equal((await fetch(`${origin}/api/proof/t/empty.log`)).status, 200);
  });
});

test('a checks list cut off by the forge is marked incomplete', async () => {
  const detail = async (hasNextPage) => {
    const contexts = { pageInfo: { hasNextPage }, nodes: [] };
    const pr = { number: 1, state: 'OPEN', commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS', contexts } } }] } };
    const github = createGithub({ exec: async () => JSON.stringify({ data: { repository: { pullRequest: pr } } }) });
    return github.detail('acme/webapp', 'pr', 1);
  };
  assert.equal((await detail(true)).checksIncomplete, true);
  assert.equal((await detail(false)).checksIncomplete, false);
});
