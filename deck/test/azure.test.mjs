import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { checksOf, createAzure, htmlText, reviewOf } from '../server/azure.mjs';
import { adoItem, adoRemote, adoRepoParts, canonicalAdoUrl } from '../server/forge-urls.mjs';
import { fakeAz, ORG, PROJECT, REPO, TOOLS } from './fake-az.mjs';

const make = (o = {}) => {
  const fake = fakeAz(o);
  const home = mkdtempSync(join(tmpdir(), 'deck-ado-'));
  mkdirSync(join(home, 'config'));
  return { ...fake, home, az: createAzure({ exec: fake.exec, home }) };
};
const status = async (p) => p.then(() => null, (e) => ({ status: e.status, message: e.message }));
const only = (calls, ...head) => calls.filter((c) => head.every((h, i) => c.args[i] === h));

describe('remotes and item URLs', () => {
  test('https, ssh and legacy visualstudio.com remotes are all one repository', () => {
    const want = { org: 'acme-org', project: 'Firmware DevOps', repo: 'firmware' };
    assert.deepEqual(adoRemote('https://dev.azure.com/acme-org/Firmware%20DevOps/_git/firmware'), want);
    assert.deepEqual(adoRemote('https://acme-org@dev.azure.com/acme-org/Firmware%20DevOps/_git/firmware'), want);
    assert.deepEqual(adoRemote('git@ssh.dev.azure.com:v3/acme-org/Firmware DevOps/firmware'), want);
    assert.deepEqual(adoRemote('https://acme-org.visualstudio.com/Firmware%20DevOps/_git/firmware'), want);
    assert.deepEqual(adoRemote('https://acme-org.visualstudio.com/DefaultCollection/Firmware%20DevOps/_git/firmware.git'), want);
  });

  test('a GitHub remote, a lookalike host and an unsafe name are not Azure DevOps', () => {
    for (const u of ['git@github.com:acme/webapp.git', 'https://dev.azure.com.evil.example/o/p/_git/r', 'https://dev.azure.com/o/p/_git/--upload-pack=x', 'https://dev.azure.com/o/p/_git/', '', null]) assert.equal(adoRemote(u), null, String(u));
    assert.equal(adoRepoParts('acme/webapp'), null);
    assert.equal(adoRepoParts('a/b/-c'), null);
  });

  test('pull request and work item URLs parse in either host spelling and canonicalise to one', () => {
    const pr = 'https://dev.azure.com/acme-org/Firmware%20DevOps/_git/firmware/pullrequest/7';
    assert.deepEqual(adoItem(pr), { kind: 'pr', org: 'acme-org', project: 'Firmware DevOps', repo: 'firmware', number: 7 });
    assert.equal(canonicalAdoUrl('https://acme-org.visualstudio.com/Firmware%20DevOps/_git/firmware/pullrequest/7?_a=files'), pr);
    assert.deepEqual(adoItem('https://dev.azure.com/acme-org/Firmware%20DevOps/_workitems/edit/101'), { kind: 'issue', org: 'acme-org', project: 'Firmware DevOps', number: 101 });
    assert.equal(canonicalAdoUrl('https://acme-org.visualstudio.com/Firmware%20DevOps/_workitems/edit/101'), 'https://dev.azure.com/acme-org/Firmware%20DevOps/_workitems/edit/101');
    assert.equal(adoItem('https://github.com/acme/webapp/pull/7'), null);
    assert.equal(canonicalAdoUrl('https://github.com/acme/webapp/pull/7'), 'https://github.com/acme/webapp/pull/7');
  });
});

