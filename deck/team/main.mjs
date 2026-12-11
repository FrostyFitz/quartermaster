// The team spec server's entry point and member CLI. Environment: TEAM_DATA_DIR (default ./team-data),
// PORT (8787), HOST (0.0.0.0, the container's address; put TLS in front, docs/team-specs.md).
//   node main.mjs [serve]
//   node main.mjs member add <name> [--admin]   prints the token once; only its hash is stored
//   node main.mjs member list
//   node main.mjs member revoke <name>
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { MEMBER, hashToken, startTeamServer } from './server.mjs';

const dataDir = resolve(process.env.TEAM_DATA_DIR || 'team-data');
const file = join(dataDir, 'members.json');
const read = () => readFile(file, 'utf8').then((t) => JSON.parse(t).members ?? [], (e) => (e.code === 'ENOENT' ? [] : Promise.reject(e)));
const write = async (members) => {
  await mkdir(dataDir, { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify({ members }, null, 2) + '\n', { mode: 0o600 });
  await rename(`${file}.tmp`, file);
};
const die = (msg) => {
  console.error(`team: ${msg}`);
  process.exit(1);
};

const [cmd = 'serve', sub, name, ...flags] = process.argv.slice(2);
if (cmd === 'member') {
  const members = await read();
  if (sub === 'list') {
    for (const m of members) console.log(`${m.name}${m.admin ? ' (admin)' : ''}${m.revoked ? ' (revoked)' : ''}`);
  } else if (sub === 'add') {
    if (!MEMBER.test(name ?? '')) die('a member name is 1 to 32 characters of a-z, 0-9, _ and -, starting with a letter or digit');
    const known = members.find((m) => m.name === name);
    if (known && !known.revoked) die(`${name} is already a member; revoke them first to issue a new token`);
    const token = `qmt_${randomBytes(32).toString('base64url')}`;
    await write([...members.filter((m) => m.name !== name), { name, admin: flags.includes('--admin'), hash: hashToken(token), added: new Date().toISOString() }]);
    console.log(token);
  } else if (sub === 'revoke') {
    if (!members.some((m) => m.name === name)) die(`no member named ${name}`);
    await write(members.map((m) => (m.name === name ? { ...m, revoked: true } : m)));
    console.log(`revoked ${name}`);
  } else {
    die('usage: member add <name> [--admin] | member list | member revoke <name>');
  }
} else if (cmd === 'serve') {
  const srv = await startTeamServer({ dataDir, host: process.env.HOST || '0.0.0.0', port: Number(process.env.PORT || 8787) });
  console.log(`team spec server listening on ${srv.url} (data ${dataDir})`);
  const stop = () => srv.close().then(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
} else {
  die(`unknown command: ${cmd}`);
}
