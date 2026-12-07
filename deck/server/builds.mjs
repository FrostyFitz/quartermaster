// Build board: one row per watched release pipeline (a GitHub Actions workflow or an Azure
// DevOps pipeline), green or red with the reason. Read-only. It reuses Radar's repository list
// and the `gh` and `az` access of the deck's own user, so there is no second client and no token.
// Watched list: config/deck-builds.json ({"workflows":[{"repo":"owner/name","workflow":"file.yml"}]})
// in the home; an Azure DevOps entry names its repo as org/project/repo and gives either a
// "pipeline" (definition name or id) or a "workflow" (the azure-pipelines*.yml file it runs).
// When that file is absent, release/deploy-looking workflows (GitHub) and azure-pipelines*.yml
// files (Azure DevOps) in the registered projects' own clones are watched instead.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpError, run } from './records.mjs';
import { createAzure } from './azure.mjs';
import { adoRepoParts } from './forge-urls.mjs';

const TTL_MS = 60_000;
const LOOKS_LIKE_RELEASE = /release|deploy|publish|build/i;
const REPO = /^[\w.-]+\/[\w.-]+$/;
const WORKFLOW = /^[\w.-]+\.ya?ml$/;
const ADO_PIPELINE_FILE = /^azure-pipelines[\w.-]*\.ya?ml$/i;
const BAD = new Set(['failure', 'timed_out', 'startup_failure', 'cancelled', 'action_required']);

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** Error-looking lines from a failed-step log, without the job/step/timestamp prefix. */
export function errorLines(log, max = 6) {
  const out = [];
  for (const raw of String(log).split('\n')) {
    const line = raw.replace(/^[^\t]*\t[^\t]*\t/, '').replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s*/, '').trim();
    if (/error|failed|fatal|exception|cannot|not found/i.test(line) && !/^##\[(group|endgroup)\]/.test(line)) out.push(clip(line, 300));
    if (out.length === max) break;
  }
  return out;
}

