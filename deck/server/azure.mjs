// Azure DevOps provider for Radar and the build board, beside github.mjs and with the same
// surface (parseRemote, list, detail, act, createIssue). Every call goes through the user's own
// `az` login with the azure-devops extension, so the deck stores no token. A repository is
// named `org/project/repo`; its "issues" are the project's work items and its "labels" are tags.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HttpError } from './records.mjs';
import { adoOrgUrl, adoPrUrl, adoRemote, adoRepoId, adoRepoParts, adoWorkItemUrl } from './forge-urls.mjs';

const LABEL_OK = /^[^\n\r,;]{1,50}$/;
const PR_CAP = 100;
const POLICY_CAP = 40; // active pull requests whose policy status the list reads; one `az` call each
const POLICY_PARALLEL = 6;
const DEFAULT_DAYS = 14;
const TYPE_PREFERENCE = ['Issue', 'User Story', 'Product Backlog Item'];
const CLOSED_STATES = new Set(['closed', 'done', 'removed', 'completed']);
// Policy types that count as "checks" in the rollup; the other policies (reviewers, work item links...) are listed, not rolled up.
const CHECK_POLICIES = new Set(['0609b952-1397-4640-95ec-e00a01b2c241', 'cbdc66da-9728-4af8-aada-9a5a32e4a226']);
const VOTES = { 10: 'approved', 5: 'approved with suggestions', 0: 'no vote', [-5]: 'waiting for the author', [-10]: 'rejected' };

const name = (p) => p?.displayName ?? p?.uniqueName ?? null;
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const branch = (ref) => String(ref ?? '').replace(/^refs\/heads\//, '');
const tagList = (s) => String(s ?? '').split(';').map((t) => t.trim()).filter(Boolean);
const labels = (names) => names.map((n) => ({ name: n, color: null }));
const num = (n) => {
  if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'invalid number');
  return String(n);
};

