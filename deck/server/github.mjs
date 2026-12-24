// GitHub provider for Radar: every call goes through the user's own `gh` session,
// so the deck stores no token. This file is the whole provider seam: radar.mjs
// only uses the methods exported by `createGithub` (parseRemote, list, detail,
// act, createIssue), so another forge is one more file with the same shape.
import { HttpError } from './records.mjs';

const LIST_QUERY = `query($owner:String!,$name:String!){
  repository(owner:$owner,name:$name){
    viewerPermission
    labels(first:100){nodes{name color}}
    issues(first:100,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{
      number title state url createdAt updatedAt author{login} comments{totalCount} milestone{title}
      labels(first:10){nodes{name color}}}}
    pullRequests(first:100,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{
      number title state url createdAt updatedAt milestone{title} isDraft reviewDecision mergeable headRefName baseRefName
      additions deletions changedFiles author{login} comments{totalCount}
      labels(first:10){nodes{name color}}
      commits(last:1){nodes{commit{statusCheckRollup{state}}}}}}
  }
}`;

const CHECKS = `commits(last:1){nodes{commit{oid statusCheckRollup{state contexts(first:100){pageInfo{hasNextPage} nodes{
  __typename
  ... on CheckRun{databaseId name status conclusion detailsUrl checkSuite{app{databaseId} workflowRun{event workflow{id}}}}
  ... on StatusContext{context state targetUrl}}}}}}}`;

const ACTORS = 'author{login} createdAt';
const DETAIL_ISSUE = `query($owner:String!,$name:String!,$number:Int!){
  repository(owner:$owner,name:$name){ issue(number:$number){
    number title state url body ${ACTORS} updatedAt milestone{title} labels(first:20){nodes{name color}}
    assignees(first:10){nodes{login}}
    comments(first:100){nodes{${ACTORS} body}}
    timelineItems(first:100,itemTypes:[LABELED_EVENT,UNLABELED_EVENT,CLOSED_EVENT,REOPENED_EVENT,ASSIGNED_EVENT,CROSS_REFERENCED_EVENT]){nodes{
      __typename
      ... on LabeledEvent{createdAt actor{login} label{name}}
      ... on UnlabeledEvent{createdAt actor{login} label{name}}
      ... on ClosedEvent{createdAt actor{login}}
      ... on ReopenedEvent{createdAt actor{login}}
      ... on AssignedEvent{createdAt actor{login} assignee{... on User{login}}}
      ... on CrossReferencedEvent{createdAt actor{login} source{... on Issue{number title url} ... on PullRequest{number title url}}}}}
  }}
}`;
const DETAIL_PR = `query($owner:String!,$name:String!,$number:Int!){
  repository(owner:$owner,name:$name){ pullRequest(number:$number){
    number title state url body ${ACTORS} updatedAt milestone{title} isDraft merged mergeable reviewDecision
    headRefName baseRefName headRefOid additions deletions changedFiles
    labels(first:20){nodes{name color}}
    assignees(first:10){nodes{login}}
    comments(first:100){nodes{databaseId ${ACTORS} body}}
    reviews(first:100){nodes{author{login} createdAt state body}}
    reviewThreads(first:50){nodes{isResolved isOutdated path line comments(first:20){nodes{databaseId author{login} createdAt body}}}}
    ${CHECKS}
  }}
}`;

const GH_REMOTE = [
  /^https?:\/\/(?:[^@/]+@)?github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i,
  /^(?:ssh:\/\/)?git@github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i,
];
const SLUG = /^[A-Za-z0-9._-]+$/;
const LABEL_OK = /^[^\n\r,]{1,50}$/;

const nodes = (c) => c?.nodes ?? [];
const login = (a) => a?.login ?? null;
const labels = (c) => nodes(c).map((l) => ({ name: l.name, color: /^[0-9a-f]{6}$/i.test(l.color ?? '') ? l.color : null }));

/** Collapse a check rollup into the one word the list and detail show. */
export function checksOf(rollup) {
  const s = rollup?.state;
  if (!s) return 'none';
  return { SUCCESS: 'pass', FAILURE: 'fail', ERROR: 'fail', PENDING: 'pending', EXPECTED: 'pending' }[s] ?? 'pending';
}

/** The rollup lists superseded reruns too; keep the newest run of each check, as GitHub does. */
function latest(contexts) {
  const newest = new Map();
  for (const c of contexts) {
    const suite = c.checkSuite;
    const key = c.__typename === 'CheckRun' ? JSON.stringify([suite?.app?.databaseId, suite?.workflowRun?.workflow?.id, suite?.workflowRun?.event, c.name]) : c;
    if (!newest.has(key) || newest.get(key).databaseId < c.databaseId) newest.set(key, c);
  }
  return [...newest.values()];
}

