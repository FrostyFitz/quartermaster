// A stand-in for the `gh` calls the build board makes, as an injectable `exec`, so tests and screenshots never touch GitHub.
const ago = (m) => new Date(Date.now() - m * 60_000).toISOString();
const run = (id, repo, o) => ({ id, name: o.name, status: o.status ?? 'completed', conclusion: o.conclusion ?? null, created_at: ago(o.age), updated_at: ago(o.age - 4), display_title: o.title, head_branch: o.branch ?? 'main', event: o.event ?? 'push', triggering_actor: { login: o.actor ?? 'fitz' }, html_url: `https://github.com/${repo}/actions/runs/${id}` });

export const RUNS = {
  'acme/webapp/release.yml': [run(501, 'acme/webapp', { name: 'Release', conclusion: 'success', age: 90, title: 'Release v2.4.0', event: 'release' })],
  'acme/webapp/deploy-staging.yml': [run(502, 'acme/webapp', { name: 'Deploy staging', status: 'in_progress', age: 3, title: 'Merge pull request #41', actor: 'fitz-bot' }), run(499, 'acme/webapp', { name: 'Deploy staging', conclusion: 'failure', age: 300, title: 'Retry the export' })],
  'acme/storefront/android-release-build.yml': [run(601, 'acme/storefront', { name: 'Android release build', conclusion: 'failure', age: 25, title: 'Bump version to 1.8', event: 'workflow_dispatch', actor: 'maria' })],
  'acme/storefront/ios-release.yml': [run(701, 'acme/storefront', { name: 'iOS release', conclusion: 'failure', age: 600, title: 'Fix signing', actor: 'li' })],
  'acme/quartermaster/build.yml': [],
};
const JOBS = {
  601: [{ id: 6011, name: 'build-android', conclusion: 'failure', steps: [{ name: 'Set up job', conclusion: 'success' }, { name: 'Build release APK', conclusion: 'cancelled' }] }],
  701: [{ id: 7011, name: 'archive', conclusion: 'failure', steps: [{ name: 'Checkout', conclusion: 'success' }, { name: 'Build archive', conclusion: 'failure' }] }],
};
const NOTES = { 6011: [{ annotation_level: 'failure', message: 'The self-hosted runner lost communication with the server. Verify the machine is running and has a healthy network connection.' }, { annotation_level: 'notice', message: 'ignored' }], 7011: [{ annotation_level: 'failure', message: 'Process completed with exit code 65.' }] };
const LOG = 'archive\tBuild archive\t2026-12-05T10:00:00.1Z ** ARCHIVE FAILED **\narchive\tBuild archive\t2026-12-05T10:00:01.2Z error: No signing certificate "iOS Distribution" found\narchive\tBuild archive\t2026-12-05T10:00:01.3Z all good here\n';

export const calls = [];
export async function exec(cmd, args) {
  calls.push(args.join(' '));
  if (cmd !== 'gh') throw new Error(`unexpected ${cmd}`);
  let m;
  if (args[0] === 'api' && (m = /^repos\/([^/]+\/[^/]+)\/actions\/workflows\/([^/]+)\/runs/.exec(args[1]))) {
    const runs = RUNS[`${m[1]}/${m[2]}`];
    if (!runs) throw new Error('HTTP 404: Not Found');
    return JSON.stringify({ workflow_runs: runs });
  }
  if (args[0] === 'api' && (m = /\/actions\/runs\/(\d+)\/jobs/.exec(args[1]))) return JSON.stringify({ jobs: JOBS[m[1]] ?? [] });
  if (args[0] === 'api' && (m = /\/check-runs\/(\d+)\/annotations/.exec(args[1]))) return JSON.stringify(NOTES[m[1]] ?? []);
  if (args[0] === 'run' && args[1] === 'view') return args[2] === '701' ? LOG : '';
  throw new Error(`unexpected gh ${args.join(' ')}`);
}