/** Plain text from the HTML Azure DevOps keeps in work item descriptions and comments. */
export function htmlText(h) {
  return String(h ?? '')
    .replace(/<(?:br|\/p|\/div|\/li|\/h\d|\/tr)\b[^>]*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Collapse policy evaluations into the one word the list and detail show; only build and status policies count. */
export function checksOf(evals) {
  const checks = (evals ?? []).filter((e) => e.configuration?.isEnabled !== false && e.configuration?.isBlocking !== false && CHECK_POLICIES.has(e.configuration?.type?.id));
  const live = checks.filter((e) => e.status !== 'notApplicable');
  if (!live.length) return 'none';
  if (live.some((e) => e.status === 'rejected' || e.status === 'broken')) return 'fail';
  if (live.some((e) => e.status === 'queued' || e.status === 'running')) return 'pending';
  return 'pass';
}

/** Votes to the decision the list and merge guard use: any rejection or wait-for-author is changes requested. */
export function reviewOf(reviewers) {
  const votes = (reviewers ?? []).filter((r) => !r.isContainer && !r.hasDeclined).map((r) => r.vote ?? 0);
  if (votes.some((v) => v < 0)) return 'changes_requested';
  return votes.some((v) => v >= 5) ? 'approved' : null;
}

const mergeable = (s) => ({ succeeded: 'mergeable', conflicts: 'conflicting' })[s] ?? (s === 'queued' || s === 'notSet' ? 'unknown' : null);
const prState = (s) => (s === 'completed' ? 'merged' : s === 'abandoned' ? 'closed' : 'open');

function policyRuns(evals) {
  return (evals ?? []).filter((e) => e.configuration?.isEnabled !== false && e.status !== 'notApplicable').map((e) => {
    const c = e.context ?? {};
    const result = e.status === 'approved' ? 'pass' : e.status === 'queued' || e.status === 'running' ? 'pending' : 'fail';
    const built = CHECK_POLICIES.has(e.configuration?.type?.id);
    return {
      name: c.buildDefinitionName ?? e.configuration?.settings?.displayName ?? e.configuration?.type?.displayName ?? 'Policy',
      result,
      detail: built ? (e.status ?? '') : `${e.configuration?.type?.displayName ?? 'policy'}${result === 'pass' ? '' : ' not satisfied'}`,
      url: null,
    };
  });
}

export function createAzure({ exec, env = {}, home, az = 'az' }) {
  const run = (args, opts = {}) => exec(az, [...args, '-o', 'json', '--only-show-errors'], { env, timeout: 60_000, ...opts });
  const json = async (args, opts) => {
    const out = String(await run(args, opts)).trim();
    return out ? JSON.parse(out) : null; // `az boards query` prints nothing at all for zero rows
  };
  /** The one place a failed `az` call becomes a message that names the fix. */
  const azFail = (e) => {
    const m = String(e.message ?? '');
    if (e.code === 'ENOENT') return new HttpError(502, 'The Azure CLI (az) is not installed. Install it, then run: az extension add --name azure-devops');
    if (/is misspelled or not recognized|azure-devops.*extension|extension.*azure-devops/i.test(m)) return new HttpError(502, 'The azure-devops extension for the Azure CLI is missing. Run: az extension add --name azure-devops');
    if (/az login|az devops login|AADSTS|Interactive authentication|TF400813|Authentication failed|not logged in|\b401\b|Unauthorized/i.test(m)) return new HttpError(502, 'Azure DevOps sign-in is needed. Run: az login');
    return new HttpError(502, clip(m.trim() || 'the az command failed', 600));
  };
  const guarded = async (fn) => {
    try {
      return await fn();
    } catch (e) {
      throw e instanceof HttpError ? e : azFail(e);
    }
  };
  const parts = (repo) => {
    const t = adoRepoParts(repo);
    if (!t) throw new HttpError(400, 'invalid repository');
    return t;
  };
  const org = (t) => ['--org', adoOrgUrl(t.org)];
  const scope = (t) => [...org(t), '--project', t.project];
  /** `az devops invoke` for a REST resource `az` has no command for; a body goes through a temp file the call reads. */
  async function invoke(t, area, resource, route, { method, body, version = '7.1' } = {}) {
    const args = ['devops', 'invoke', '--area', area, '--resource', resource, '--route-parameters', `project=${t.project}`, ...Object.entries(route).map(([k, v]) => `${k}=${v}`), '--api-version', version, ...org(t)];
    if (!method) return json(args);
    let dir;
    try {
      args.push('--http-method', method);
      if (body) {
        dir = await mkdtemp(join(tmpdir(), 'deck-az-'));
        await writeFile(join(dir, 'body.json'), JSON.stringify(body));
        args.push('--in-file', join(dir, 'body.json'));
      }
      return await json(args);
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  }
  /** Optional per-project settings in config/deck-ado.json: { "org/project": { "workItemType": "Issue", "workItemDays": 14 } }. */
  async function settings(t) {
    if (!home) return {};
    try {
      return JSON.parse(await readFile(join(home, 'config', 'deck-ado.json'), 'utf8'))[`${t.org}/${t.project}`] ?? {};
    } catch (e) {
      if (e.code === 'ENOENT') return {};
      throw new HttpError(500, `config/deck-ado.json is not valid: ${e.message}`);
    }
  }

  // ---- work items ----------------------------------------------------------
  const wiQuery = async (t, days) => {
    const select = ['Id', 'Title', 'State', 'WorkItemType', 'Tags', 'CreatedBy', 'CreatedDate', 'ChangedDate', 'IterationPath', 'CommentCount'].map((f) => `[System.${f}]`).join(',');
    const wiql = `SELECT ${select} FROM WorkItems WHERE [System.TeamProject] = '${t.project.replace(/'/g, "''")}' AND [System.ChangedDate] >= @Today - ${days} ORDER BY [System.ChangedDate] DESC`;
    return (await json(['boards', 'query', '--wiql', wiql, ...scope(t)])) ?? [];
  };
  /** A work item, refused when it belongs to another project than the repository asked about. */
  async function workItem(t, n) {
    const w = await json(['boards', 'work-item', 'show', '--id', num(n), ...org(t)]).catch((e) => {
      if (/does not exist|TF401232|VS403/i.test(String(e.message))) throw new HttpError(404, `Work item #${n} was not found in ${adoRepoId(t)}`);
      throw e;
    });
    if (w?.fields?.['System.TeamProject']?.toLowerCase() !== t.project.toLowerCase()) throw new HttpError(404, `Work item #${n} was not found in ${adoRepoId(t)}`);
    return w;
  }
  const wiState = (s) => (CLOSED_STATES.has(String(s).toLowerCase()) ? 'closed' : 'open');
  const wiItem = (t, w) => {
    const f = w.fields;
    return {
      repo: adoRepoId(t),
      kind: 'issue',
      number: w.id,
      title: f['System.Title'],
      url: adoWorkItemUrl(t, w.id),
      state: wiState(f['System.State']),
      author: name(f['System.CreatedBy']),
      labels: labels(tagList(f['System.Tags'])),
      comments: f['System.CommentCount'] ?? 0,
      milestone: f['System.IterationPath']?.split('\\').pop() ?? null,
      createdAt: f['System.CreatedDate'],
      updatedAt: f['System.ChangedDate'],
    };
  };
  /** The states a work item type allows, as { name, category }. */
  async function typeStates(t, type) {
    const out = await invoke(t, 'wit', 'workItemTypeStates', { type }, { version: '7.1-preview' }).catch(() => null);
    return out?.value ?? [];
  }

  // ---- pull requests -------------------------------------------------------
  const prShow = (t, n) => json(['repos', 'pr', 'show', '--id', num(n), ...org(t)]);
  async function prOf(t, n) {
    const p = await prShow(t, n);
    if (p?.repository?.name?.toLowerCase() !== t.repo.toLowerCase() || p.repository.project?.name?.toLowerCase() !== t.project.toLowerCase()) throw new HttpError(404, `Pull request #${n} was not found in ${adoRepoId(t)}`);
    return p;
  }
  const policies = (t, n) => json(['repos', 'pr', 'policy', 'list', '--id', num(n), ...org(t)]).then((v) => v ?? []);
  const prItem = (t, p) => ({
    repo: adoRepoId(t),
    kind: 'pr',
    number: p.pullRequestId,
    title: p.title,
    url: adoPrUrl(t, p.pullRequestId),
    state: prState(p.status),
    author: name(p.createdBy),
    labels: labels((p.labels ?? []).map((l) => l.name)),
    comments: 0, // the list has no comment count; the detail shows the threads
    milestone: null,
    createdAt: p.creationDate,
    updatedAt: p.closedDate ?? p.creationDate,
    draft: !!p.isDraft,
    review: reviewOf(p.reviewers),
    mergeable: mergeable(p.mergeStatus),
    checks: 'none',
    branch: branch(p.sourceRefName),
    base: branch(p.targetRefName),
  });

  /** Pull request threads, general ones as timeline comments and file threads as review threads. */
  function threadViews(threads) {
    const timeline = [];
    const files = [];
    for (const th of threads?.value ?? []) {
      if (th.isDeleted) continue;
      const cs = (th.comments ?? []).filter((c) => c.commentType !== 'system' && !c.isDeleted);
      if (!cs.length) continue;
      const ctx = th.threadContext;
      if (ctx?.filePath) {
        files.push({
          resolved: ['fixed', 'closed', 'wontFix', 'byDesign'].includes(th.status),
          outdated: false,
          path: ctx.filePath.replace(/^\//, ''),
          line: ctx.rightFileStart?.line ?? ctx.leftFileStart?.line ?? null,
          comments: cs.map((c) => ({ at: c.publishedDate, who: name(c.author), body: c.content ?? '' })),
        });
      } else {
        for (const c of cs) timeline.push({ type: 'comment', at: c.publishedDate, who: name(c.author), body: c.content ?? '' });
      }
    }
    return { timeline, files };
  }

  // ---- pipelines -----------------------------------------------------------
  const defIds = new Map(); // `org/project/repo|workflow` -> definition id; found by scanning every definition, so kept
  async function findDefinition(t, { workflow, pipeline }) {
    if (pipeline !== undefined) {
      const id = /^\d+$/.test(String(pipeline)) ? ['--id', String(pipeline)] : ['--name', String(pipeline)];
      return json(['pipelines', 'show', ...id, ...scope(t)]);
    }
    const key = `${t.org}/${t.project}/${t.repo}|${workflow.toLowerCase()}`;
    if (defIds.has(key)) {
      const full = await json(['pipelines', 'show', '--id', String(defIds.get(key)), ...scope(t)]).catch(() => null);
      if (full?.process?.yamlFilename?.replace(/^\//, '').toLowerCase() === workflow.toLowerCase()) return full;
      defIds.delete(key);
    }
    const defs = (await json(['pipelines', 'list', '--repository', t.repo, '--repository-type', 'tfsgit', ...scope(t)])) ?? [];
    for (const d of defs) {
      const full = await json(['pipelines', 'show', '--id', String(d.id), ...scope(t)]);
      if (full?.process?.yamlFilename?.replace(/^\//, '').toLowerCase() === workflow.toLowerCase()) {
        defIds.set(key, full.id);
        return full;
      }
    }
    return null;
  }
  const failures = new Map(); // build id -> failure detail; a finished run never changes
  async function failureOf(t, buildId) {
    if (failures.has(buildId)) return failures.get(buildId);
    const detail = { job: null, step: null, annotations: [], lines: [] };
    try {
      const recs = (await invoke(t, 'build', 'timeline', { buildId: String(buildId) }))?.records ?? [];
      const byId = new Map(recs.map((r) => [r.id, r]));
      const bad = (r) => r.result === 'failed' || r.result === 'canceled';
      const hit = recs.find((r) => r.type === 'Task' && bad(r)) ?? recs.find((r) => r.type === 'Job' && bad(r)) ?? recs.find(bad);
      if (hit) {
        let up = hit;
        const chain = {};
        while (up) {
          chain[up.type] ??= up.name;
          up = byId.get(up.parentId);
        }
        detail.job = chain.Stage ?? chain.Job ?? chain.Phase ?? null;
        detail.step = hit.type === 'Task' ? hit.name : null;
        detail.annotations = (hit.issues ?? []).filter((i) => i.type === 'error' && i.message).map((i) => clip(i.message.trim(), 400)).slice(0, 3);
      }
    } catch { /* the row still shows the failed result and its link */ }
    failures.set(buildId, detail);
    return detail;
  }

  return {
    id: 'azure',
    name: 'Azure DevOps',
    issueNoun: 'work item',

    /** "org/project/repo" for an Azure DevOps remote URL, else null. */
    parseRemote(url) {
      const r = adoRemote(url);
      return r ? adoRepoId(r) : null;
    },

    /** Work items belong to a project; Radar lists a project's work items under one of its repositories. */
    scope(repo) {
      const t = adoRepoParts(repo);
      return t ? `${t.org}/${t.project}` : repo;
    },

    // ponytail: the newest 100 pull requests and work items changed in the last `workItemDays` (default 14) per project; list policy status for the 40 newest active PRs only.
    list(repo, { issues = true } = {}) {
      return guarded(async () => {
        const t = parts(repo);
        const days = Number((await settings(t)).workItemDays) || DEFAULT_DAYS;
        const [prs, wis] = await Promise.all([
          json(['repos', 'pr', 'list', '--repository', t.repo, '--status', 'all', '--top', String(PR_CAP), ...scope(t)]).then((v) => v ?? []),
          issues ? wiQuery(t, days) : [],
        ]);
        const items = prs.map((p) => prItem(t, p));
        const active = items.filter((i) => i.state === 'open').slice(0, POLICY_CAP);
        for (let i = 0; i < active.length; i += POLICY_PARALLEL) {
          await Promise.all(active.slice(i, i + POLICY_PARALLEL).map(async (it) => { it.checks = checksOf(await policies(t, it.number)); }));
        }
        const work = wis.slice(0, 100).map((w) => wiItem(t, w));
        const tags = new Map();
        for (const it of [...items, ...work]) for (const l of it.labels) tags.set(l.name, l);
        return { repo, canWrite: true, labels: [...tags.values()].sort((a, b) => a.name.localeCompare(b.name)), items: [...work, ...items] };
      });
    },

    detail(repo, kind, number) {
      return guarded(async () => {
        const t = parts(repo);
        if (kind !== 'pr') {
          const [w, comments] = await Promise.all([workItem(t, number), invoke(t, 'wit', 'comments', { workItemId: num(number) }, { version: '7.1-preview' }).catch(() => null)]);
          const f = w.fields;
          return {
            ...wiItem(t, w),
            body: htmlText(f['System.Description'] ?? f['Microsoft.VSTS.TCM.ReproSteps']),
            assignees: f['System.AssignedTo'] ? [name(f['System.AssignedTo'])] : [],
            timeline: (comments?.comments ?? []).filter((c) => !c.isDeleted).map((c) => ({ type: 'comment', at: c.createdDate, who: name(c.createdBy), body: htmlText(c.text) })).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
          };
        }
        const [p, threads, evals] = await Promise.all([
          prOf(t, number),
          invoke(t, 'git', 'pullRequestThreads', { repositoryId: t.repo, pullRequestId: num(number) }),
          policies(t, number),
        ]);
        const { timeline, files } = threadViews(threads);
        return {
          ...prItem(t, p),
          checks: checksOf(evals),
          body: p.description ?? '',
          assignees: [],
          updatedAt: [p.closedDate, p.creationDate, ...(threads?.value ?? []).map((x) => x.lastUpdatedDate)].filter(Boolean).sort().pop(),
          head: p.lastMergeSourceCommit?.commitId ?? null,
          checkRuns: policyRuns(evals),
          reviewers: (p.reviewers ?? []).map((r) => ({ name: name(r), vote: r.vote ?? 0, verdict: r.hasDeclined ? 'declined' : (VOTES[r.vote ?? 0] ?? 'no vote'), required: !!r.isRequired, group: !!r.isContainer })),
          threads: files,
          timeline: timeline.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
        };
      });
    },

    /** A new work item; its type is the project's configured one, else the first of Issue, User Story, Product Backlog Item the process offers. */
    createIssue(repo, { title, body = '', labels: tags = [] }) {
      return guarded(async () => {
        const t = parts(repo);
        if (typeof title !== 'string' || !title.trim() || title.length > 255) throw new HttpError(400, 'a work item needs a title of 1-255 characters');
        if (typeof body !== 'string' || body.length > 65_000) throw new HttpError(400, 'the description must be text of at most 65000 characters');
        if (!Array.isArray(tags) || !tags.every((l) => typeof l === 'string' && LABEL_OK.test(l))) throw new HttpError(400, 'tags must be a list of tag names');
        let type = (await settings(t)).workItemType;
        if (!type) {
          const offered = ((await invoke(t, 'wit', 'workItemTypes', {}))?.value ?? []).map((x) => x.name);
          type = TYPE_PREFERENCE.find((x) => offered.includes(x));
          if (!type) throw new HttpError(400, `${t.project} offers none of ${TYPE_PREFERENCE.join(', ')}; set "workItemType" for "${t.org}/${t.project}" in config/deck-ado.json`);
        }
        const args = ['boards', 'work-item', 'create', '--type', type, '--title', title.trim(), ...scope(t)];
        if (body.trim()) args.push('--description', body);
        if (tags.length) args.push('--fields', `System.Tags=${tags.join('; ')}`);
        const w = await json(args);
        if (!w?.id) throw new HttpError(502, 'Azure DevOps did not report the new work item');
        return { ok: true, repo, kind: 'issue', number: w.id, url: adoWorkItemUrl(t, w.id) };
      });
    },

    /** One triage or pull request action. An action Azure DevOps cannot do for the item is a 400 with the reason. */
    act(repo, kind, number, action, args = {}) {
      return guarded(async () => {
        const t = parts(repo);
        const n = num(number);
        const pr = kind === 'pr';
        switch (action) {
          case 'label': {
            for (const k of ['add', 'remove']) {
              const v = args[k] ?? [];
              if (!Array.isArray(v) || !v.every((l) => typeof l === 'string')) throw new HttpError(400, `label ${k} must be a list of tag names`);
            }
            const add = (args.add ?? []).filter((l) => LABEL_OK.test(l));
            const remove = (args.remove ?? []).filter((l) => LABEL_OK.test(l));
            if (!add.length && !remove.length) throw new HttpError(400, 'choose a tag to add or remove');
            if (pr) {
              await prOf(t, number);
              const route = { repositoryId: t.repo, pullRequestId: n };
              for (const l of add) await invoke(t, 'git', 'pullRequestLabels', route, { method: 'POST', body: { name: l } });
              for (const l of remove) await invoke(t, 'git', 'pullRequestLabels', { ...route, labelIdOrName: l }, { method: 'DELETE' });
            } else {
              const cur = tagList((await workItem(t, number)).fields['System.Tags']);
              const next = [...cur.filter((l) => !remove.some((r) => r.toLowerCase() === l.toLowerCase())), ...add.filter((l) => !cur.some((c) => c.toLowerCase() === l.toLowerCase()))];
              await json(['boards', 'work-item', 'update', '--id', n, '--fields', `System.Tags=${next.join('; ')}`, ...org(t)]);
            }
            return { ok: true };
          }
          case 'close':
          case 'reopen': {
            const closing = action === 'close';
            if (pr) {
              const p = await prOf(t, number);
              if (p.status === 'completed') throw new HttpError(400, `Pull request #${n} is already completed, so it cannot be ${closing ? 'abandoned' : 'reopened'}.`);
              if (closing === (p.status === 'abandoned')) throw new HttpError(400, `Pull request #${n} is already ${closing ? 'abandoned' : 'active'}.`);
              await json(['repos', 'pr', 'update', '--id', n, '--status', closing ? 'abandoned' : 'active', ...org(t)]);
              return { ok: true };
            }
            const w = await workItem(t, number);
            const states = await typeStates(t, w.fields['System.WorkItemType']);
            const cur = states.find((s) => s.name.toLowerCase() === String(w.fields['System.State']).toLowerCase());
            const isClosed = cur ? ['Completed', 'Removed'].includes(cur.category) : CLOSED_STATES.has(String(w.fields['System.State']).toLowerCase());
            if (closing === isClosed) throw new HttpError(400, `Work item #${n} is already ${closing ? 'closed' : 'open'}.`);
            const target = closing ? states.find((s) => s.category === 'Completed') : (states.find((s) => s.category === 'InProgress') ?? states.find((s) => s.category === 'Proposed'));
            if (!target) throw new HttpError(400, `Could not tell which state ${w.fields['System.WorkItemType']} work items ${closing ? 'close' : 'reopen'} into.`);
            await json(['boards', 'work-item', 'update', '--id', n, '--state', target.name, ...org(t)]);
            return { ok: true };
          }
          case 'comment': {
            const body = typeof args.body === 'string' ? args.body.trim() : '';
            if (!body || body.length > 20_000) throw new HttpError(400, 'a comment must be 1-20000 characters');
            if (pr) {
              await prOf(t, number);
              await invoke(t, 'git', 'pullRequestThreads', { repositoryId: t.repo, pullRequestId: n }, { method: 'POST', body: { comments: [{ parentCommentId: 0, content: body, commentType: 'text' }], status: 'active' } });
            } else {
              await workItem(t, number);
              await json(['boards', 'work-item', 'update', '--id', n, '--discussion', body, ...org(t)]);
            }
            return { ok: true };
          }
          case 'approve':
            if (!pr) throw new HttpError(400, 'only a pull request can be approved');
            await prOf(t, number);
            await json(['repos', 'pr', 'set-vote', '--id', n, '--vote', 'approve', ...org(t)]);
            return { ok: true };
          case 'rerun': {
            if (!pr) throw new HttpError(400, 'only a pull request has checks');
            await prOf(t, number);
            const failed = (await policies(t, number)).filter((e) => CHECK_POLICIES.has(e.configuration?.type?.id) && e.configuration?.isEnabled !== false && (e.status === 'rejected' || e.status === 'broken'));
            if (!failed.length) throw new HttpError(409, 'There is no failed check run on the latest commit to re-run.');
            for (const e of failed) await json(['repos', 'pr', 'policy', 'queue', '--id', n, '--evaluation-id', e.evaluationId, ...org(t)]);
            return { ok: true, rerun: failed.length };
          }
          default:
            throw new HttpError(400, 'unknown action');
        }
      });
    },

    /**
     * The build board's row for one watched pipeline: { repo, workflow, pipeline? } where `workflow` is an
     * azure-pipelines*.yml file name or `pipeline` a definition name or id. Same row shape as a GitHub workflow's.
     */
    async pipelineRow({ repo, workflow, pipeline }) {
      const base = { repo, workflow: workflow ?? String(pipeline) };
      try {
        const t = parts(repo);
        const def = await findDefinition(t, { workflow, pipeline });
        if (!def) return { ...base, state: 'error', error: `No Azure DevOps pipeline is defined from ${workflow ?? pipeline} in ${t.project}.` };
        const runs = (await json(['pipelines', 'runs', 'list', '--pipeline-ids', String(def.id), '--top', '5', ...scope(t)])) ?? [];
        const latest = runs[0];
        if (!latest) return { ...base, state: 'none' };
        const link = (r) => `${adoOrgUrl(t.org)}/${encodeURIComponent(t.project)}/_build/results?buildId=${r.id}`;
        const settled = latest.status === 'completed' ? latest : runs.find((r) => r.status === 'completed');
        const state = latest.status !== 'completed' ? 'running' : latest.result === 'succeeded' ? 'success' : ['failed', 'canceled'].includes(latest.result) ? 'failure' : 'other';
        return {
          ...base,
          state,
          name: def.name,
          result: latest.result ?? latest.status,
          at: latest.finishTime ?? latest.startTime ?? latest.queueTime,
          title: latest.triggerInfo?.['ci.message']?.split('\n')[0] ?? latest.buildNumber,
          branch: branch(latest.sourceBranch),
          event: latest.reason,
          actor: name(latest.requestedFor),
          url: link(latest),
          previous: state === 'running' && settled ? { result: settled.result, url: link(settled) } : null,
          failure: state === 'failure' ? await failureOf(t, latest.id) : null,
        };
      } catch (e) {
        const err = e instanceof HttpError ? e : azFail(e);
        return { ...base, state: 'error', error: clip(err.message, 300) };
      }
    },
  };
}
