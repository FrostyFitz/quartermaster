import type { RadarItem, RadarRepo } from '../../lib/types';

export interface Filters {
  repo: string;
  kind: 'all' | 'issue' | 'pr';
  state: 'open' | 'closed' | 'merged' | 'all';
  labels: string[];
  author: string;
  milestone: string;
  age: 'any' | '1' | '7' | '30';
  q: string;
  ready: boolean;
}

export const DEFAULTS: Filters = { repo: '', kind: 'all', state: 'open', labels: [], author: '', milestone: '', age: 'any', q: '', ready: false };
/** The milestone filter's value for items that have none. */
export const NO_MILESTONE = '-';
const pick = <T extends string>(v: string | null, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);

/** Filters live in the address, so a filtered view can be shared and survives a reload. */
export function parseFilters(p: URLSearchParams): Filters {
  return {
    repo: p.get('repo') ?? '',
    kind: pick(p.get('kind'), ['all', 'issue', 'pr'], 'all'),
    state: pick(p.get('state'), ['open', 'closed', 'merged', 'all'], 'open'),
    labels: p.getAll('label'),
    author: p.get('author') ?? '',
    milestone: p.get('milestone') ?? '',
    age: pick(p.get('age'), ['any', '1', '7', '30'], 'any'),
    q: p.get('q') ?? '',
    ready: p.get('ready') === '1',
  };
}

export function writeFilters(p: URLSearchParams, f: Filters): URLSearchParams {
  for (const k of ['repo', 'kind', 'state', 'label', 'author', 'milestone', 'age', 'q', 'ready']) p.delete(k);
  if (f.repo) p.set('repo', f.repo);
  if (f.kind !== DEFAULTS.kind) p.set('kind', f.kind);
  if (f.state !== DEFAULTS.state) p.set('state', f.state);
  f.labels.forEach((l) => p.append('label', l));
  if (f.author) p.set('author', f.author);
  if (f.milestone) p.set('milestone', f.milestone);
  if (f.age !== 'any') p.set('age', f.age);
  if (f.q) p.set('q', f.q);
  if (f.ready) p.set('ready', '1');
  return p;
}

/** How many filters differ from the defaults (the search box and the open/all choice included). */
export function activeCount(f: Filters): number {
  return [f.repo, f.kind !== 'all', f.state !== 'open', f.labels.length, f.author, f.milestone, f.age !== 'any', f.q.trim(), f.ready].filter(Boolean).length;
}

/** An item's address in the page URL. An Azure DevOps work item shares numbers with pull requests, so it is `#wi<n>`. */
export const itemKey = (i: Pick<RadarItem, 'repo' | 'number' | 'kind' | 'forge'>) => `${i.repo}#${i.forge === 'azure' && i.kind === 'issue' ? 'wi' : ''}${i.number}`;

/** The address of an item just created, which carries no forge of its own: its repository's forge decides the `wi` prefix. */
export const createdKey = (i: Pick<RadarItem, 'repo' | 'number' | 'kind'>, repos: Pick<RadarRepo, 'repo' | 'forge'>[]) => itemKey({ ...i, forge: repos.find((r) => r.repo === i.repo)?.forge });

export function applyFilters(items: RadarItem[], f: Filters, now = Date.now()): RadarItem[] {
  const q = f.q.trim().toLowerCase();
  const since = f.age === 'any' ? 0 : now - Number(f.age) * 86_400_000;
  return items
    .filter((i) => (!f.repo || i.repo === f.repo) && (f.kind === 'all' || i.kind === f.kind) && (f.state === 'all' || i.state === f.state))
    .filter((i) => f.labels.every((l) => i.labels.some((x) => x.name === l)) && (!f.author || i.author === f.author) && (!f.milestone || (f.milestone === NO_MILESTONE ? !i.milestone : i.milestone === f.milestone)) && (!f.ready || i.ready))
    .filter((i) => Date.parse(i.updatedAt) >= since)
    .filter((i) => !q || `${i.title} #${i.number} ${i.author ?? ''} ${i.repo} ${i.labels.map((l) => l.name).join(' ')} ${i.milestone ?? ''}`.toLowerCase().includes(q))
    .sort((a, b) => Number(b.ready) - Number(a.ready) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}
