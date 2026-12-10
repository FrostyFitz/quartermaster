import { useResource } from '../lib/api';

interface QuotaWindow {
  id: string;
  label: string;
  percentUsed: number | null;
  resetsAt: string | null;
  spentUsd?: number | null;
  limitUsd?: number | null;
}
interface Quota {
  available: boolean;
  reason?: 'signed_out' | 'rate_limited' | 'plan_limits_unreadable' | 'no_limits' | 'error';
  plan?: string | null;
  windows?: QuotaWindow[];
}

const WHY: Record<string, string> = {
  signed_out: 'Sign in to Claude to see usage',
  rate_limited: 'Usage is rate limited, retrying',
  plan_limits_unreadable: "Plan limits can't be read for this login",
  no_limits: 'No plan limits on this account',
};

const usd = (n: number) => `$${n.toFixed(2)}`;

/** "in 3h", "in 2d", or the date: when a window resets. */
function resets(at: string | null): string {
  const ms = at ? Date.parse(at) - Date.now() : NaN;
  if (Number.isNaN(ms)) return '';
  if (ms <= 0) return 'resets now';
  const h = Math.round(ms / 3_600_000);
  return h < 1 ? `resets in ${Math.max(1, Math.round(ms / 60_000))}m` : h < 48 ? `resets in ${h}h` : `resets in ${Math.round(h / 24)}d`;
}

/** The figure for one window: dollars for a credits window, else percent used. */
function figure(w: QuotaWindow): string {
  if (w.spentUsd == null) return `${w.percentUsed}% used`;
  return w.limitUsd != null ? `${usd(w.spentUsd)} of ${usd(w.limitUsd)} spent` : `${usd(w.spentUsd)} spent`;
}

/** What the side bar draws for one reading: plan windows as percent used, credits as dollars, else why there is nothing. */
export function QuotaView({ data, loading }: { data: Quota | null | undefined; loading: boolean }) {
  return (
    <section aria-label="Claude usage" className="mx-2.5 mb-3 shrink-0 rounded-lg border border-border bg-card p-2.5 text-[12px] text-muted">
      <div className="mb-1.5 font-semibold uppercase tracking-wider">Claude usage{data?.plan ? ` · ${data.plan}` : ''}</div>
      {!data?.available ? (
        <p>{loading && !data ? 'Reading…' : (data?.reason && WHY[data.reason]) || 'Usage unavailable'}</p>
      ) : (
        <ul className="space-y-2">
          {data.windows?.map((w) => (
            <li key={w.id}>
              <div className="flex justify-between gap-2 text-text"><span className="truncate">{w.label}</span><span className="tabular-nums">{figure(w)}</span></div>
              {w.percentUsed != null && (
                <div role="progressbar" aria-label={`${w.label} used`} aria-valuenow={w.percentUsed} aria-valuemin={0} aria-valuemax={100} className="my-1 h-1.5 overflow-hidden rounded-full bg-bg-hover">
                  <div className={w.percentUsed >= 90 ? 'h-full bg-danger-text' : 'h-full bg-accent'} style={{ width: `${w.percentUsed}%` }} />
                </div>
              )}
              <div>{resets(w.resetsAt)}</div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Claude usage in the side bar. Says why there is nothing to show rather than guess. */
export function QuotaPanel() {
  const { data, loading } = useResource<Quota>('/api/quota', 300_000);
  return <QuotaView data={data} loading={loading} />;
}
