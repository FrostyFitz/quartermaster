// Azure DevOps remote and item-URL parsing, shared by the provider, Radar and the records.
// Pure functions only. An ADO repository is named `org/project/repo` (three parts); a GitHub one is `owner/name`.

const ORG = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// A project or repository name: no slash, no control characters, no leading dash (it is passed to `az` as a value).
const NAME = /^[^/\\\x00-\x1f-][^/\\\x00-\x1f]{0,127}$/;

const REMOTES = [
  /^https?:\/\/(?:[^@/]+@)?dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/]+?)(?:\.git)?\/?$/i,
  /^https?:\/\/(?:[^@/]+@)?([^./]+)\.visualstudio\.com\/(?:DefaultCollection\/)?([^/]+)\/_git\/([^/]+?)(?:\.git)?\/?$/i,
  /^(?:ssh:\/\/)?(?:[^@/]+@)?(?:ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com)[:/]v3\/([^/]+)\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i,
];
const ITEMS = [
  /^https?:\/\/(?:[^@/]+@)?dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/]+)\/pullrequest\/(\d+)\/?(?:[?#].*)?$/i,
  /^https?:\/\/(?:[^@/]+@)?([^./]+)\.visualstudio\.com\/(?:DefaultCollection\/)?([^/]+)\/_git\/([^/]+)\/pullrequest\/(\d+)\/?(?:[?#].*)?$/i,
  /^https?:\/\/(?:[^@/]+@)?dev\.azure\.com\/([^/]+)\/([^/]+)\/_workitems\/edit\/(\d+)\/?(?:[?#].*)?$/i,
  /^https?:\/\/(?:[^@/]+@)?([^./]+)\.visualstudio\.com\/(?:DefaultCollection\/)?([^/]+)\/_workitems\/edit\/(\d+)\/?(?:[?#].*)?$/i,
];
/** Every ADO pull request or work item URL in a text, in either host spelling. */
export const ADO_REF = /https:\/\/(?:dev\.azure\.com\/[^\s/]+|[^\s/.]+\.visualstudio\.com(?:\/DefaultCollection)?)\/[^\s/]+\/(?:_git\/[^\s/]+\/pullrequest|_workitems\/edit)\/\d+/gi;

const dec = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
const enc = encodeURIComponent;

/** { org, project, repo } for an Azure DevOps remote URL (https, ssh or legacy visualstudio.com), else null. */
export function adoRemote(url) {
  for (const re of REMOTES) {
    const m = re.exec(String(url ?? '').trim());
    if (!m) continue;
    const [org, project, repo] = [dec(m[1]), dec(m[2]), dec(m[3])];
    if (ORG.test(org) && NAME.test(project) && NAME.test(repo)) return { org, project, repo };
  }
  return null;
}

/** The Radar name of an ADO repository. */
export const adoRepoId = ({ org, project, repo }) => `${org}/${project}/${repo}`;

/** { org, project, repo, name } from a Radar repository name of three parts, else null. */
export function adoRepoParts(id) {
  const p = String(id ?? '').split('/');
  if (p.length !== 3 || !ORG.test(p[0]) || !NAME.test(p[1]) || !NAME.test(p[2])) return null;
  return { org: p[0], project: p[1], repo: p[2] };
}

export const adoOrgUrl = (org) => `https://dev.azure.com/${enc(org)}`;
export const adoPrUrl = ({ org, project, repo }, n) => `${adoOrgUrl(org)}/${enc(project)}/_git/${enc(repo)}/pullrequest/${n}`;
export const adoWorkItemUrl = ({ org, project }, n) => `${adoOrgUrl(org)}/${enc(project)}/_workitems/edit/${n}`;

/**
 * An ADO pull request or work item URL as { kind, number, org, project, repo? }.
 * `repo` is absent for a work item: it belongs to a project, not a repository.
 */
export function adoItem(url) {
  const s = String(url ?? '').trim();
  for (const [i, re] of ITEMS.entries()) {
    const m = re.exec(s);
    if (!m) continue;
    const pr = i < 2;
    return { kind: pr ? 'pr' : 'issue', org: dec(m[1]), project: dec(m[2]), ...(pr && { repo: dec(m[3]) }), number: Number(m[pr ? 4 : 3]) };
  }
  return null;
}

/** The dev.azure.com spelling of an ADO item URL, so the same item is always one string; anything else comes back unchanged. */
export function canonicalAdoUrl(url) {
  const it = adoItem(url);
  if (!it) return url;
  return it.kind === 'pr' ? adoPrUrl(it, it.number) : adoWorkItemUrl(it, it.number);
}
