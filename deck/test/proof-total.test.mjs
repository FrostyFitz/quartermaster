import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createProof } from '../server/proof.mjs';

test('a list cut at 50 files still says how many there are', async () => {
  const home = mkdtempSync(join(tmpdir(), 'deck-proof-'));
  const dir = join(home, 'data', 't', 'proof');
  mkdirSync(join(dir, 'sub'), { recursive: true });
  for (let i = 0; i < 61; i += 1) writeFileSync(join(dir, `shot-${i}.png`), 'x');
  const { files, total } = await createProof({ home, env: { FM_DATA_OVERRIDE: join(home, 'data') } }).list('t');
  assert.equal(files.length, 50);
  assert.equal(total, 61);
});
