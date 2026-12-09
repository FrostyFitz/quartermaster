import { PenLine } from 'lucide-react';
import { Page } from '../components/Page';
import { Badge, Card, EmptyState, ErrorNotice, ListSkeleton, Meta } from '../components/ui';
import { useDeck } from '../lib/deck';
import { deckPaths } from '../lib/paths';
import { Link } from '../lib/router';
import { ago } from '../lib/time';
import type { SpecState } from '../lib/types';

export const SPEC_STATE: Record<SpecState, ['accent' | 'ok' | 'neutral', string]> = {
  awaiting: ['accent', 'Waiting for your approval'],
  approved: ['ok', 'Approved'],
  draft: ['neutral', 'Draft'],
};

export function SpecListView() {
  const { specs } = useDeck();
  const items = specs.data?.items;
  return (
    <Page title="Spec" subtitle="The spec and design for each task, written before any code. Edit it here or let the worker edit it; approve it when you are happy.">
      {specs.error && !items && <ErrorNotice message={specs.error} />}
      {!items && !specs.error && <ListSkeleton count={3} />}
      {items && items.length === 0 && (
        <Card>
          <EmptyState icon={PenLine} title="No specs yet" hint="A worker writes one before it starts building; it appears here with its two diagrams." />
        </Card>
      )}
      {items && items.length > 0 && (
        <ul className="space-y-2.5">
          {items.map((s) => {
            const [tone, label] = SPEC_STATE[s.state];
            return (
              <li key={s.id}>
                <Link to={`${deckPaths.spec}/${encodeURIComponent(s.id)}`} className="group/card block rounded-xl focus-visible:outline-offset-0">
                  <Card className="transition-colors group-hover/card:border-border-strong group-hover/card:bg-bg-hover/30">
                    <div className="flex items-start gap-3">
                      <PenLine size={18} aria-hidden className="mt-0.5 shrink-0 text-accent" />
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="font-medium text-text-strong">{s.title}</div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={tone}>{label}</Badge>
                        </div>
                        <Meta>{[s.project, s.updated ? `edited ${ago(s.updated)}` : null].filter(Boolean).join(' · ')}</Meta>
                      </div>
                    </div>
                  </Card>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Page>
  );
}
