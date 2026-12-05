// Claude subscription usage for the nav rail, from the installed quota-axi CLI.
// The deck never reads credential files: quota-axi owns that. One read is shared and
// kept for CACHE_MS so page loads and several open tabs make at most one vendor read.
// A failed read is reported as unavailable, never guessed from an older reading.
import { run } from './records.mjs';

const CACHE_MS = 5 * 60_000;

/** The windows the rail shows: percent used and reset time, from one quota-axi claude reading. */
export function shapeQuota(out) {
  const p = JSON.parse(out).providers?.find((x) => x.provider === 'claude');
  const windows = (p?.windows ?? [])
    .filter((w) => Number.isFinite(w.percentRemaining))
    .map((w) => ({ id: w.id, label: w.label ?? w.id, kind: w.kind ?? null, percentUsed: Math.min(100, Math.max(0, Math.round(100 - w.percentRemaining))), resetsAt: w.resetsAt ?? null }));
  if (!p || !windows.length) return { available: false };
  return { available: true, plan: p.plan ?? null, refreshedAt: p.state?.refreshedAt ?? null, windows };
}

export function createQuota({ exec = run, env = {} } = {}) {
  let cached = null;
  let at = 0;
  let inflight = null;
  async function read() {
    inflight ??= exec('quota-axi', ['--provider', 'claude', '--json', '--max-age', '5m'], { env, timeout: 30_000 })
      .then(shapeQuota)
      .catch(() => ({ available: false }))
      .then((q) => { cached = q; at = Date.now(); return q; })
      .finally(() => { inflight = null; });
    return inflight;
  }
  return { get: async () => (cached && Date.now() - at < CACHE_MS ? cached : read()) };
}