describe('small helpers', () => {
  test('htmlText turns work item HTML into plain text', () => {
    assert.equal(htmlText('<div>Steps &amp; <b>notes</b></div><ul><li>one</li><li>two</li></ul>'), 'Steps & notes\n- one\n- two');
    assert.equal(htmlText(null), '');
  });
  test('reviewOf: any negative vote asks for changes, a positive vote approves, groups and declined reviewers do not count', () => {
    assert.equal(reviewOf([{ vote: 10 }, { vote: -5 }]), 'changes_requested');
    assert.equal(reviewOf([{ vote: 5 }]), 'approved');
    assert.equal(reviewOf([{ vote: 0 }, { vote: -10, isContainer: true }, { vote: -10, hasDeclined: true }]), null);
  });
  test('checksOf counts only build and status policies', () => {
    const b = (status) => ({ status, configuration: { isEnabled: true, isBlocking: true, type: { id: '0609b952-1397-4640-95ec-e00a01b2c241' } } });
    const other = { status: 'rejected', configuration: { isEnabled: true, type: { id: 'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd' } } };
    assert.equal(checksOf([]), 'none');
    assert.equal(checksOf([other]), 'none');
    assert.equal(checksOf([b('approved'), b('notApplicable')]), 'pass');
    assert.equal(checksOf([b('approved'), b('running')]), 'pending');
    assert.equal(checksOf([b('running'), b('rejected')]), 'fail');
  });
});

describe('list', () => {
  test('work items and pull requests of the repository, each tagged with its repo, with the same fields GitHub items have', async () => {
    const { az, calls } = make();
    const out = await az.list(REPO);
    assert.equal(out.canWrite, true);
    assert.deepEqual(out.items.map((i) => `${i.kind}#${i.number}:${i.state}`), ['issue#101:open', 'issue#102:open', 'issue#103:closed', 'pr#7:open', 'pr#8:open', 'pr#9:open', 'pr#5:merged', 'pr#4:closed']);
    assert.ok(out.items.every((i) => i.repo === REPO));
    const wi = out.items[0];
    assert.deepEqual([wi.title, wi.author, wi.comments, wi.milestone, wi.url], ['Flash fails on cold boot', 'Sam Ortiz', 2, 'Sprint 12', `https://dev.azure.com/${ORG}/Firmware%20DevOps/_workitems/edit/101`]);
    assert.deepEqual(wi.labels.map((l) => l.name), ['bug', 'firmware']);
    const [p7, p8, p9] = out.items.slice(3);
    assert.deepEqual([p7.checks, p7.review, p7.mergeable, p7.draft, p7.branch, p7.base, p7.author], ['pass', 'approved', 'mergeable', false, 'fm/boot-update', 'main', 'Fitz Bot']);
    assert.deepEqual([p8.checks, p8.review, p8.mergeable], ['fail', 'changes_requested', 'conflicting']);
    assert.deepEqual([p9.checks, p9.draft], ['pending', true]);
    assert.equal(p7.url, `https://dev.azure.com/${ORG}/Firmware%20DevOps/_git/firmware/pullrequest/7`);
    assert.deepEqual(out.labels.map((l) => l.name), ['bug', 'docs', 'firmware']);
    assert.ok(calls.every((c) => c.args.includes('--org') && c.args.includes('-o') && c.args.includes('--only-show-errors')), 'every call names the org and asks for JSON');
    assert.ok(!calls.some((c) => c.args.some((a) => /token|pat\b|password/i.test(a))), 'no credential is ever passed');
  });

  test('a repository that does not own its project’s work items lists pull requests only and never queries work items', async () => {
    const { az, calls } = make();
    const out = await az.list(TOOLS, { issues: false });
    assert.deepEqual(out.items.map((i) => `${i.kind}#${i.number}`), ['pr#11']);
    assert.deepEqual(only(calls, 'boards', 'query'), []);
  });

  test('`az boards query` prints nothing for zero rows, which is an empty list', async () => {
    const noRows = createAzure({ exec: async (c, a, o) => (a[1] === 'query' ? '' : fakeAz().exec(c, a, o)) });
    assert.deepEqual((await noRows.list(REPO)).items.filter((i) => i.kind === 'issue'), []);
  });

  test('the WIQL names the project literally and escapes it, and the window comes from config/deck-ado.json', async () => {
    const { az, calls, home } = make();
    writeFileSync(join(home, 'config', 'deck-ado.json'), JSON.stringify({ [`${ORG}/${PROJECT}`]: { workItemDays: 30 } }));
    await az.list(REPO);
    const q = only(calls, 'boards', 'query')[0];
    const wiql = q.args[q.args.indexOf('--wiql') + 1];
    assert.match(wiql, /\[System\.TeamProject\] = 'Firmware DevOps'/);
    assert.match(wiql, /@Today - 30/);
    assert.doesNotMatch(wiql, /@project/);
  });
});