function checkRuns(rollup) {
  return latest(nodes(rollup?.contexts)).map((c) => {
    if (c.__typename === 'CheckRun') {
      const done = c.status === 'COMPLETED';
      const result = !done ? 'pending' : ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(c.conclusion) ? 'pass' : 'fail';
      return { name: c.name, result, detail: done ? (c.conclusion ?? '').toLowerCase() : (c.status ?? '').toLowerCase().replace('_', ' '), url: c.detailsUrl ?? null };
    }
    const result = c.state === 'SUCCESS' ? 'pass' : c.state === 'PENDING' || c.state === 'EXPECTED' ? 'pending' : 'fail';
    return { name: c.context, result, detail: (c.state ?? '').toLowerCase(), url: c.targetUrl ?? null };
  });
}

function listItem(repo, kind, n) {
  const pr = kind === 'pr';
  return {
    repo,
    kind,
    number: n.number,
    title: n.title,
    url: n.url,
    state: pr ? (n.state === 'MERGED' ? 'merged' : n.state.toLowerCase()) : n.state.toLowerCase(),
    author: login(n.author),
    labels: labels(n.labels),
    comments: n.comments?.totalCount ?? 0,
    milestone: n.milestone?.title ?? null,
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
    ...(pr && {
      draft: !!n.isDraft,
      review: n.reviewDecision ? n.reviewDecision.toLowerCase() : null,
      mergeable: n.mergeable ? n.mergeable.toLowerCase() : null,
      checks: checksOf(n.commits?.nodes?.[0]?.commit?.statusCheckRollup),
      branch: n.headRefName,
      base: n.baseRefName,
      additions: n.additions,
      deletions: n.deletions,
      files: n.changedFiles,
    }),
  };
}

