import * as Dialog from '@radix-ui/react-dialog';
import { Menu, Monitor, Moon, PanelLeftClose, PanelLeftOpen, RefreshCw, Sun, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { waitingCount, useDeck } from '../lib/deck';
import { cn } from '../lib/cn';
import { ago } from '../lib/time';
import { useTheme, type ThemePref } from '../lib/theme';
import { NavRail } from './NavRail';

const RAIL_EXPANDED = 236;
const RAIL_COLLAPSED = 74;
const THEME_NEXT: Record<ThemePref, ThemePref> = { system: 'light', light: 'dark', dark: 'system' };
const THEME_ICON = { system: Monitor, light: Sun, dark: Moon };

function ThemeButton({ collapsed }: { collapsed?: boolean }) {
  const [pref, setPref] = useTheme();
  const Icon = THEME_ICON[pref];
  const label = `Theme: ${pref}. Switch to ${THEME_NEXT[pref]}`;
  return (
    <button type="button" onClick={() => setPref(THEME_NEXT[pref])} aria-label={label} title={label} className={cn('flex min-h-10 items-center gap-2.5 rounded-md px-2.5 text-sm font-medium text-muted transition-colors hover:bg-bg-hover/60 hover:text-text', collapsed && 'justify-center')}>
      <Icon size={20} aria-hidden className="shrink-0" />
      {!collapsed && <span className="capitalize">{pref}</span>}
    </button>
  );
}

function useCounts() {
  const { fleet, inbox } = useDeck();
  return {
    waiting: waitingCount(fleet.data),
    workers: fleet.data?.workers.length ?? 0,
    queue: fleet.data?.queue.length ?? 0,
    messages: inbox.data?.pending.filter((n) => !n.reply).length ?? 0,
  };
}

function StatusBar({ onMenu }: { onMenu: () => void }) {
  const { fleet } = useDeck();
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);
  const stale = fleet.error || fleet.data?.stale;
  return (
    <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-chrome px-3 backdrop-blur md:px-5">
      <button type="button" onClick={onMenu} aria-label="Open navigation" className="-ml-1 flex h-10 w-10 items-center justify-center rounded-md text-muted hover:bg-bg-hover hover:text-text md:hidden">
        <Menu size={20} aria-hidden />
      </button>
      <div className="min-w-0 flex-1 truncate text-[13px] text-muted">
        {fleet.data ? (
          <>
            <span className="font-medium text-text">{fleet.data.home || 'Quartermaster home'}</span>
            <span aria-hidden> · </span>
            <span className={cn(stale && 'text-warn-text')}>{stale ? 'Showing the last good read' : `Updated ${ago(fleet.data.generated) || 'just now'}`}</span>
          </>
        ) : (
          'Reading this home…'
        )}
      </div>
      <button type="button" onClick={() => fleet.refresh()} aria-label="Refresh" title="Refresh" className="flex h-10 w-10 items-center justify-center rounded-md text-muted hover:bg-bg-hover hover:text-text">
        <RefreshCw size={16} aria-hidden />
      </button>
    </div>
  );
}

export function AppShell({ path, children }: { path: string; children: ReactNode }) {
  const counts = useCounts();
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('qm-deck-rail') === 'collapsed'; } catch { return false; }
  });
  const [drawer, setDrawer] = useState(false);
  const toggle = () => {
    setCollapsed((c) => {
      try { localStorage.setItem('qm-deck-rail', c ? 'expanded' : 'collapsed'); } catch { /* ignore */ }
      return !c;
    });
  };
  return (
    <div className="relative z-10 flex h-full">
      <a href="#main" className="sr-only z-50 rounded-md bg-accent px-3 py-2 text-accent-fg focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Skip to content</a>

      <aside className="hidden shrink-0 flex-col border-r border-border bg-bg-accent/80 pt-3 transition-[width] duration-150 md:flex" style={{ width: collapsed ? RAIL_COLLAPSED : RAIL_EXPANDED }}>
        <NavRail path={path} collapsed={collapsed} counts={counts} />
        <div className="flex flex-col gap-1 border-t border-border p-2">
          <ThemeButton collapsed={collapsed} />
          <button type="button" onClick={toggle} aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'} title={collapsed ? 'Expand navigation' : 'Collapse navigation'} className={cn('flex min-h-10 items-center gap-2.5 rounded-md px-2.5 text-sm font-medium text-muted transition-colors hover:bg-bg-hover/60 hover:text-text', collapsed && 'justify-center')}>
            {collapsed ? <PanelLeftOpen size={20} aria-hidden /> : <PanelLeftClose size={20} aria-hidden />}
            {!collapsed && <span>Collapse</span>}
          </button>
        </div>
      </aside>

      <Dialog.Root open={drawer} onOpenChange={setDrawer}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50 md:hidden" />
          <Dialog.Content aria-describedby={undefined} className="fixed inset-y-0 left-0 z-50 flex w-[min(86vw,300px)] flex-col border-r border-border bg-bg-elevated pt-3 shadow-lg md:hidden">
            <Dialog.Title className="sr-only">Navigation</Dialog.Title>
            <Dialog.Close aria-label="Close navigation" className="absolute right-2 top-2 flex h-10 w-10 items-center justify-center rounded-md text-muted hover:bg-bg-hover hover:text-text">
              <X size={18} aria-hidden />
            </Dialog.Close>
            <NavRail path={path} collapsed={false} counts={counts} onNavigate={() => setDrawer(false)} />
            <div className="border-t border-border p-2"><ThemeButton /></div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <div className="flex min-w-0 flex-1 flex-col">
        <StatusBar onMenu={() => setDrawer(true)} />
        <main id="main" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden scroll-pane outline-none">{children}</main>
      </div>
    </div>
  );
}