describe('detail', () => {
  test('a pull request has its description, comments, file threads, reviewers with votes, policy status and mergeability', async () => {
    const { az } = make();
    const d = await az.detail(REPO, 'pr', 8);
    assert.deepEqual([d.title, d.checks, d.review, d.mergeable, d.head], ['Retry the flash on timeout', 'fail', 'changes_requested', 'conflicting', 'c0ffee8']);
    assert.equal(d.body, 'Description of Retry the flash on timeout.');
    assert.deepEqual(d.reviewers, [{ name: 'Li Wei', vote: -5, verdict: 'waiting for the author', required: false, group: false }]);
    assert.deepEqual(d.checkRuns.map((r) => [r.name, r.result]), [['firmware-ci', 'fail'], ['static-analysis', 'fail'], ['Minimum number of reviewers', 'fail']]);
    assert.deepEqual(d.timeline.map((t) => t.body), ['Please add a test for the retry.'], 'system lines are not comments');
    assert.deepEqual(d.threads.map((t) => [t.path, t.line, t.resolved, t.comments[0].body]), [['src/flash.c', 58, false, 'Retrying at once hammers the bus.'], ['src/old.c', 3, true, 'Done.']]);
  });

  test('an approved pull request shows the reviewer group apart from people', async () => {
    const { az } = make();
    const d = await az.detail(REPO, 'pr', 7);
    assert.deepEqual(d.reviewers.map((r) => [r.name, r.verdict, r.required, r.group]), [['Li Wei', 'approved', true, false], ['Platform team', 'no vote', false, true]]);
    assert.equal(d.review, 'approved');
  });

  test('a work item has plain-text description, assignee and discussion', async () => {
    const { az } = make();
    const d = await az.detail(REPO, 'issue', 101);
    assert.equal(d.body, 'Steps for Flash fails on cold boot\n- one\n- two');
    assert.deepEqual(d.assignees, ['Li Wei']);
    assert.deepEqual(d.timeline.map((t) => [t.who, t.body]), [['Li Wei', 'Seen on rev B too.'], ['Sam Ortiz', 'Looking.']]);
  });

  test('a pull request or work item from another repository or project is a 404, not a leak', async () => {
    const { az } = make();
    assert.equal((await status(az.detail(TOOLS, 'pr', 7))).status, 404);
    assert.equal((await status(az.detail(`${ORG}/Other/firmware`, 'issue', 101))).status, 404);
    assert.equal((await status(az.detail(REPO, 'issue', 999))).status, 404);
  });
});

