// A stand-in for the `az` calls the Azure DevOps provider makes, as an injectable `exec`, so tests never touch
// Azure DevOps. The JSON mirrors the shape `az repos|boards|pipelines|devops invoke` print (trimmed to the fields in use).
import { readFileSync } from 'node:fs';

const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
export const ORG = 'acme-org';
export const PROJECT = 'Firmware DevOps';
export const REPO = `${ORG}/${PROJECT}/firmware`;
export const TOOLS = `${ORG}/${PROJECT}/tools`;
const BUILD_POLICY = '0609b952-1397-4640-95ec-e00a01b2c241';
const REVIEWER_POLICY = 'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd';

const person = (displayName) => ({ displayName, uniqueName: `${displayName.toLowerCase().replace(/\W+/g, '.')}@example.com` });
const reviewer = (name, vote, o = {}) => ({ ...person(name), vote, isRequired: !!o.required, isContainer: !!o.group, hasDeclined: !!o.declined });
const pr = (id, title, o = {}) => ({
  pullRequestId: id, title, status: o.status ?? 'active', isDraft: !!o.draft, createdBy: person(o.author ?? 'Maria Lopez'), creationDate: ago(o.age ?? 2),
  closedDate: o.status === 'active' || !o.status ? undefined : ago(1), description: o.body ?? `Description of ${title}.`,
  mergeStatus: o.merge ?? 'succeeded', sourceRefName: `refs/heads/${o.branch ?? `fm/pr-${id}`}`, targetRefName: 'refs/heads/main',
  reviewers: o.reviewers ?? [], labels: (o.labels ?? []).map((name) => ({ name })), lastMergeSourceCommit: { commitId: `c0ffee${id}` },
  repository: { name: o.repo ?? 'firmware', project: { name: PROJECT } },
});
const evaluation = (id, status, o = {}) => ({
  evaluationId: id, status, configuration: { isEnabled: true, isBlocking: true, type: { id: o.type ?? BUILD_POLICY, displayName: o.typeName ?? 'Build' }, settings: { displayName: o.name } },
  context: o.build ? { buildDefinitionName: o.build } : {},
});
const wi = (id, title, o = {}) => ({
  id,
  fields: {
    'System.Title': title, 'System.State': o.state ?? 'Active', 'System.WorkItemType': o.type ?? 'Issue', 'System.Tags': (o.tags ?? []).join('; '), 'System.TeamProject': o.project ?? PROJECT,
    'System.CreatedBy': person(o.author ?? 'Sam Ortiz'), 'System.CreatedDate': ago(o.age ?? 5), 'System.ChangedDate': ago(o.upd ?? 1), 'System.IterationPath': `${PROJECT}\\Sprint 12`, 'System.CommentCount': o.comments ?? 0,
    'System.Description': o.body ?? `<div>Steps for <b>${title}</b></div><ul><li>one</li><li>two</li></ul>`, ...(o.assignee && { 'System.AssignedTo': person(o.assignee) }),
  },
});

