import { GitPullRequest, Ship } from 'lucide-react';
import { Page } from '../components/Page';
import { Badge, Card, EmptyState, ErrorNotice, ListSkeleton, Meta, StatePill, StatRow, UrlLink } from '../components/ui';
import { useDeck } from '../lib/deck';
import { ago } from '../lib/time';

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
                  <StatePill state={w.state} />
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {w.repo && <Badge>{w.repo}</Badge>}
                  {w.kind && <Meta>{w.kind}</Meta>}
                  {w.harness && <Meta>· {w.harness}</Meta>}
                </div>
                {w.state === 'unknown' && w.detail && <p className="text-[12.5px] text-muted">{w.detail}</p>}
                {w.lastEvent?.note && (
                  <p className="rounded-md bg-bg-accent px-2.5 py-2 text-[12.5px] text-text">
                    <span className="block break-words">{w.lastEvent.note}</span>
                    {w.lastEvent.at && <span className="mt-0.5 block text-[11.5px] text-muted">Last report {ago(w.lastEvent.at)}</span>}
                  </p>
                )}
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