export function createBuilds({ home, radar, selfDir, exec = run, env = {}, now = Date.now }) {
  const azure = createAzure({ exec, env, home });
  const gh = (args, opts = {}) => exec('gh', args, { env, timeout: 45_000, ...opts });
  const api = async (path) => JSON.parse(await gh(['api', path]));
  const failures = new Map(); // run id -> failure detail; a finished run never changes

  async function localWorkflows(project, ado) {
    const clone = project === 'quartermaster' ? selfDir : join(home, 'projects', project);
    try {
      return ado
        ? (await readdir(clone)).filter((f) => ADO_PIPELINE_FILE.test(f)).sort()
        : (await readdir(join(clone, '.github', 'workflows'))).filter((f) => WORKFLOW.test(f)).sort();
    } catch {
      return [];
    }
  }

  /** { source, watched, unwatched }: the configured list, else the release-looking workflows found locally. */
  async function plan() {
    let configured = null;
    try {
      configured = JSON.parse(await readFile(join(home, 'config', 'deck-builds.json'), 'utf8')).workflows;
    } catch (e) {
      if (e.code !== 'ENOENT') throw new HttpError(500, `config/deck-builds.json is not valid: ${e.message}`);
    }
    const watched = [];
    const unwatched = [];
    const seen = new Set();
    if (Array.isArray(configured)) {
      for (const w of configured) {
        const ado = adoRepoParts(w?.repo);
        const pipeline = typeof w?.pipeline === 'string' || Number.isInteger(w?.pipeline) ? String(w.pipeline) : null;
        if (ado ? !(pipeline || WORKFLOW.test(w.workflow ?? '')) : !REPO.test(w?.repo ?? '') || !WORKFLOW.test(w?.workflow ?? '')) {
          throw new HttpError(500, 'config/deck-builds.json: each workflow needs "repo" (owner/name, or org/project/repo for Azure DevOps) and "workflow" (a .yml file name); an Azure DevOps entry may name a "pipeline" instead');
        }
        watched.push(pipeline ? { repo: w.repo, pipeline } : { repo: w.repo, workflow: w.workflow });
        seen.add(`${w.repo}/${pipeline ?? w.workflow}`);
      }
    }
    for (const r of await radar.repos()) {
      for (const f of await localWorkflows(r.project, !!adoRepoParts(r.repo))) {
        if (seen.has(`${r.repo}/${f}`)) continue;
        (!configured && LOOKS_LIKE_RELEASE.test(f) ? watched : unwatched).push({ repo: r.repo, workflow: f });
      }
    }
    return { source: configured ? 'config' : 'default', watched, unwatched };
  }

  async function failureOf(repo, runId) {
    if (failures.has(runId)) return failures.get(runId);
    const detail = { job: null, step: null, annotations: [], lines: [] };
    try {
      const { jobs } = await api(`repos/${repo}/actions/runs/${runId}/jobs?per_page=100`);
      const job = jobs.find((j) => BAD.has(j.conclusion));
      if (job) {
        detail.job = job.name;
        detail.step = job.steps?.find((s) => BAD.has(s.conclusion))?.name ?? null;
        const notes = await api(`repos/${repo}/check-runs/${job.id}/annotations`).catch(() => []);
        // The runner's own message ("The self-hosted runner lost communication...") is the real reason; "exit code 1" alone says nothing.
        detail.annotations = notes.filter((n) => n.annotation_level === 'failure' && n.message).map((n) => clip(n.message.trim(), 400)).slice(0, 3);
        const log = await gh(['run', 'view', String(runId), '-R', repo, '--log-failed'], { timeout: 60_000 }).catch(() => '');
        detail.lines = errorLines(log);
      }
    } catch { /* the row still shows the failed result and its link */ }
    failures.set(runId, detail);
    return detail;
  }

  async function row({ repo, workflow, pipeline }) {
    if (adoRepoParts(repo)) return azure.pipelineRow({ repo, workflow, pipeline });
    const base = { repo, workflow };
    try {
      const { workflow_runs: runs } = await api(`repos/${repo}/actions/workflows/${workflow}/runs?per_page=5`);
      const latest = runs[0];
      if (!latest) return { ...base, state: 'none' };
      const settled = latest.status === 'completed' ? latest : runs.find((r) => r.status === 'completed');
      const state = latest.status !== 'completed' ? 'running' : latest.conclusion === 'success' ? 'success' : BAD.has(latest.conclusion) ? 'failure' : 'other';
      return {
        ...base,
        state,
        name: latest.name,
        result: latest.conclusion ?? latest.status,
        at: latest.updated_at ?? latest.created_at,
        title: latest.display_title,
        branch: latest.head_branch,
        event: latest.event,
        actor: latest.triggering_actor?.login ?? latest.actor?.login ?? null,
        url: latest.html_url,
        previous: state === 'running' && settled ? { result: settled.conclusion, url: settled.html_url } : null,
        failure: state === 'failure' ? await failureOf(repo, latest.id) : null,
      };
    } catch (e) {
      return { ...base, state: 'error', error: clip(e.message, 300) };
    }
  }

  let cache = null;
  let inflight = null;
  async function get({ refresh = false } = {}) {
    if (cache && !refresh && now() - cache.at < TTL_MS) return cache.data;
    inflight ??= (async () => {
      const p = await plan();
      const rows = await Promise.all(p.watched.map(row));
      const rank = { failure: 0, error: 1, running: 2, other: 3, none: 4, success: 5 };
      rows.sort((a, b) => rank[a.state] - rank[b.state] || a.repo.localeCompare(b.repo) || a.workflow.localeCompare(b.workflow));
      cache = { at: now(), data: { generatedAt: new Date(now()).toISOString(), source: p.source, rows, unwatched: p.unwatched } };
      return cache.data;
    })().finally(() => { inflight = null; });
    return inflight;
  }
  return { get };
}
