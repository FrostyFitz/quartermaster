// Team reviews: teammates' open spec pull requests in the home's spec repositories (docs/specs.md "Team reviews").
// GitHub is the shared server: this reads and comments with the viewer's own `gh` login and submits a pull request review
// (approve or request changes). It never merges, closes or edits a pull request: the merge is the owner's spec approval.
import { createGithub } from './github.mjs';
import { HttpError } from './records.mjs';
import { postReviewComment, reviewersOf, threadsOf } from './specs.mjs';

const MAX_COMMENT = 1500;
const BUILT_IN = { architecture: 'Architecture', program: 'Program design' };
const same = (a, b) => (a ?? '').toLowerCase() === (b ?? '').toLowerCase();
const NO_REPO = 'Team reviews need a spec repository, which this home does not have yet. Set one in config/spec-repo (owner/repo), or on a project with specs=owner/repo in data/projects.md; docs/specs.md "Spec repository" has the details.';

export function createTeam({ env, liveEnv = () => env, exec, repos }) {
  const github = createGithub({ exec, env: liveEnv });
  const ttl = Number(env.DECK_SPEC_REVIEW_TTL_MS ?? process.env.DECK_SPEC_REVIEW_TTL_MS ?? 20_000);
  let who = null;
  const viewer = async () => {
    if (!who || Date.now() - who.at > 300_000) who = { at: Date.now(), login: await github.viewer() };
    return who.login;
  };
  const cache = new Map();
  const cached = async (key, make) => {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < ttl) return hit.value;
    const value = await make();
    cache.set(key, { at: Date.now(), value });
    return value;
  };

  // A spec PR in a configured repository, on a spec/ branch, not the viewer's own.
  async function target(repo, number) {
    if (!(await repos()).includes(repo)) throw new HttpError(404, `${repo} is not one of this home's spec repositories`);
    const me = await viewer();
    const d = await github.detail(repo, 'pr', number);
    if (!/^spec\//.test(d.branch ?? '')) throw new HttpError(400, `#${number} in ${repo} is not a spec pull request`);
    if (same(d.author, me)) throw new HttpError(403, 'this is your own spec pull request; review it on your Spec page');
    return { d, me };
  }

  // The spec's folder in the repository, and its files at the PR's head.
  async function load(repo, number, d) {
    return cached(`${repo}#${number}`, async () => {
      const names = await github.prFiles(repo, number);
      const spec = names.find((n) => /^[^/]+\/[^/]+\/spec\.md$/.test(n));
      if (!spec) throw new HttpError(404, 'this pull request holds no spec.md');
      const dir = spec.slice(0, -'/spec.md'.length);
      const [project, taskId] = dir.split('/');
      const at = (f) => github.fileText(repo, `${dir}/${f}`, d.head);
      const [specText, testing, report, layout] = await Promise.all([at('spec.md'), at('testing.md'), at('test-report.md'), at('diagrams.json')]);
      let titles = {};
      let order = [];
      try {
        const j = JSON.parse(layout ?? '{}');
        titles = j.titles ?? {};
        order = j.order ?? [];
      } catch { /* a malformed diagrams.json: built-in names and A-Z order */ }
      const ids = names.filter((n) => n.startsWith(`${dir}/`) && n.endsWith('.svg') && !n.slice(dir.length + 1).includes('/')).map((n) => n.slice(dir.length + 1, -4));
      const rank = (i) => { const o = order.indexOf(i); return o >= 0 ? [0, o] : i === 'architecture' ? [1, 0] : i === 'program' ? [1, 1] : [2, 0]; };
      ids.sort((a, b) => { const [x, y] = [rank(a), rank(b)]; return x[0] - y[0] || x[1] - y[1] || a.localeCompare(b); });
      const toolNames = names.filter((n) => n.startsWith(`${dir}/tool/`)).map((n) => n.slice(dir.length + 1));
      const tool = await Promise.all(toolNames.map(async (path) => ({ path, content: (await at(path)) ?? '' })));
      const drawings = await Promise.all(ids.map(async (id) => ({ id, title: titles[id] ?? BUILT_IN[id] ?? id.replace(/-/g, ' '), svg: (await at(`${id}.svg`)) ?? '' })));
      return { dir, project, taskId, files: { spec: { content: specText ?? '' }, testing: { content: testing ?? '' }, report: report ? { content: report } : null, tool }, drawings };
    });
  }

  return {
    async list() {
      const names = await repos();
      if (!names.length) return { enabled: false, repos: [], viewer: null, items: [], message: NO_REPO };
      let me;
      try {
        me = await viewer();
      } catch (e) {
        return { enabled: true, repos: names, viewer: null, items: [], error: `Cannot tell which GitHub account you are signed in as (${e.message}). Run gh auth login, then refresh.` };
      }
      const items = [];
      const errors = [];
      for (const repo of names) {
        try {
          const { items: all } = await github.list(repo);
          for (const it of all) {
            if (it.kind !== 'pr' || it.state !== 'open' || !/^spec\//.test(it.branch ?? '') || same(it.author, me)) continue;
            const d = await github.detail(repo, 'pr', it.number);
            const spec = (await github.prFiles(repo, it.number).catch(() => [])).find((n) => /^[^/]+\/[^/]+\/spec\.md$/.test(n));
            const [project, taskId] = spec ? spec.split('/') : [];
            items.push({ repo, number: it.number, title: it.title, url: it.url, author: it.author, branch: it.branch, project: project ?? null, taskId: taskId ?? null, updatedAt: it.updatedAt, reviewers: reviewersOf(d) });
          }
        } catch (e) {
          errors.push(`Could not read ${repo} on GitHub: ${e.message}`);
        }
      }
      items.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      return { enabled: true, repos: names, viewer: me, items, errors };
    },

    async get(repo, number) {
      const { d, me } = await target(repo, number);
      const l = await load(repo, number, d);
      const reviewers = reviewersOf(d);
      return {
        repo, number, title: d.title, url: d.url, author: d.author, state: d.state, branch: d.branch, head: d.head, viewer: me,
        project: l.project, taskId: l.taskId, files: l.files, drawings: l.drawings, reviewers,
        myReview: reviewers.find((r) => same(r.who, me))?.verdict ?? null,
        review: { state: d.state === 'merged' ? 'merged' : d.state === 'closed' ? 'closed' : 'open', threads: threadsOf(l.taskId, d, l.files, l.drawings.map((x) => x.id)) },
      };
    },

    async submitReview(repo, number, { event, body } = {}) {
      if (!['approve', 'request-changes'].includes(event)) throw new HttpError(400, 'a review is an approval or a request for changes');
      const text = typeof body === 'string' ? body.trim() : '';
      if (event === 'request-changes' && !text) throw new HttpError(400, 'say what should change before requesting changes');
      if (text.length > MAX_COMMENT) throw new HttpError(400, `the reason must be at most ${MAX_COMMENT} characters`);
      const { d } = await target(repo, number);
      if (d.state !== 'open') throw new HttpError(409, 'only an open pull request can be reviewed; this one is already ' + d.state);
      await github.act(repo, 'pr', number, 'review', { event, body: text });
      cache.clear();
      return { ok: true, event };
    },

    async postComment(repo, number, { body, on } = {}) {
      const text = typeof body === 'string' ? body.trim() : '';
      if (!text) throw new HttpError(400, 'write a comment first; an empty comment is not posted');
      if (text.length > MAX_COMMENT) throw new HttpError(400, `the comment must be at most ${MAX_COMMENT} characters`);
      const { d } = await target(repo, number);
      if (d.state !== 'open') throw new HttpError(409, 'comments go on an open pull request; this one is already ' + d.state);
      const l = await load(repo, number, d);
      await postReviewComment(github, {
        repo, number, dir: l.dir, files: { 'spec.md': l.files.spec.content, 'testing.md': l.files.testing.content, ...Object.fromEntries(l.files.tool.map((f) => [f.path, f.content])) },
        drawings: l.drawings.map((x) => x.id), detail: () => github.detail(repo, 'pr', number),
      }, text, on);
      cache.clear();
      return { ok: true };
    },
  };
}