describe('actions', () => {
  test('tags are added to and removed from a work item in one update, case-insensitively and without duplicates', async () => {
    const { az, calls } = make();
    assert.deepEqual(await az.act(REPO, 'issue', 101, 'label', { add: ['Docs', 'BUG'], remove: ['firmware'] }), { ok: true });
    const [u] = only(calls, 'boards', 'work-item', 'update');
    assert.equal(u.args[u.args.indexOf('--fields') + 1], 'System.Tags=bug; Docs');
  });

  test('tags on a pull request go through its labels resource, one call per tag', async () => {
    const { az, calls } = make();
    await az.act(REPO, 'pr', 7, 'label', { add: ['urgent'], remove: ['firmware'] });
    const inv = only(calls, 'devops', 'invoke').filter((c) => c.args.includes('pullRequestLabels'));
    assert.equal(inv.length, 2);
    assert.deepEqual(inv[0].body, { name: 'urgent' });
    assert.ok(inv[0].args.includes('POST'));
    assert.ok(inv[1].args.includes('DELETE') && inv[1].args.includes('labelIdOrName=firmware'));
    assert.equal((await status(az.act(REPO, 'pr', 7, 'label', {}))).status, 400);
    assert.equal((await status(az.act(REPO, 'pr', 7, 'label', { add: 'x' }))).status, 400);
  });

  test('a comment on a pull request is a new thread, and on a work item a discussion entry', async () => {
    const { az, calls } = make();
    await az.act(REPO, 'pr', 7, 'comment', { body: ' Looks good ' });
    const th = only(calls, 'devops', 'invoke').find((c) => c.body);
    assert.deepEqual(th.body.comments, [{ parentCommentId: 0, content: 'Looks good', commentType: 'text' }]);
    await az.act(REPO, 'issue', 101, 'comment', { body: 'On it' });
    const u = only(calls, 'boards', 'work-item', 'update')[0];
    assert.equal(u.args[u.args.indexOf('--discussion') + 1], 'On it');
    assert.equal((await status(az.act(REPO, 'issue', 101, 'comment', { body: '  ' }))).status, 400);
  });

  test('close and reopen: a pull request is abandoned or made active again; a work item goes to the type’s done or in-progress state', async () => {
    const { az, calls } = make();
    await az.act(REPO, 'pr', 7, 'close');
    const first = only(calls, 'repos', 'pr', 'update')[0];
    assert.equal(first.args[first.args.indexOf('--status') + 1], 'abandoned');
    await az.act(REPO, 'pr', 4, 'reopen');
    const upd = only(calls, 'repos', 'pr', 'update');
    assert.equal(upd[1].args[upd[1].args.indexOf('--status') + 1], 'active');
    await az.act(REPO, 'issue', 101, 'close');
    await az.act(REPO, 'issue', 103, 'reopen');
    const w = only(calls, 'boards', 'work-item', 'update');
    assert.equal(w[0].args[w[0].args.indexOf('--state') + 1], 'Closed');
    assert.equal(w[1].args[w[1].args.indexOf('--state') + 1], 'Active');
  });

  test('an action the item cannot take is a 400 with a plain reason', async () => {
    const { az } = make();
    for (const [kind, n, action, re] of [
      ['pr', 5, 'close', /already completed/], ['pr', 5, 'reopen', /already completed/], ['pr', 7, 'reopen', /already active/], ['pr', 4, 'close', /already abandoned/],
      ['issue', 101, 'reopen', /already open/], ['issue', 103, 'close', /already closed/], ['issue', 101, 'approve', /only a pull request/], ['issue', 101, 'rerun', /only a pull request/], ['pr', 7, 'bogus', /unknown action/],
    ]) {
      const e = await status(az.act(REPO, kind, n, action));
      assert.equal(e?.status, 400, `${kind}#${n} ${action}`);
      assert.match(e.message, re);
    }
  });

  test('approve casts the approve vote', async () => {
    const { az, calls } = make();
    await az.act(REPO, 'pr', 7, 'approve');
    const v = only(calls, 'repos', 'pr', 'set-vote')[0];
    assert.equal(v.args[v.args.indexOf('--vote') + 1], 'approve');
  });

  test('re-run queues only the failed build policies; with none failed it is a 409', async () => {
    const { az, calls } = make();
    assert.deepEqual(await az.act(REPO, 'pr', 8, 'rerun'), { ok: true, rerun: 2 });
    const queued = only(calls, 'repos', 'pr', 'policy', 'queue').map((c) => c.args[c.args.indexOf('--evaluation-id') + 1]);
    assert.deepEqual(queued, ['e8a', 'e8b'], 'the failed reviewer policy is not a check');
    assert.equal((await status(az.act(REPO, 'pr', 7, 'rerun'))).status, 409);
  });

  test('a bad number or repository is refused before any call', async () => {
    const { az, calls } = make();
    assert.equal((await status(az.act(REPO, 'pr', 0, 'approve'))).status, 400);
    assert.equal((await status(az.act('acme/webapp', 'pr', 7, 'approve'))).status, 400);
    assert.equal(calls.length, 0);
  });
});