export const PRS = [
  pr(7, 'Add the boot-loader update path', { author: 'Fitz Bot', branch: 'fm/boot-update', reviewers: [reviewer('Li Wei', 10, { required: true }), reviewer('Platform team', 0, { group: true })], labels: ['firmware'] }),
  pr(8, 'Retry the flash on timeout', { reviewers: [reviewer('Li Wei', -5)], merge: 'conflicts' }),
  pr(9, 'WIP: new calibration flow', { draft: true, reviewers: [] }),
  pr(5, 'Drop the legacy UART driver', { status: 'completed', age: 9 }),
  pr(4, 'Try a new linker script', { status: 'abandoned', age: 12 }),
  pr(11, 'Fix the tools packaging', { repo: 'tools', author: 'Fitz Bot' }),
];
export const POLICIES = {
  7: [evaluation('e7a', 'approved', { build: 'firmware-ci' }), evaluation('e7b', 'approved', { type: REVIEWER_POLICY, typeName: 'Minimum number of reviewers' })],
  8: [evaluation('e8a', 'rejected', { build: 'firmware-ci' }), evaluation('e8b', 'rejected', { build: 'static-analysis' }), evaluation('e8c', 'rejected', { type: REVIEWER_POLICY, typeName: 'Minimum number of reviewers' })],
  9: [evaluation('e9a', 'running', { build: 'firmware-ci' })],
  11: [],
};
export const WORK_ITEMS = [
  wi(101, 'Flash fails on cold boot', { tags: ['bug', 'firmware'], comments: 2, assignee: 'Li Wei', upd: 0.2 }),
  wi(102, 'Document the UART pinout', { tags: ['docs'], state: 'New', age: 9, upd: 4 }),
  wi(103, 'Typo in the release notes', { state: 'Closed', age: 11, upd: 8 }),
];
const WI_STATES = [{ name: 'New', category: 'Proposed' }, { name: 'Active', category: 'InProgress' }, { name: 'Resolved', category: 'Resolved' }, { name: 'Closed', category: 'Completed' }];
const THREADS = {
  value: [
    { id: 1, status: 'active', lastUpdatedDate: ago(0.5), comments: [{ commentType: 'text', author: person('Li Wei'), publishedDate: ago(0.6), content: 'Please add a test for the retry.' }] },
    { id: 2, status: 'active', lastUpdatedDate: ago(0.4), threadContext: { filePath: '/src/flash.c', rightFileStart: { line: 58 } }, comments: [{ commentType: 'text', author: person('Li Wei'), publishedDate: ago(0.4), content: 'Retrying at once hammers the bus.' }] },
    { id: 3, status: 'closed', lastUpdatedDate: ago(0.3), threadContext: { filePath: '/src/old.c', leftFileStart: { line: 3 } }, comments: [{ commentType: 'text', author: person('Sam Ortiz'), publishedDate: ago(0.3), content: 'Done.' }] },
    { id: 4, status: 'active', lastUpdatedDate: ago(0.2), comments: [{ commentType: 'system', author: person('Li Wei'), publishedDate: ago(0.2), content: 'Li Wei voted 10' }] },
  ],
};
const WI_COMMENTS = { comments: [{ createdBy: person('Li Wei'), createdDate: ago(0.5), text: '<div>Seen on <b>rev B</b> too.</div>' }, { createdBy: person('Sam Ortiz'), createdDate: ago(0.1), text: '<p>Looking.</p>' }] };
export const DEFINITIONS = { 12: { id: 12, name: 'firmware-release', process: { yamlFilename: '/azure-pipelines-release.yml' } }, 13: { id: 13, name: 'firmware-ci', process: { yamlFilename: '/azure-pipelines.yml' } } };
const buildRun = (id, o) => ({ id, status: o.status ?? 'completed', result: o.result, buildNumber: `20261201.${id}`, sourceBranch: 'refs/heads/main', reason: 'manual', requestedFor: person('Maria Lopez'), startTime: ago(0.1), finishTime: ago(0.05), triggerInfo: { 'ci.message': 'Bump the version\nmore' } });
export const RUNS = { 12: [buildRun(901, { result: 'failed' }), buildRun(900, { result: 'succeeded' })], 13: [buildRun(910, { result: 'succeeded' })] };
export const TIMELINE = {
  records: [
    { id: 'st', type: 'Stage', name: 'Release', result: 'failed' },
    { id: 'jb', type: 'Job', name: 'Flash', parentId: 'st', result: 'failed' },
    { id: 'tk', type: 'Task', name: 'Sign the image', parentId: 'jb', result: 'failed', issues: [{ type: 'error', message: 'No signing key in the vault' }, { type: 'warning', message: 'ignored' }] },
    { id: 'ok', type: 'Task', name: 'Checkout', parentId: 'jb', result: 'succeeded' },
  ],
};

/** `fakeAz()` returns { exec, calls }: every `az` call as { args, body } (a request body read from its --in-file). */
export function fakeAz({ fail } = {}) {
  const calls = [];
  const flag = (args, f) => { const i = args.indexOf(f); return i < 0 ? undefined : args[i + 1]; };
  const out = (v) => (v === undefined ? '' : JSON.stringify(v));
  async function exec(cmd, args) {
    if (cmd !== 'az') throw new Error(`unexpected ${cmd}`);
    const file = flag(args, '--in-file');
    calls.push({ args, body: file ? JSON.parse(readFileSync(file, 'utf8')) : undefined });
    if (fail) throw Object.assign(new Error(fail.message ?? ''), { code: fail.code });
    const id = Number(flag(args, '--id'));
    const [g, c, s] = args;
    if (g === 'repos' && c === 'pr') {
      if (s === 'list') return out(PRS.filter((p) => p.repository.name === flag(args, '--repository')));
      if (s === 'show') { const p = PRS.find((x) => x.pullRequestId === id); if (!p) throw new Error(`TF401180: The requested pull request was not found.`); return out(p); }
      if (s === 'policy') return args[3] === 'list' ? out(POLICIES[id] ?? []) : out({});
      return out(PRS.find((x) => x.pullRequestId === id));
    }
    if (g === 'boards' && c === 'query') return WORK_ITEMS.length && !fail?.empty ? out(WORK_ITEMS) : '';
    if (g === 'boards' && c === 'work-item') {
      if (s === 'create') return out(wi(150, flag(args, '--title'), { type: flag(args, '--type') }));
      const w = WORK_ITEMS.find((x) => x.id === id);
      if (!w) throw new Error(`TF401232: Work item ${id} does not exist, or you do not have permissions to read it.`);
      return out(w);
    }
    if (g === 'devops' && c === 'invoke') {
      const res = flag(args, '--resource');
      if (res === 'pullRequestThreads' && !flag(args, '--http-method')) return out(THREADS);
      if (res === 'comments') return out(WI_COMMENTS);
      if (res === 'workItemTypeStates') return out({ value: WI_STATES });
      if (res === 'workItemTypes') return out({ value: [{ name: 'Epic' }, { name: 'User Story' }, { name: 'Bug' }] });
      if (res === 'timeline') return out(TIMELINE);
      return out({});
    }
    if (g === 'pipelines') {
      if (c === 'list') return out(Object.values(DEFINITIONS).map(({ id: i, name }) => ({ id: i, name })));
      if (c === 'show') return out(flag(args, '--id') ? DEFINITIONS[id] : Object.values(DEFINITIONS).find((d) => d.name === flag(args, '--name')));
      if (c === 'runs') return out(RUNS[flag(args, '--pipeline-ids')] ?? []);
    }
    throw new Error(`unexpected az ${args.join(' ')}`);
  }
  return { exec, calls };
}
