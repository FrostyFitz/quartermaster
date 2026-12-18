#!/usr/bin/env node
// A stand-in for `gh` so Radar tests and screenshots never touch GitHub.
// It answers the GraphQL list and detail queries from the fixture below and records
// every other call (with any stdin body) in $FAKE_GH_LOG for the tests to read.
import { appendFileSync, readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const log = process.env.FAKE_GH_LOG;
const stdin = () => { try { return readFileSync(0, 'utf8'); } catch { return ''; } };

const now = Number(process.env.FAKE_GH_NOW) || Date.now();
const ago = (days) => new Date(now - days * 86_400_000).toISOString();
const L = (...names) => ({ nodes: names.map((n) => ({ name: n, color: { bug: 'd73a4a', ui: '1d76db', docs: '0075ca', blocked: 'b60205', 'good first issue': '7057ff' }[n] ?? 'ededed' })) });
const roll = (state, contexts = []) => ({ state, contexts: { nodes: contexts } });
const run = (name, conclusion, status = 'COMPLETED') => ({ __typename: 'CheckRun', name, status, conclusion, detailsUrl: `https://github.com/acme/runs/${name}` });

const issue = (number, title, o = {}) => ({
  number, title, state: o.state ?? 'OPEN', url: `https://github.com/${o.repo}/issues/${number}`, createdAt: ago(o.age ?? 3), updatedAt: ago(o.upd ?? 1),
  author: { login: o.author ?? 'maria' }, comments: { totalCount: o.comments ?? 0 }, labels: L(...(o.labels ?? [])), milestone: o.milestone ? { title: o.milestone } : null, body: o.body ?? `Steps to reproduce for ${title}.`,
});
const pr = (number, title, o = {}) => ({
  ...issue(number, title, o), url: `https://github.com/${o.repo}/pull/${number}`, isDraft: !!o.draft, merged: o.state === 'MERGED', reviewDecision: o.review ?? null, mergeable: o.mergeable ?? 'MERGEABLE',
  headRefName: o.branch ?? `fm/${number}`, baseRefName: 'main', headRefOid: `abc${number}def`, additions: o.add ?? 42, deletions: o.del ?? 7, changedFiles: o.files ?? 3,
  commits: { nodes: [{ commit: { oid: `abc${number}def`, statusCheckRollup: o.checks === 'none' ? null : roll(o.checks ?? 'SUCCESS', o.runs ?? [run('lint', 'SUCCESS'), run('test', o.checks === 'FAILURE' ? 'FAILURE' : 'SUCCESS')]) } }] },
});

const webapp = 'acme/webapp';
const store = 'acme/storefront';
const self = 'acme/quartermaster';
const specs = 'acme/specs';
// The specs repository's one PR: the Deck's spec review tests set FAKE_GH_SPEC_STATE to OPEN, MERGED or CLOSED.
const specState = process.env.FAKE_GH_SPEC_STATE || 'OPEN';
const specComment = (databaseId, login, body, days) => ({ databaseId, author: { login }, createdAt: ago(days), body });
const specPr = {
  ...pr(12, 'Spec: Add single sign-on', { repo: specs, author: 'fitz', state: specState, branch: 'spec/sso-login', checks: 'none' }),
  commentNodes: [
    specComment(901, 'fitz', '<!-- qm-diagram:architecture -->\nThe app should talk to the identity provider, not the browser.', 0.5),
    specComment(902, 'li', '[program] Name the callback handler.', 0.4),
    specComment(903, 'maria', 'Overall this looks good.', 0.3),
    specComment(904, 'li', '[nothing] Not a drawing this spec has.', 0.2),
  ],
  threadNodes: [
    { isResolved: false, isOutdated: false, path: 'webapp/sso-login/spec.md', line: 4, comments: { nodes: [specComment(501, 'li', 'Which provider do we mean?', 0.6), specComment(502, 'fitz', 'Okta.', 0.5)] } },
    { isResolved: true, isOutdated: false, path: 'webapp/sso-login/testing.md', line: 1, comments: { nodes: [specComment(503, 'maria', 'Add a test for expired sessions.', 0.4)] } },
  ],
};
// Teammates' spec PRs in the same repository, for the Team reviews page. The viewer is FAKE_GH_VIEWER (default fitz).
const teamPr = (number, title, o = {}) => ({ ...pr(number, title, { repo: specs, author: 'joe', checks: 'none', ...o }), commentNodes: o.commentNodes ?? [] });
const joeSpec = {
  ...teamPr(13, 'Spec: Add an audit log', { branch: 'spec/audit-log' }),
  commentNodes: [
    specComment(911, 'joe', '<!-- qm-diagram:architecture -->\nShould the log sit beside the database?', 0.5),
    specComment(912, 'li', 'Overall this looks good.', 0.3),
  ],
  threadNodes: [{ isResolved: false, isOutdated: false, path: 'webapp/audit-log/spec.md', line: 3, comments: { nodes: [specComment(521, 'li', 'Why ninety days?', 0.4)] } }],
  reviewNodes: [{ author: { login: 'li' }, createdAt: ago(0.2), state: 'APPROVED', body: '' }],
};
const TEAM_FILES = {
  'webapp/audit-log/spec.md': '# Audit log\n\nRecord who did what.\nKeep it for 90 days.\n',
  'webapp/audit-log/testing.md': 'One test per event type.\n',
  'webapp/audit-log/diagrams.json': '{"titles":{"architecture":"The big picture"}}',
  'webapp/audit-log/architecture.excalidraw': '{"type":"excalidraw","version":2,"elements":[]}',
  'webapp/audit-log/architecture.svg': '<svg xmlns="http://www.w3.org/2000/svg"><title>arch</title></svg>',
  'webapp/audit-log/program.excalidraw': '{"type":"excalidraw","version":2,"elements":[]}',
  'webapp/audit-log/program.svg': '<svg xmlns="http://www.w3.org/2000/svg"><title>prog</title></svg>',
};
export const DATA = {
  [webapp]: {
    issues: [
      issue(12, 'Export button does nothing on Safari', { repo: webapp, milestone: 'v2.0', labels: ['bug', 'ui'], comments: 2, author: 'maria', upd: 0.2 }),
      issue(30, 'Document the dark mode tokens', { repo: webapp, labels: ['docs'], author: 'li', age: 20, upd: 9 }),
      issue(9, 'Typo on the pricing page', { repo: webapp, state: 'CLOSED', labels: ['good first issue'], author: 'sam', age: 40, upd: 25 }),
      issue(33, 'Session expires while a form is open', { repo: webapp, labels: ['bug', 'blocked'], author: 'li', age: 60, upd: 45 }),
    ],
    prs: [
      pr(41, 'Add dark mode to settings', { repo: webapp, milestone: 'v2.0', author: 'fitz-bot', review: 'APPROVED', labels: ['ui'], comments: 1, upd: 0.1, branch: 'fm/dark-mode', add: 312, del: 48, files: 9 }),
      pr(44, 'Retry the export on timeout', { repo: webapp, author: 'maria', checks: 'FAILURE', review: 'CHANGES_REQUESTED', labels: ['bug'], upd: 0.5 }),
      pr(45, 'WIP: new onboarding flow', { repo: webapp, author: 'li', draft: true, checks: 'PENDING', runs: [run('lint', 'SUCCESS'), run('test', null, 'IN_PROGRESS')], upd: 2 }),
      pr(38, 'Bump the build tooling', { repo: webapp, author: 'sam', state: 'MERGED', age: 14, upd: 12 }),
    ],
  },
  [store]: {
    issues: [issue(7, 'Checkout total ignores the coupon', { repo: store, labels: ['bug'], author: 'maria', comments: 1, upd: 0.4 })],
    prs: [pr(15, 'Stabilize the flaky checkout test', { repo: store, author: 'fitz-bot', checks: 'PENDING', runs: [run('lint', 'SUCCESS'), run('test', null, 'IN_PROGRESS')], upd: 0.3 })],
  },
  [specs]: {
    issues: [],
    prs: [
      { ...specPr, reviewNodes: [
        { author: { login: 'li' }, createdAt: ago(0.45), state: 'APPROVED', body: 'Looks good to me.' },
        { author: { login: 'li' }, createdAt: ago(0.3), state: 'CHANGES_REQUESTED', body: '' },
        { author: { login: 'maria' }, createdAt: ago(0.35), state: 'APPROVED', body: '' },
        { author: { login: 'maria' }, createdAt: ago(0.25), state: 'DISMISSED', body: '' },
        { author: { login: 'fitz' }, createdAt: ago(0.2), state: 'APPROVED', body: '' },
        { author: { login: 'sam' }, createdAt: ago(0.2), state: 'COMMENTED', body: '' },
      ] },
      joeSpec,
      teamPr(15, 'Spec: Old and merged', { branch: 'spec/old', state: 'MERGED' }),
      teamPr(16, 'Fix: not a spec', { branch: 'fm/other' }),
      teamPr(17, 'Spec: Mine in another case', { branch: 'spec/mine', author: 'Fitz' }),
    ],
  },
  [self]: { issues: [issue(3, 'Doc: how to run the deck for a team', { repo: self, labels: ['docs'], author: 'sam', upd: 4 })], prs: [] },
};

const timeline = (n) => ({
  comments: n.commentNodes ? { nodes: n.commentNodes } : { nodes: [{ author: { login: 'li' }, createdAt: ago(0.8), body: 'I can reproduce this on Safari 17 as well.\nThe click handler never fires.' }] },
  timelineItems: { nodes: [{ __typename: 'LabeledEvent', createdAt: ago(0.9), actor: { login: 'maria' }, label: { name: 'bug' } }, ...(n.state === 'CLOSED' ? [{ __typename: 'ClosedEvent', createdAt: ago(1), actor: { login: 'sam' } }] : [])] },
  assignees: { nodes: [{ login: 'li' }] },
});
const prExtras = (n) => ({
  reviews: { nodes: n.reviewNodes ?? [{ author: { login: 'li' }, createdAt: ago(0.4), state: n.reviewDecision === 'CHANGES_REQUESTED' ? 'CHANGES_REQUESTED' : 'APPROVED', body: n.reviewDecision === 'CHANGES_REQUESTED' ? 'The retry should back off.' : 'Looks good to me.' }] },
  reviewThreads: n.threadNodes ? { nodes: n.threadNodes } : { nodes: [{ isResolved: false, isOutdated: false, path: 'src/export.ts', line: 58, comments: { nodes: [{ author: { login: 'li' }, createdAt: ago(0.4), body: 'Retrying immediately will hammer the server.' }] } }] },
});

const flag = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
const field = (key) => args.find((a) => a.startsWith(`${key}=`))?.slice(key.length + 1);
const out = (v) => process.stdout.write(typeof v === 'string' ? v : JSON.stringify(v));
const fail = (msg) => { process.stderr.write(`${msg}\n`); process.exit(1); };

if (args[0] === 'api' && args[1] === 'graphql') {
  if (process.env.FAKE_GH_SPEC_DOWN && `${field('owner')}/${field('name')}` === specs) fail('error connecting to api.github.com'); // a network or auth failure reading the specs repository
  const query = field('query');
  const repo = `${field('owner')}/${field('name')}`;
  const d = DATA[repo] ?? { issues: [], prs: [] };
  const number = Number(field('number'));
  if (query.includes('issues(first:100')) {
    out({ data: { repository: { viewerPermission: repo === store ? 'READ' : 'WRITE', labels: L('bug', 'ui', 'docs', 'blocked', 'good first issue'), issues: { nodes: d.issues }, pullRequests: { nodes: d.prs } } } });
  } else if (query.includes('issue(number')) {
    const n = d.issues.find((x) => x.number === number);
    out({ data: { repository: { issue: n ? { ...n, ...timeline(n) } : null } } });
  } else {
    const n = d.prs.find((x) => x.number === number);
    out({ data: { repository: { pullRequest: n ? { ...n, ...timeline(n), ...prExtras(n) } : null } } });
  }
  process.exit(0);
}

const viewer = process.env.FAKE_GH_VIEWER || 'fitz';
const apiPath = args[0] === 'api' ? args.find((a) => a.startsWith('repos/')) : undefined;
if (args[0] === 'api' && args[1] === 'user') { if (log) appendFileSync(log, `${JSON.stringify({ args })}\n`); out(`${viewer}\n`); process.exit(0); }
if (apiPath) {
  const files = /^repos\/acme\/specs\/pulls\/13\/files/.exec(apiPath);
  const content = /^repos\/acme\/specs\/contents\/([^?]+)\?ref=(.+)$/.exec(apiPath);
  if (log) appendFileSync(log, `${JSON.stringify({ args })}\n`);
  if (files) { out(Object.keys(TEAM_FILES).map((filename) => ({ filename }))); process.exit(0); }
  if (content && TEAM_FILES[decodeURIComponent(content[1])] !== undefined) { out(TEAM_FILES[decodeURIComponent(content[1])]); process.exit(0); }
}
const record = { args, stdin: args.includes('-') ? stdin() : undefined };
if (log) appendFileSync(log, `${JSON.stringify(record)}\n`);

if (args[0] === 'pr' && args[1] === 'review' && flag('-R') === store) fail('failed to create review: GraphQL: Review Can not approve your own pull request (addPullRequestReview)');
if (args[0] === 'issue' && args[1] === 'create') {
  if (flag('-R') === store) fail('GraphQL: acme does not have the correct permissions to create an issue (createIssue)');
  out(`https://github.com/${flag('-R')}/issues/99\n`);
  process.exit(0);
}
if (args[0] === 'run' && args[1] === 'list') {
  out(flag('-R') === webapp && args.includes('abc44def') ? [{ databaseId: 9001, status: 'completed', conclusion: 'failure' }, { databaseId: 9002, status: 'completed', conclusion: 'success' }] : []);
  process.exit(0);
}
process.exit(0);
