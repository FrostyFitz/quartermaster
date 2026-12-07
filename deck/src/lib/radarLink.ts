import { deckPaths } from './paths';

export interface ItemRef {
  /** The Radar repository name; for an Azure DevOps work item only its `org/project/` prefix is known. */
  repo: string;
  scope: boolean;
  kind: 'pr' | 'issue';
  number: number;
  ado: boolean;
}

const GH = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/(pull|issues)\/(\d+)\/?(?:[?#].*)?$/;
const ADO = [
  /^https:\/\/dev\.azure\.com\/([^/]+)\/([^/]+)\/(?:_git\/([^/]+)\/pullrequest|_workitems\/edit)\/(\d+)\/?(?:[?#].*)?$/i,
  /^https:\/\/([^./]+)\.visualstudio\.com\/(?:DefaultCollection\/)?([^/]+)\/(?:_git\/([^/]+)\/pullrequest|_workitems\/edit)\/(\d+)\/?(?:[?#].*)?$/i,
];
const dec = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** The repository, kind and number a GitHub or Azure DevOps pull request, issue or work item URL names. */
export function parseItemUrl(url: string): ItemRef | null {
  const g = GH.exec(url);
  if (g) return { repo: g[1], scope: false, kind: g[2] === 'pull' ? 'pr' : 'issue', number: Number(g[3]), ado: false };
  for (const re of ADO) {
    const m = re.exec(url);
    if (m) return m[3] ? { repo: `${dec(m[1])}/${dec(m[2])}/${dec(m[3])}`, scope: false, kind: 'pr', number: Number(m[4]), ado: true } : { repo: `${dec(m[1])}/${dec(m[2])}/`, scope: true, kind: 'issue', number: Number(m[4]), ado: true };
  }
  return null;
}

/** Radar address for a GitHub or Azure DevOps PR/issue/work item URL in a repo Radar knows; null means keep the forge link. */
export function radarHref(url: string, repos: string[]): string | null {
  const ref = parseItemUrl(url);
  if (!ref) return null;
  // A work item is listed under the first registered repository of its project, the same order Radar lists repositories in.
  const repo = repos.find((r) => (ref.scope ? r.toLowerCase().startsWith(ref.repo.toLowerCase()) : r.toLowerCase() === ref.repo.toLowerCase()));
  return repo ? `${deckPaths.radar}?${new URLSearchParams({ sel: `${repo}#${ref.ado && ref.kind === 'issue' ? 'wi' : ''}${ref.number}` })}` : null;
}