/** Comments, reviews, review threads and label/state events as one oldest-first timeline. */
function timeline(n, kind) {
  const out = [];
  for (const c of nodes(n.comments)) out.push({ type: 'comment', id: c.databaseId, at: c.createdAt, who: login(c.author), body: c.body });
  for (const r of nodes(n.reviews)) {
    const verdict = { APPROVED: 'approved', CHANGES_REQUESTED: 'requested changes', COMMENTED: 'reviewed', DISMISSED: 'review dismissed' }[r.state];
    if (verdict && (r.state !== 'COMMENTED' || r.body)) out.push({ type: 'review', at: r.createdAt, who: login(r.author), verdict, body: r.body ?? '' });
  }
  for (const e of nodes(n.timelineItems)) {
    const who = login(e.actor);
    const ev = {
      LabeledEvent: () => `added the “${e.label?.name}” label`,
      UnlabeledEvent: () => `removed the “${e.label?.name}” label`,
      ClosedEvent: () => 'closed this',
      ReopenedEvent: () => 'reopened this',
      AssignedEvent: () => `assigned ${login(e.assignee) ?? 'someone'}`,
      CrossReferencedEvent: () => (e.source?.number ? `referenced this from #${e.source.number} ${e.source.title ?? ''}`.trim() : null),
    }[e.__typename]?.();
    if (ev) out.push({ type: 'event', at: e.createdAt, who, text: ev });
  }
  void kind;
  return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

export function createGithub({ exec, env = {}, gh = 'gh' }) {
  const run = (args, opts = {}) => exec(gh, args, { env: typeof env === 'function' ? env() : env, timeout: 45_000, ...opts });
  const gql = async (query, vars) => {
    const args = ['api', 'graphql', '-f', `query=${query}`];
    for (const [k, v] of Object.entries(vars)) args.push(typeof v === 'number' ? '-F' : '-f', `${k}=${v}`);
    const out = JSON.parse(await run(args));
    if (out.errors?.length && !out.data?.repository) throw new Error(out.errors[0].message);
    return out.data.repository;
  };
  const target = (repo) => {
    if (!/^[^/\s]+\/[^/\s]+$/.test(repo) || !repo.split('/').every((p) => SLUG.test(p))) throw new HttpError(400, 'invalid repository');
    return repo;
  };
  const num = (n) => {
    if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'invalid number');
    return String(n);
  };
  const ghFail = (e) => new HttpError(502, e.message);

  return {
    id: 'github',

    /** "owner/name" for a GitHub remote URL, else null. */
    parseRemote(url) {
      for (const re of GH_REMOTE) {
        const m = re.exec(String(url ?? '').trim());
        if (m && SLUG.test(m[1]) && SLUG.test(m[2])) return `${m[1]}/${m[2]}`;
      }
      return null;
    },

    // ponytail: the newest 100 issues and 100 pull requests per repository; add paging when a repo outgrows it.
    async list(repo) {
      const [owner, name] = target(repo).split('/');
      const r = await gql(LIST_QUERY, { owner, name });
      return {
        repo,
        canWrite: ['ADMIN', 'MAINTAIN', 'WRITE', 'TRIAGE'].includes(r.viewerPermission),
        labels: labels(r.labels),
        items: [...nodes(r.issues).map((n) => listItem(repo, 'issue', n)), ...nodes(r.pullRequests).map((n) => listItem(repo, 'pr', n))],
      };
    },

    async detail(repo, kind, number) {
      const [owner, name] = target(repo).split('/');
      const pr = kind === 'pr';
      const r = await gql(pr ? DETAIL_PR : DETAIL_ISSUE, { owner, name, number: Number(num(number)) });
      const n = pr ? r.pullRequest : r.issue;
      if (!n) throw new HttpError(404, `${pr ? 'Pull request' : 'Issue'} #${number} was not found in ${repo}`);
      const rollup = pr ? n.commits?.nodes?.[0]?.commit?.statusCheckRollup : null;
      return {
        repo,
        kind,
        number: n.number,
        title: n.title,
        url: n.url,
        state: pr && n.merged ? 'merged' : n.state.toLowerCase(),
        author: login(n.author),
        body: n.body ?? '',
        labels: labels(n.labels),
        assignees: nodes(n.assignees).map((a) => a.login),
        milestone: n.milestone?.title ?? null,
        createdAt: n.createdAt,
        updatedAt: n.updatedAt,
        timeline: timeline(n, kind),
        ...(pr && {
          draft: !!n.isDraft,
          review: n.reviewDecision ? n.reviewDecision.toLowerCase() : null,
          mergeable: n.mergeable ? n.mergeable.toLowerCase() : null,
          branch: n.headRefName,
          base: n.baseRefName,
          head: n.commits?.nodes?.[0]?.commit?.oid ?? n.headRefOid,
          additions: n.additions,
          deletions: n.deletions,
          files: n.changedFiles,
          checks: checksOf(rollup),
          checkRuns: checkRuns(rollup),
          checksIncomplete: !!rollup?.contexts?.pageInfo?.hasNextPage,
          threads: nodes(n.reviewThreads).map((t) => ({
            resolved: t.isResolved,
            outdated: t.isOutdated,
            path: t.path,
            line: t.line,
            comments: nodes(t.comments).map((c) => ({ id: c.databaseId, at: c.createdAt, who: login(c.author), body: c.body })),
          })),
        }),
      };
    },

    /** A new issue; gh prints its URL. gh's own refusal (no write access, unknown label) is surfaced untouched. */
    async createIssue(repo, { title, body = '', labels = [] }) {
      target(repo);
      if (typeof title !== 'string' || !title.trim() || title.length > 256) throw new HttpError(400, 'an issue needs a title of 1-256 characters');
      if (typeof body !== 'string' || body.length > 65_000) throw new HttpError(400, 'the description must be text of at most 65000 characters');
      if (!Array.isArray(labels) || !labels.every((l) => typeof l === 'string' && LABEL_OK.test(l))) throw new HttpError(400, 'labels must be a list of label names');
      let out;
      try {
        out = await run(['issue', 'create', '-R', repo, '--title', title.trim(), '--body-file', '-', ...labels.flatMap((l) => ['--label', l])], { input: body });
      } catch (e) {
        throw ghFail(e);
      }
      const m = /https:\/\/github\.com\/[^\s/]+\/[^\s/]+\/issues\/(\d+)/.exec(out);
      if (!m) throw new HttpError(502, `GitHub did not report the new issue's address: ${String(out).trim().slice(0, 200)}`);
      return { ok: true, repo, kind: 'issue', number: Number(m[1]), url: m[0] };
    },

    /** The login `gh` is signed in as. */
    async viewer() {
      const login = (await run(['api', 'user', '--jq', '.login'])).trim();
      if (!login) throw new Error('gh did not report a signed-in account');
      return login;
    },

    /** The file paths a pull request changes (the first 100). */
    async prFiles(repo, number) {
      target(repo);
      return JSON.parse(await run(['api', `repos/${repo}/pulls/${num(number)}/files?per_page=100`])).map((f) => f.filename);
    },

    /** One file's text at a commit; null when it is not there. */
    async fileText(repo, path, ref) {
      target(repo);
      const p = path.split('/').map(encodeURIComponent).join('/');
      try {
        return await run(['api', '-H', 'Accept: application/vnd.github.raw', `repos/${repo}/contents/${p}?ref=${encodeURIComponent(ref)}`]);
      } catch (e) {
        if (/HTTP 404|Not Found/i.test(`${e.message}${e.stderr ?? ''}${e.stdout ?? ''}`)) return null;
        throw ghFail(e);
      }
    },

    /** A review comment on one line of a file in the pull request's head commit, or a reply in an existing thread (`replyTo` is its first comment's id). */
    async reviewComment(repo, number, { path, line, commit, body, replyTo }) {
      target(repo);
      const base = `repos/${repo}/pulls/${num(number)}/comments`;
      try {
        if (replyTo) await run(['api', `${base}/${Number(replyTo)}/replies`, '-f', `body=${body}`]);
        else await run(['api', base, '-f', `body=${body}`, '-f', `path=${path}`, '-F', `line=${line}`, '-f', 'side=RIGHT', '-f', `commit_id=${commit}`]);
      } catch (e) {
        throw ghFail(e);
      }
      return { ok: true };
    },

    /** One triage or PR action. gh's own error text is surfaced untouched. */
    async act(repo, kind, number, action, args = {}) {
      target(repo);
      const n = num(number);
      const sub = kind === 'pr' ? 'pr' : 'issue';
      const base = [sub];
      const tail = ['-R', repo];
      try {
        switch (action) {
          case 'label': {
            for (const k of ['add', 'remove']) {
              const v = args[k] ?? [];
              if (!Array.isArray(v) || !v.every((l) => typeof l === 'string')) throw new HttpError(400, `label ${k} must be a list of label names`);
            }
            const add = (args.add ?? []).filter((l) => LABEL_OK.test(l));
            const remove = (args.remove ?? []).filter((l) => LABEL_OK.test(l));
            if (!add.length && !remove.length) throw new HttpError(400, 'choose a label to add or remove');
            const flags = [...add.flatMap((l) => ['--add-label', l]), ...remove.flatMap((l) => ['--remove-label', l])];
            await run([...base, 'edit', n, ...tail, ...flags]);
            return { ok: true };
          }
          case 'close':
          case 'reopen':
            await run([...base, action, n, ...tail]);
            return { ok: true };
          case 'comment': {
            const body = typeof args.body === 'string' ? args.body.trim() : '';
            if (!body || body.length > 20_000) throw new HttpError(400, 'a comment must be 1-20000 characters');
            await run([...base, 'comment', n, ...tail, '--body-file', '-'], { input: body });
            return { ok: true };
          }
          case 'approve':
            if (kind !== 'pr') throw new HttpError(400, 'only a pull request can be approved');
            await run(['pr', 'review', n, ...tail, '--approve']);
            return { ok: true };
          case 'review': {
            // A pull request review submitted under the viewer's own account; never a merge.
            if (kind !== 'pr') throw new HttpError(400, 'only a pull request can be reviewed');
            const body = typeof args.body === 'string' ? args.body.trim() : '';
            if (args.event === 'approve') await run(['pr', 'review', n, ...tail, '--approve']);
            else if (args.event === 'request-changes') {
              if (!body) throw new HttpError(400, 'say what should change before requesting changes');
              await run(['pr', 'review', n, ...tail, '--request-changes', '--body-file', '-'], { input: body });
            } else throw new HttpError(400, 'a review is an approval or a request for changes');
            return { ok: true };
          }
          case 'rerun': {
            if (kind !== 'pr') throw new HttpError(400, 'only a pull request has checks');
            const d = await this.detail(repo, 'pr', Number(n));
            const runs = JSON.parse(await run(['run', 'list', '-R', repo, '--commit', d.head, '--json', 'databaseId,conclusion,status', '--limit', '30']));
            const failed = runs.filter((r) => r.status === 'completed' && ['failure', 'timed_out', 'cancelled', 'startup_failure'].includes(r.conclusion));
            if (!failed.length) throw new HttpError(409, 'There is no failed check run on the latest commit to re-run.');
            for (const r of failed) await run(['run', 'rerun', String(r.databaseId), '-R', repo, '--failed']);
            return { ok: true, rerun: failed.length };
          }
          default:
            throw new HttpError(400, 'unknown action');
        }
      } catch (e) {
        throw e instanceof HttpError ? e : ghFail(e);
      }
    },
  };
}
