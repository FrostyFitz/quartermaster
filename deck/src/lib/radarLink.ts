import { deckPaths } from './paths';

/** Radar address for a GitHub PR/issue URL in a repo Radar knows; null means keep the GitHub link. */
export function radarHref(url: string, repos: string[]): string | null {
  const m = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/(?:pull|issues)\/(\d+)\/?(?:[?#].*)?$/.exec(url);
  if (!m) return null;
  const repo = repos.find((r) => r.toLowerCase() === m[1].toLowerCase());
  return repo ? `${deckPaths.radar}?${new URLSearchParams({ sel: `${repo}#${m[2]}` })}` : null;
}