describe('create', () => {
  test('a work item of the first type the project offers from Issue, User Story, Product Backlog Item, returning its URL', async () => {
    const { az, calls } = make();
    const out = await az.createIssue(REPO, { title: ' Brown-out on boot ', body: 'Seen on rev B.', labels: ['bug', 'firmware'] });
    assert.deepEqual(out, { ok: true, repo: REPO, kind: 'issue', number: 150, url: `https://dev.azure.com/${ORG}/Firmware%20DevOps/_workitems/edit/150` });
    const [c] = only(calls, 'boards', 'work-item', 'create');
    assert.equal(c.args[c.args.indexOf('--type') + 1], 'User Story');
    assert.equal(c.args[c.args.indexOf('--title') + 1], 'Brown-out on boot');
    assert.equal(c.args[c.args.indexOf('--fields') + 1], 'System.Tags=bug; firmware');
  });

  test('the configured type wins and is used without asking the project what it offers', async () => {
    const { az, calls, home } = make();
    writeFileSync(join(home, 'config', 'deck-ado.json'), JSON.stringify({ [`${ORG}/${PROJECT}`]: { workItemType: 'Bug' } }));
    await az.createIssue(REPO, { title: 'x' });
    assert.equal(only(calls, 'boards', 'work-item', 'create')[0].args.includes('Bug'), true);
    assert.equal(calls.some((c) => c.args.includes('workItemTypes')), false);
  });

  test('a missing title, a bad tag list and a broken config are refused', async () => {
    const { az, calls, home } = make();
    assert.equal((await status(az.createIssue(REPO, {}))).status, 400);
    assert.equal((await status(az.createIssue(REPO, { title: 'x', labels: 'bug' }))).status, 400);
    assert.deepEqual(only(calls, 'boards', 'work-item', 'create'), []);
    writeFileSync(join(home, 'config', 'deck-ado.json'), '{nope');
    assert.equal((await status(az.createIssue(REPO, { title: 'x' }))).status, 500);
  });
});

describe('az missing or signed out', () => {
  const cases = [
    [{ code: 'ENOENT', message: 'spawn az ENOENT' }, /Azure CLI \(az\) is not installed.*az extension add --name azure-devops/],
    [{ message: "ERROR: 'devops' is misspelled or not recognized by the system." }, /azure-devops extension.*az extension add --name azure-devops/],
    [{ message: 'ERROR: Please run "az login" to setup account.' }, /sign-in is needed.*az login/],
    [{ message: 'TF400813: The user is not authorized to access this resource.' }, /az login/],
  ];
  for (const [fail, re] of cases) {
    test(`${fail.code ?? fail.message.slice(0, 40)} gives a 502 that names the fix on every operation`, async () => {
      const { az } = make({ fail });
      for (const call of [() => az.list(REPO), () => az.detail(REPO, 'pr', 7), () => az.act(REPO, 'pr', 7, 'approve'), () => az.createIssue(REPO, { title: 'x' })]) {
        const e = await status(call());
        assert.equal(e.status, 502);
        assert.match(e.message, re);
      }
      assert.equal((await az.pipelineRow({ repo: REPO, pipeline: '12' })).state, 'error');
      assert.match((await az.pipelineRow({ repo: REPO, pipeline: '12' })).error, re);
    });
  }
});

describe('pipelines', () => {
  test('a pipeline named by its yaml file reports its latest run, and a red one carries the failing stage, task and error', async () => {
    const { az } = make();
    const row = await az.pipelineRow({ repo: REPO, workflow: 'azure-pipelines-release.yml' });
    assert.deepEqual([row.state, row.name, row.result, row.title, row.branch, row.actor], ['failure', 'firmware-release', 'failed', 'Bump the version', 'main', 'Maria Lopez']);
    assert.equal(row.url, `https://dev.azure.com/${ORG}/Firmware%20DevOps/_build/results?buildId=901`);
    assert.deepEqual([row.failure.job, row.failure.step, row.failure.annotations], ['Release', 'Sign the image', ['No signing key in the vault']]);
  });

  test('the definition a yaml file maps to is found once, then shown by id on later refreshes', async () => {
    const { az, calls } = make();
    await az.pipelineRow({ repo: REPO, workflow: 'azure-pipelines-release.yml' });
    const shows = only(calls, 'pipelines', 'show').length;
    calls.length = 0;
    const row = await az.pipelineRow({ repo: REPO, workflow: 'azure-pipelines-release.yml' });
    assert.equal(row.name, 'firmware-release');
    assert.deepEqual(only(calls, 'pipelines', 'list'), []);
    assert.equal(only(calls, 'pipelines', 'show').length, 1);
    assert.ok(shows >= 1);
  });

  test('a green pipeline named by id has no failure, and an unknown file is an error row not a crash', async () => {
    const { az } = make();
    const ok = await az.pipelineRow({ repo: REPO, pipeline: '13' });
    assert.deepEqual([ok.state, ok.failure], ['success', null]);
    const none = await az.pipelineRow({ repo: REPO, workflow: 'azure-pipelines-nope.yml' });
    assert.equal(none.state, 'error');
    assert.match(none.error, /No Azure DevOps pipeline/);
  });
});
