import { execFileSync } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const D = process.argv[2];
const { startServer } = await import(D + '/server/app.mjs');
const { createRecords } = await import(D + '/server/records.mjs');
const { browser, DIST, sleep, until } = await import(D + '/test/browser.mjs');
const { makeHome, ROOT } = await import(D + '/test/fixture-home.mjs');
const fixture = makeHome();
const deck = await startServer({ records: createRecords({ root: ROOT, home: fixture.home, env: fixture.env }), distDir: DIST, host: '127.0.0.1', port: 0 });
const spec = (...a) => execFileSync(join(ROOT, 'bin', 'fm-spec.sh'), a, { env: fixture.env, stdio: 'pipe' }).toString();
spec('init', 'sso-login', '--title', 'Add SSO', '--project', 'webapp');
const sd = join(fixture.home, 'data', 'sso-login', 'spec');
writeFileSync(join(sd, 'spec.md'), '# Add SSO\n\nbase\n');
const b = await browser();
const url = `http://127.0.0.1:${deck.port}/spec/sso-login`;
const results = {};
async function setup(putMode) {
  await b.go(url);
  await until(() => b.eval(`!!document.querySelector('textarea[aria-label$="source"]')`), 'textarea');
  await b.eval(`(() => { window.__confirms = []; window.confirm = (m) => { __confirms.push(m); return false; };
    const f = window.fetch; window.__puts = 0;
    window.fetch = async (u, o) => { if (o && o.method === 'PUT') { __puts++; ${putMode} } return f(u, o); }; })()`);
}
const type = (t) => b.eval(`(() => { const i = document.querySelector('textarea[aria-label="Spec source"]') || document.querySelector('textarea[aria-label$="source"]'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(i, ${JSON.stringify(t)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const leave = () => b.eval(`(() => { const a = [...document.querySelectorAll('a[href^="/"]')].find((x) => !x.getAttribute('href').startsWith('/spec/sso')); a.click(); return a.getAttribute('href'); })()`);
const state = () => b.eval(`({ path: location.pathname, confirms: __confirms, puts: __puts })`);

// 1: leave while first save in flight
await setup(`await new Promise((r) => setTimeout(r, 4000));`);
await type('# Add SSO\n\nedit one\n');
await until(() => b.eval(`__puts >= 1`), 'PUT in flight');
await leave(); await sleep(300);
results.inflight = await state();
// 2: conflict
await setup('');
writeFileSync(join(sd, 'spec.md'), '# Add SSO\n\nworker change\n');
await sleep(300);
await type('# Add SSO\n\nmine\n');
await until(() => b.eval(`!!document.body.innerText.match(/changed|conflict/i) && __puts >= 1`), 'conflict shown');
await leave(); await sleep(300);
results.conflict = await state();
// 3: clean
await setup('');
await sleep(300);
const href = await leave(); await sleep(500);
results.clean = { ...(await b.eval(`({path: location.pathname, confirms: window.__confirms ?? 'page-replaced'})`)), href };
console.log(JSON.stringify(results, null, 1));
b.close(); await deck.close();
process.exit(0);
