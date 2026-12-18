/*
 * Navigation rail.
 * The row anatomy, spacing, active/hover treatment and count pill are adapted from
 * Kiro Crew's shell navigation (website/src/shell/nav/navRow.tsx,
 * https://github.com/kirodotdev/kirocrew, Copyright Amazon.com, Inc. or its
 * affiliates, Apache License 2.0; see ../../licenses/Apache-2.0 and ../../NOTICE).
 * Modified: no router, store, i18n or drag-and-drop; rows are plain links.
 */
import { Anchor, Bell, BellRing, ClipboardCheck, Hammer, PenLine, PackageOpen, Users, ListOrdered, MessageSquare, Radar, Ship, type LucideIcon } from 'lucide-react';
import extensions from 'virtual:deck-extensions';
import { deckPaths } from '../lib/paths';
import { Link } from '../lib/router';
import { cn } from '../lib/cn';
import { QuotaPanel } from './QuotaPanel';

export interface NavEntry {
  path: string;
  label: string;
  icon: LucideIcon;
  count?: number;
  soon?: boolean;
}

export interface NavCounts {
  waiting: number;
  workers: number;
  queue: number;
  messages: number;
  review: number;
  spec: number;
}

export function navEntries(counts: NavCounts): { main: NavEntry[]; soon: NavEntry[] } {
  return {
    main: [
      { path: deckPaths.waiting, label: 'Waiting on you', icon: BellRing, count: counts.waiting },
      { path: deckPaths.workers, label: 'Workers', icon: Ship, count: counts.workers },
      { path: deckPaths.queue, label: 'Queue', icon: ListOrdered, count: counts.queue },
      { path: deckPaths.review, label: 'Review', icon: ClipboardCheck, count: counts.review },
      { path: deckPaths.spec, label: 'Spec', icon: PenLine, count: counts.spec },
      { path: deckPaths.team, label: 'Team reviews', icon: Users },
      { path: deckPaths.messages, label: 'Messages', icon: MessageSquare, count: counts.messages },
      { path: deckPaths.radar, label: 'Radar', icon: Radar },
      { path: deckPaths.deliverables, label: 'Deliverables', icon: PackageOpen },
      { path: deckPaths.builds, label: 'Builds', icon: Hammer },
      { path: deckPaths.notifications, label: 'Notifications', icon: Bell },
      ...extensions.map(({ path, label, icon }) => ({ path, label, icon })),
    ],
    soon: [],
  };
}

function NavRow({ entry, active, collapsed, onNavigate }: { entry: NavEntry; active: boolean; collapsed: boolean; onNavigate?: () => void }) {
  const Icon = entry.icon;
  const count = entry.count ?? 0;
  return (
    <Link
      to={entry.path}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      title={collapsed ? entry.label : undefined}
      className={cn(
        'group/nav relative flex min-h-10 min-w-0 items-center gap-2.5 whitespace-nowrap rounded-md px-2.5 py-2 text-sm font-medium transition-colors duration-200',
        collapsed && 'justify-center',
        active ? 'bg-accent-subtle text-accent hover:brightness-110' : 'text-muted hover:bg-bg-hover/60 hover:text-text',
      )}
    >
      <Icon size={20} aria-hidden className={cn('shrink-0 transition-opacity', active ? 'text-accent opacity-100' : 'opacity-70 group-hover/nav:text-accent group-hover/nav:opacity-100')} />
      {collapsed ? (
        count > 0 && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-accent" aria-label={`${count} waiting`} />
      ) : (
        <>
          <span className="min-w-0 flex-1 truncate">{entry.label}</span>
          {entry.soon && <span className="shrink-0 rounded-full border border-border px-1.5 py-px text-[11px] font-medium text-text">Soon</span>}
          {count > 0 && (
            <span className="inline-block min-w-[18px] shrink-0 rounded-full bg-accent px-1 py-[2px] text-center text-[12px] font-bold leading-[12px] text-accent-fg" aria-label={`${count} items`}>
              {count}
            </span>
          )}
        </>
      )}
    </Link>
  );
}

export function NavRail({ path, collapsed, counts, onNavigate }: { path: string; collapsed: boolean; counts: NavCounts; onNavigate?: () => void }) {
  const { main, soon } = navEntries(counts);
  const isActive = (p: string) => (p === deckPaths.waiting ? path === '/' || path === p : path === p || path.startsWith(p + '/'));
  return (
    <nav aria-label="Deck sections" className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2.5 pb-2 scroll-pane">
      <div className={cn('flex items-center gap-2.5 border-b border-border px-2.5 pb-3.5 pt-1 mb-2', collapsed && 'justify-center px-0')}>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-subtle text-accent">
          <Anchor size={18} aria-hidden />
        </span>
        {!collapsed && (
          <span className="min-w-0 text-[12px] font-bold uppercase leading-4 tracking-[0.16em] text-text-strong">
            <span className="block truncate">Quartermaster</span>
            <span className="block text-accent">Deck</span>
          </span>
        )}
      </div>
      {main.map((e) => (
        <NavRow key={e.path} entry={e} active={isActive(e.path)} collapsed={collapsed} onNavigate={onNavigate} />
      ))}
      <div className={cn('mx-2.5 mb-1 mt-4 text-[12.5px] font-medium text-muted', collapsed && 'sr-only')}>Coming next</div>
      {soon.map((e) => (
        <NavRow key={e.path} entry={e} active={isActive(e.path)} collapsed={collapsed} onNavigate={onNavigate} />
      ))}
      {!collapsed && <div className="mt-auto pt-4 -mx-2.5"><QuotaPanel /></div>}
    </nav>
  );
}
