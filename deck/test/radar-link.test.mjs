import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const deck = join(dirname(fileURLToPath(import.meta.url)), '..');
const outfile = join(mkdtempSync(join(tmpdir(), 'qm-rl-')), 'r.mjs');
await build({ entryPoints: [join(deck, 'src/lib/radarLink.ts')], bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'silent' });
const { radarHref } = await import(pathToFileURL(outfile));
const repos = ['FrostyFitz/quartermaster'];

test('PR and issue URLs in a known repo become Radar addresses', () => {
  assert.equal(radarHref('https://github.com/FrostyFitz/quartermaster/pull/7', repos), '/radar?sel=FrostyFitz%2Fquartermaster%237');
  assert.equal(radarHref('https://github.com/frostyfitz/quartermaster/issues/42', repos), '/radar?sel=FrostyFitz%2Fquartermaster%2342');
});
test('unknown repo and non-PR/issue URLs stay on GitHub', () => {
  assert.equal(radarHref('https://github.com/other/repo/pull/7', repos), null);
  assert.equal(radarHref('https://github.com/FrostyFitz/quartermaster/actions/runs/1', repos), null);
  assert.equal(radarHref('https://example.com/FrostyFitz/quartermaster/pull/7', repos), null);
});

const ado = ['FrostyFitz/quartermaster', 'acme-org/Firmware DevOps/firmware', 'acme-org/Firmware DevOps/tools'];
const sel = (v) => `/radar?sel=${encodeURIComponent(v)}`;
test('Azure DevOps PR and work item URLs open the matching Radar item, in either host spelling', () => {
  const pr = 'https://dev.azure.com/acme-org/Firmware%20DevOps/_git/firmware/pullrequest/7';
  assert.equal(radarHref(pr, ado), sel('acme-org/Firmware DevOps/firmware#7').replace(/%20/g, '+'));
  assert.equal(radarHref('https://acme-org.visualstudio.com/Firmware%20DevOps/_git/tools/pullrequest/12?_a=files', ado), sel('acme-org/Firmware DevOps/tools#12').replace(/%20/g, '+'));
  assert.equal(radarHref('https://dev.azure.com/ACME-ORG/Firmware%20DevOps/_git/FIRMWARE/pullrequest/7', ado), sel('acme-org/Firmware DevOps/firmware#7').replace(/%20/g, '+'));
});
test('an ADO work item opens under the first repository of its project, and its number cannot collide with a PR’s', () => {
  const href = (u) => radarHref(u, ado);
  assert.equal(href('https://dev.azure.com/acme-org/Firmware%20DevOps/_workitems/edit/101'), sel('acme-org/Firmware DevOps/firmware#wi101').replace(/%20/g, '+'));
  assert.notEqual(href('https://dev.azure.com/acme-org/Firmware%20DevOps/_workitems/edit/7'), href('https://dev.azure.com/acme-org/Firmware%20DevOps/_git/firmware/pullrequest/7'));
});
test('ADO URLs of an unknown organisation, project or repository, and non-item pages, stay on Azure DevOps', () => {
  assert.equal(radarHref('https://dev.azure.com/other/Firmware%20DevOps/_git/firmware/pullrequest/7', ado), null);
  assert.equal(radarHref('https://dev.azure.com/acme-org/Other/_workitems/edit/101', ado), null);
  assert.equal(radarHref('https://dev.azure.com/acme-org/Firmware%20DevOps/_git/other/pullrequest/7', ado), null);
  assert.equal(radarHref('https://dev.azure.com/acme-org/Firmware%20DevOps/_build/results?buildId=9', ado), null);
  assert.equal(radarHref('https://dev.azure.com/acme-org/Firmware%20DevOps/_workitems/edit/101', repos), null);
});

const fout = join(mkdtempSync(join(tmpdir(), 'qm-rf-')), 'f.mjs');
await build({ entryPoints: [join(deck, 'src/views/radar/filters.ts')], bundle: true, platform: 'node', format: 'esm', outfile: fout, logLevel: 'silent' });
const { createdKey } = await import(pathToFileURL(fout));
test('a just-created item is selected under its repository’s forge: an Azure DevOps work item is #wi<n>, a GitHub issue #<n>', () => {
  const rs = [{ repo: 'acme/webapp', forge: 'github' }, { repo: 'acme-org/Firmware DevOps/firmware', forge: 'azure' }];
  assert.equal(createdKey({ repo: 'acme-org/Firmware DevOps/firmware', number: 101, kind: 'issue' }, rs), 'acme-org/Firmware DevOps/firmware#wi101');
  assert.equal(createdKey({ repo: 'acme/webapp', number: 12, kind: 'issue' }, rs), 'acme/webapp#12');
});
