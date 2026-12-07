/*
 * Radar list column.
 * The card anatomy and the footer with its refresh control follow Kiro Crew's
 * issue-radar PrList (https://github.com/kirodotdev/kirocrew, Copyright
 * Amazon.com, Inc. or its affiliates, Apache License 2.0; see
 * ../../../licenses/Apache-2.0 and ../../../NOTICE).
 * Modified: one list for issues and pull requests, plain links so a card can be
 * opened in a new tab, and this deck's states.
 */
import { BellRing, FilterX, ListChecks, Milestone, RefreshCw, Search } from 'lucide-react';
import { Badge, EmptyState, ErrorNotice, ListSkeleton } from '../../components/ui';
import { cn } from '../../lib/cn';
import type { Radar, RadarItem } from '../../lib/types';
import { ago } from '../../lib/time';
import { ChecksTally, ItemIcon, LabelChip, REVIEW_TEXT, TaskBadge } from './bits';
import { itemKey } from './filters';

function Card({ item, selected, href, onOpen }: { item: RadarItem; selected: boolean; href: string; onOpen: () => void }) {
  return (
    <a
      href={href}
      aria-current={selected ? 'true' : undefined}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        onOpen();
      }}
      className={cn('block rounded-xl border bg-card p-3 transition-colors', selected ? 'border-accent bg-accent-subtle/40' : 'border-border hover:border-border-strong hover:bg-bg-hover/40')}
    >
      <div className="mb-1 flex items-center justify-between gap-2 text-[12px] text-muted">
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <ItemIcon item={item} size={13} />
          <span className="sr-only">{item.kind === 'pr' ? 'Pull request' : 'Issue'} {item.state}. </span>
          <span className="font-bold text-accent">#{item.number}</span>
          {item.author && <span className="truncate">· {item.author}</span>}
        </span>
        <span className="shrink-0">{ago(item.updatedAt)}</span>
      </div>
      <div className="line-clamp-2 break-words text-[14px] leading-snug text-text-strong">{item.title}</div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {item.ready && <Badge tone="accent"><BellRing size={11} aria-hidden /> Ready for you</Badge>}
        {(item.task || item.queued) && <TaskBadge item={item} />}
        {item.milestone && <Badge><Milestone size={11} aria-hidden /> {item.milestone}</Badge>}
        {item.draft && <Badge>Draft</Badge>}
        {item.labels.slice(0, 3).map((l) => <LabelChip key={l.name} label={l} />)}
        {item.labels.length > 3 && <span className="text-[11.5px] text-muted">+{item.labels.length - 3}</span>}
      </div>
      {item.kind === 'pr' && item.state === 'open' && (
        <div className="mt-1.5 flex items-center gap-2 text-[11.5px] tabular-nums text-muted">
          {item.review && REVIEW_TEXT[item.review] && <span>{REVIEW_TEXT[item.review]}</span>}
          {(item.additions ?? 0) + (item.deletions ?? 0) > 0 && (
            <span className="inline-flex gap-1.5">
              <span className="text-ok-text">+{item.additions}</span>
              <span className="text-danger-text">−{item.deletions}</span>
            </span>
          )}
          <span className="ml-auto">{item.checks && <ChecksTally checks={item.checks} />}</span>
        </div>
      )}
    </a>
  );
}

export function ItemList({ radar, items, selected, filtered, error, loading, hrefFor, onOpen, onRefresh, onClear, refreshing }: {
  radar: Radar | null;
  items: RadarItem[];
  selected: string | null;
  filtered: boolean;
  error: string | null;
  loading: boolean;
  hrefFor: (i: RadarItem) => string;
  onOpen: (i: RadarItem) => void;
  onRefresh: () => void;
  onClear: () => void;
  refreshing: boolean;
}) {
  const broken = radar?.repos.filter((r) => r.error) ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {error && <div className="px-4 pb-2"><ErrorNotice message={error} /></div>}
      {broken.map((r) => (
        <div key={r.repo} className="px-4 pb-2"><ErrorNotice message={`Could not read ${r.repo}: ${r.error}`} /></div>
      ))}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-2 scroll-pane">
        {loading && !radar ? (
          <ListSkeleton count={5} />
        ) : items.length === 0 ? (
          filtered ? (
            <EmptyState icon={Search} title="Nothing matches these filters" hint="Loosen a filter, or clear them all.">
              <button type="button" onClick={onClear} className="mt-1 inline-flex min-h-10 items-center gap-2 rounded-md px-3 text-[13px] font-medium text-accent hover:bg-bg-hover"><FilterX size={14} aria-hidden /> Clear filters</button>
            </EmptyState>
          ) : (
            <EmptyState icon={ListChecks} title={radar && radar.repos.length === 0 ? 'No repositories to watch' : 'Nothing here yet'} hint={radar && radar.repos.length === 0 ? 'Radar reads the projects this home manages that have a GitHub or Azure DevOps remote.' : 'New issues and pull requests show up as soon as the forge reports them.'} />
          )
        ) : (
          <ul className="flex flex-col gap-2">
            {items.map((i) => (
              <li key={itemKey(i)}>
                <Card item={i} selected={selected === itemKey(i)} href={hrefFor(i)} onOpen={() => onOpen(i)} />
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2 px-4 pb-3 pt-2 text-[12px] text-muted">
        <span aria-live="polite">{radar ? `${items.length} shown of ${radar.items.length}` : ''}</span>
        <button type="button" onClick={onRefresh} aria-label="Refresh from the forge" title="Refresh from the forge" className="ml-auto flex h-10 w-10 items-center justify-center rounded-md text-muted hover:bg-bg-hover hover:text-text">
          <RefreshCw size={14} aria-hidden className={refreshing ? 'animate-spin' : ''} />
        </button>
      </div>
    </div>
  );
}
