import { useResource } from '../lib/api';

interface Quota {
  available: boolean;
  plan?: string | null;
  windows?: { id: string; label: string; percentUsed: number; resetsAt: string | null }[];
}

/** "in 3h", "in 2d", or the date: when a window resets. */
function resets(at: string | null): string {
  const ms = at ? Date.parse(at) - Date.now() : NaN;
  if (Number.isNaN(ms)) return '';
  if (ms <= 0) return 'resets now';
  const h = Math.round(ms / 3_600_000);
  return h < 1 ? `resets in ${Math.max(1, Math.round(ms / 60_000))}m` : h < 48 ? `resets in ${h}h` : `resets in ${Math.round(h / 24)}d`;
}

/** Claude plan windows as percent used and reset time, in the side bar. Says "unavailable" rather than guess. */
export function QuotaPanel() {
  const { data, loading } = useResource<Quota>('/api/quota', 300_000);
  return (
    <section aria-label="Claude usage" className="mx-2.5 mb-3 shrink-0 rounded-lg border border-border bg-card p-2.5 text-[12px] text-muted">
      <div className="mb-1.5 font-semibold uppercase tracking-wider">Claude usage{data?.plan ? ` · ${data.plan}` : ''}</div>
      {!data?.available ? (
        <p>{loading ? 'Reading…' : 'Usage unavailable'}</p>
      ) : (
        <ul className="space-y-2">
          {data.windows?.map((w) => (
            <li key={w.id}>
              <div className="flex justify-between gap-2 text-text"><span className="truncate">{w.label}</span><span className="tabular-nums">{w.percentUsed}% used</span></div>
              <div role="progressbar" aria-label={`${w.label} used`} aria-valuenow={w.percentUsed} aria-valuemin={0} aria-valuemax={100} className="my-1 h-1.5 overflow-hidden rounded-full bg-bg-hover">
                <div className={w.percentUsed >= 90 ? 'h-full bg-danger-text' : 'h-full bg-accent'} style={{ width: `${w.percentUsed}%` }} />
              </div>
              <div>{resets(w.resetsAt)}</div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
