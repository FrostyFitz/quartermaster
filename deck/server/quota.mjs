// Claude subscription usage for the nav rail, from the installed quota-axi CLI.
// The deck never reads credential files: quota-axi owns that. One read is shared and
// kept for CACHE_MS so page loads and several open tabs make at most one vendor read.
// A failed read is reported as unavailable, never guessed from an older reading.
import { run } from './records.mjs';

const CACHE_MS = 5 * 60_000;

const usd = (n) => (Number.isFinite(n) ? n : null);

/** One window as the rail shows it: percent used and reset time. A credits window also carries its dollars and
 * survives without a percentage (no spend limit); any other window without a percentage is dropped. */
function shapeWindow(w) {
  const percent = Number.isFinite(w.percentRemaining);
  const base = { id: w.id, label: w.label ?? w.id, kind: w.kind ?? null, percentUsed: percent ? Math.min(100, Math.max(0, Math.round(100 - w.percentRemaining))) : null, resetsAt: w.resetsAt ?? null };
  if (w.kind === 'credits' && (percent || Number.isFinite(w.spentUsd))) return [{ ...base, spentUsd: usd(w.spentUsd), limitUsd: usd(w.limitUsd) }];
  return percent ? [base] : [];
}

/** Why a claude entry with nothing to draw has nothing, from quota-axi's own state. */
function reasonOf(state) {
  if (state?.error === 'claude_env_usage_scope_unavailable') return 'plan_limits_unreadable';
  if (state?.status === 'auth_required') return 'signed_out';
  if (state?.status === 'rate_limited') return 'rate_limited';
  return state?.status === 'fresh' ? 'no_limits' : 'error';
}

/** The windows the rail shows from one quota-axi claude reading, or why there are none. */
export function shapeQuota(out) {
  const p = JSON.parse(out).providers?.find((x) => x.provider === 'claude');
  if (!p) return { available: false };
  const windows = (p.windows ?? []).flatMap(shapeWindow);
  if (!windows.length) return { available: false, reason: reasonOf(p.state) };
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
