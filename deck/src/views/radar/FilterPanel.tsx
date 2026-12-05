/*
 * Radar filters.
 * The left-rail arrangement (repository switcher, then a stack of labelled filter
 * groups) follows Kiro Crew's issue-radar LeftRail and FiltersSection
 * (https://github.com/kirodotdev/kirocrew, Copyright Amazon.com, Inc. or its
 * affiliates, Apache License 2.0; see ../../../licenses/Apache-2.0 and
 * ../../../NOTICE). Modified: native controls, no router or store, and the
 * groups this deck needs.
 */
import { ChevronDown, FilterX, Search, X } from 'lucide-react';
import { useId, useState } from 'react';
import { cn } from '../../lib/cn';
import type { Radar } from '../../lib/types';
import { LabelChip } from './bits';
import { activeCount, DEFAULTS, NO_MILESTONE, type Filters } from './filters';

const control = 'min-h-10 w-full rounded-md border border-border bg-card px-2.5 text-[13px] text-text focus:border-accent';

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="text-[11.5px] font-semibold uppercase tracking-wider text-muted">{label}</div>
      {children}
    </div>
  );
}

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="grid auto-cols-fr grid-flow-col gap-0.5 rounded-lg border border-border bg-card p-0.5">
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)} className={cn('min-h-9 rounded-md px-1.5 text-[12.5px] font-medium transition-colors', value === v ? 'bg-accent-subtle text-accent' : 'text-muted hover:bg-bg-hover hover:text-text')}>
          {text}
        </button>
      ))}
    </div>
  );
}

export function FilterPanel({ radar, filters, onChange }: { radar: Radar; filters: Filters; onChange: (f: Filters) => void }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const set = (patch: Partial<Filters>) => onChange({ ...filters, ...patch });
  const scoped = radar.items.filter((i) => !filters.repo || i.repo === filters.repo);
  const labels = [...new Map(scoped.flatMap((i) => i.labels).map((l) => [l.name, l])).values()].sort((a, b) => a.name.localeCompare(b.name));
  const authors = [...new Set(scoped.map((i) => i.author).filter((a): a is string => !!a))].sort();
  const milestones = [...new Set(scoped.map((i) => i.milestone).filter((m): m is string => !!m))].sort();
  const count = activeCount(filters);
  const openCount = (repo: string) => radar.items.filter((i) => i.repo === repo && i.state === 'open').length;

  return (
    <div className="border-border max-xl:border-b xl:h-full xl:overflow-y-auto xl:border-r">
      <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)} className="flex min-h-11 w-full items-center gap-2 px-4 text-[13px] font-medium text-text-strong xl:hidden">
        <span>Filters</span>
        {count > 0 && <span className="rounded-full bg-accent px-1.5 text-[12px] font-bold text-accent-fg">{count}</span>}
        <ChevronDown size={16} aria-hidden className={cn('ml-auto text-muted transition-transform', open && 'rotate-180')} />
      </button>
      <div id={panelId} className={cn('space-y-4 px-4 pb-4 xl:block xl:pt-4', !open && 'max-xl:hidden')}>
        <Group label="Repository">
          <ul className="space-y-0.5">
            {[{ repo: '', label: 'All repositories', n: radar.items.filter((i) => i.state === 'open').length }, ...radar.repos.map((r) => ({ repo: r.repo, label: r.repo, n: openCount(r.repo) }))].map((r) => (
              <li key={r.repo || 'all'}>
                <button type="button" aria-pressed={filters.repo === r.repo} onClick={() => set({ repo: r.repo, labels: [], author: '', milestone: '' })} className={cn('flex min-h-10 w-full items-center gap-2 rounded-md px-2.5 text-left text-[13px] transition-colors', filters.repo === r.repo ? 'bg-accent-subtle font-medium text-accent' : 'text-text hover:bg-bg-hover/60')}>
                  <span className="min-w-0 flex-1 truncate">{r.label}</span>
                  <span className="shrink-0 text-[12px] text-muted"><span className="sr-only">open: </span>{r.n}</span>
                </button>
              </li>
            ))}
          </ul>
        </Group>
        <Group label="Show">
          <Segmented label="Kind" value={filters.kind} options={[['all', 'All'], ['issue', 'Issues'], ['pr', 'PRs']]} onChange={(kind) => set({ kind })} />
          <Segmented label="State" value={filters.state} options={[['open', 'Open'], ['closed', 'Closed'], ['merged', 'Merged'], ['all', 'Any']]} onChange={(state) => set({ state })} />
          <label className="flex min-h-10 items-center gap-2 text-[13px] text-text">
            <input type="checkbox" checked={filters.ready} onChange={(e) => set({ ready: e.target.checked })} className="h-4 w-4 accent-[var(--accent)]" />
            Ready for you only
          </label>
        </Group>
        <Group label="Author">
          <select aria-label="Author" value={filters.author} onChange={(e) => set({ author: e.target.value })} className={control}>
            <option value="">Anyone</option>
            {authors.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </Group>
        <Group label="Milestone">
          <select aria-label="Milestone" value={filters.milestone} onChange={(e) => set({ milestone: e.target.value })} className={control}>
            <option value="">Any milestone</option>
            <option value={NO_MILESTONE}>No milestone</option>
            {milestones.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </Group>
        <Group label="Last activity">
          <select aria-label="Last activity" value={filters.age} onChange={(e) => set({ age: e.target.value as Filters['age'] })} className={control}>
            <option value="any">Any time</option>
            <option value="1">Past day</option>
            <option value="7">Past week</option>
            <option value="30">Past month</option>
          </select>
        </Group>
        {labels.length > 0 && (
          <Group label="Labels">
            <ul className="flex flex-wrap gap-1.5">
              {labels.map((l) => {
                const on = filters.labels.includes(l.name);
                return (
                  <li key={l.name} className="min-w-0">
                    <button type="button" aria-pressed={on} onClick={() => set({ labels: on ? filters.labels.filter((x) => x !== l.name) : [...filters.labels, l.name] })} className={cn('min-h-8 max-w-full rounded-full', on && 'ring-2 ring-accent')}>
                      <LabelChip label={l} />
                    </button>
                  </li>
                );
              })}
            </ul>
          </Group>
        )}
        {count > 0 && (
          <button type="button" onClick={() => onChange(DEFAULTS)} className="flex min-h-10 items-center gap-2 text-[13px] text-muted hover:text-text">
            <FilterX size={15} aria-hidden /> Clear filters
          </button>
        )}
      </div>
    </div>
  );
}

export function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 transition-colors focus-within:border-accent">
      <Search size={14} aria-hidden className="shrink-0 text-muted opacity-70" />
      <input type="search" aria-label="Search issues and pull requests" placeholder="Search title, number, author or label" value={value} onChange={(e) => onChange(e.target.value)} className="min-h-10 min-w-0 flex-1 bg-transparent text-[13px] text-text placeholder:text-muted [&::-webkit-search-cancel-button]:hidden" />
      {value && (
        <button type="button" aria-label="Clear search" onClick={() => onChange('')} className="flex h-8 w-8 items-center justify-center rounded text-muted hover:text-text">
          <X size={14} aria-hidden />
        </button>
      )}
    </div>
  );
}
