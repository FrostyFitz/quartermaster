import { ListOrdered } from 'lucide-react';
import { Page } from '../components/Page';
import { Badge, Card, EmptyState, ErrorNotice, ListSkeleton, Meta, StatRow } from '../components/ui';
import { useDeck } from '../lib/deck';

export function QueueView() {
  const { fleet } = useDeck();
  const f = fleet.data;
  return (
    <Page title="Queue" subtitle="Work that is next up, in the order it sits in the backlog.">
      {fleet.error && !f && <ErrorNotice message={fleet.error} />}
      {!f && !fleet.error && <ListSkeleton />}
      {f && (
        <StatRow
          stats={[
            { label: 'Up next', value: f.queue.length, accent: true },
            { label: 'Blocked', value: f.queue.filter((q) => q.blockedBy).length },
            { label: 'Projects', value: new Set(f.queue.map((q) => q.repo).filter(Boolean)).size },
          ]}
        />
      )}
      {f && f.queue.length === 0 && (
        <Card>
          <EmptyState icon={ListOrdered} title="The queue is empty" hint="Items added to the backlog appear here in order." />
        </Card>
      )}
      {f && f.queue.length > 0 && (
        <>
          <ol className="space-y-2.5">
            {f.queue.map((q, i) => (
              <li key={q.id}>
                <Card className="flex items-start gap-3">
                  <span aria-hidden className="mt-px flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-bg-hover text-[12px] font-semibold text-muted">{i + 1}</span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="font-medium text-text-strong">
                      <span className="sr-only">Number {i + 1}: </span>
                      {q.title}
                    </div>
                    {q.excerpt && <p className="line-clamp-2 text-[12.5px] text-muted">{q.excerpt}</p>}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      {q.repo && <Badge>{q.repo}</Badge>}
                      {q.kind && <Meta>{q.kind}</Meta>}
                      {q.blockedBy && <Badge tone="warn">Waiting on {q.blockedBy}</Badge>}
                    </div>
                  </div>
                </Card>
              </li>
            ))}
          </ol>
          <p className="text-[12px] text-muted">The deck shows the backlog as it is. Reordering is not offered because the backlog tool has no ordering command.</p>
        </>
      )}
    </Page>
  );
}
