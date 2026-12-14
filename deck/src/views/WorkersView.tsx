import { GitPullRequest, Ship } from 'lucide-react';
import { Page } from '../components/Page';
import { Badge, CareLabel, type Tone, Card, EmptyState, ErrorNotice, ListSkeleton, Meta, StatRow, UrlLink } from '../components/ui';
import { useDeck } from '../lib/deck';
import { ago } from '../lib/time';

/** 1234 -> 1.2k, 4_500_000 -> 4.5M. */
const tokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e5 ? 0 : 1)}k` : String(n));

export function WorkersView() {
  const { fleet } = useDeck();
  const f = fleet.data;
  return (
    <Page title="Workers" subtitle="Everyone currently on a task. This view is read-only.">
      {fleet.error && !f && <ErrorNotice message={fleet.error} />}
      {!f && !fleet.error && <ListSkeleton />}
      {f && (
        <StatRow
          stats={[
            { label: 'Workers', value: f.workers.length },
            { label: 'Working', value: f.workers.filter((w) => w.state === 'working').length, accent: true },
            { label: 'Need a look', value: f.workers.filter((w) => ['parked', 'paused', 'blocked', 'failed'].includes(w.state)).length, accent: true },
            { label: 'With a PR', value: f.workers.filter((w) => w.pr).length },
          ]}
        />
      )}
      {f && f.workers.length === 0 && (
        <Card>
          <EmptyState icon={Ship} title="No workers on deck" hint="Workers appear here while they are running a task." />
        </Card>
      )}
      {f && f.workers.length > 0 && (
        <ul className="grid gap-2.5 md:grid-cols-2">
          {f.workers.map((w) => (
            <li key={w.id} className="min-w-0">
              <Card className="h-full space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 font-medium text-text-strong">{w.title}</div>
                  <Badge tone={w.summary.tone as Tone}>{w.summary.badge}</Badge>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {w.repo && <Badge>{w.repo}</Badge>}
                  <CareLabel care={w.care} />
                  {w.kind && <Meta>{w.kind}</Meta>}
                  {w.harness && <Meta>· {w.harness}</Meta>}
                </div>
                {w.usage && (
                  <p className="text-[12px] tabular-nums text-muted" title={`${w.usage.input.toLocaleString()} input, ${w.usage.output.toLocaleString()} output, ${w.usage.cacheRead.toLocaleString()} cache read, ${w.usage.cacheWrite.toLocaleString()} cache write, over ${w.usage.turns} turns`}>
                    Context {tokens(w.usage.context)} · {tokens(w.usage.total)} tokens used
                  </p>
                )}
                <dl className="space-y-1 text-[12.5px]" title={w.id}>
                  {w.summary.why && <div><dt className="inline font-medium text-text-strong">Why </dt><dd className="inline break-words text-text">{w.summary.why}</dd></div>}
                  <div>
                    <dt className="inline font-medium text-text-strong">What happened </dt>
                    <dd className="inline break-words text-text">
                      {w.summary.happened.length ? w.summary.happened.map((e) => <span key={e} className="block">{e}</span>) : (w.detail ?? 'Nothing reported yet.')}
                      {w.lastEvent?.at && <span className="block text-[11.5px] text-muted">Last report {ago(w.lastEvent.at)}</span>}
                    </dd>
                  </div>
                  <div><dt className="inline font-medium text-text-strong">Next </dt><dd className="inline break-words text-text">{w.summary.next}</dd></div>
                </dl>
                {w.pr && (
                  <div className="flex items-start gap-2">
                    <GitPullRequest size={14} aria-hidden className="mt-0.5 shrink-0 text-muted" />
                    <UrlLink url={w.pr} />
                  </div>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
