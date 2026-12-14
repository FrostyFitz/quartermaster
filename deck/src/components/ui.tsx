import { AlertTriangle, ExternalLink, Inbox as InboxIcon } from 'lucide-react';
import { useId, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { Care } from '../lib/types';
import { cn } from '../lib/cn';

export function Card({ className, id, children }: { className?: string; id?: string; children: ReactNode }) {
  return <div id={id} className={cn('rounded-xl border border-border bg-card p-4', className)}>{children}</div>;
}

export type Tone = 'neutral' | 'ok' | 'warn' | 'danger' | 'info' | 'accent';
const TONES: Record<Tone, string> = {
  neutral: 'bg-bg-hover text-muted',
  ok: 'bg-ok-subtle text-ok-text',
  warn: 'bg-warn-subtle text-warn-text',
  danger: 'bg-danger-subtle text-danger-text',
  info: 'bg-info-subtle text-info-text',
  accent: 'bg-accent-subtle text-text-strong',
};

export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-medium leading-4', TONES[tone], className)}>{children}</span>;
}

/** Worker state as a labelled pill. Colour never carries the state alone: the word is always shown. */
const STATE_TONE: Record<string, [Tone, string]> = {
  working: ['accent', 'Working'],
  parked: ['warn', 'Waiting'],
  paused: ['warn', 'Paused'],
  blocked: ['danger', 'Blocked'],
  failed: ['danger', 'Failed'],
  done: ['ok', 'Done'],
  unknown: ['neutral', 'Unknown'],
};
export function StatePill({ state }: { state: string }) {
  const [tone, label] = STATE_TONE[state] ?? ['neutral', state];
  return (
    <Badge tone={tone}>
      <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full bg-current', state === 'working' && 'animate-pulse')} />
      {label}
    </Badge>
  );
}

/**
 * A disabled button never keeps its accent colour: it falls back to a flat, muted
 * surface with a dashed border, so it reads as unavailable in both themes (a faded
 * bright green still looks active on a dark background). `aria-disabled` is set
 * with `disabled` so assistive tech announces it consistently.
 */
export function Button({ variant = 'primary', className, disabled, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' }) {
  return (
    <button
      {...rest}
      disabled={disabled}
      aria-disabled={disabled || undefined}
      className={cn(
        'inline-flex min-h-9 items-center justify-center gap-2 rounded-md px-3.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:border disabled:border-dashed disabled:border-border-strong disabled:bg-transparent disabled:text-muted disabled:opacity-70 disabled:hover:bg-transparent disabled:hover:text-muted',
        variant === 'primary' ? 'bg-accent text-accent-fg hover:bg-accent-hover' : 'text-muted hover:bg-bg-hover hover:text-text',
        className,
      )}
    />
  );
}

/** A full URL shown as text (so it can be read and copied) and as a link. */
export function UrlLink({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noreferrer noopener" className="flex w-fit min-w-0 max-w-full items-center gap-1.5 font-mono text-[12.5px] text-accent underline-offset-2 hover:underline">
      <span className="min-w-0 break-all">{url}</span>
      <ExternalLink size={12} aria-hidden className="shrink-0" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

export function Meta({ children }: { children: ReactNode }) {
  return <span className="text-[12px] text-muted">{children}</span>;
}

export function SectionTitle({ title, count, hint }: { title: string; count?: number; hint?: string }) {
  return (
    <div className="mb-3 flex items-center gap-2">
      <h2 className="text-[15px] font-semibold text-text-strong">{title}</h2>
      {count !== undefined && <span className="rounded-full bg-bg-hover px-2 py-px text-[12px] font-medium text-muted">{count}</span>}
      {hint && <span className="ml-auto text-[12px] text-muted">{hint}</span>}
    </div>
  );
}

/** A row of headline numbers: small caps label over a large figure, as on Kiro Crew's board pages. */
export function StatRow({ stats }: { stats: { label: string; value: number; accent?: boolean }[] }) {
  return (
    <dl className="grid grid-cols-2 gap-2.5 md:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
      {stats.map((s) => (
        <div key={s.label} className="min-w-0 rounded-xl border border-border bg-card px-4 py-3">
          <dt className="truncate text-[11.5px] font-semibold uppercase tracking-wider text-muted">{s.label}</dt>
          <dd className={cn('mt-0.5 text-[26px] font-bold leading-tight', s.accent && s.value > 0 ? 'text-accent' : 'text-text-strong')}>{s.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/*
 * Centred empty state.
 * Adapted from Kiro Crew's issue-radar ListEmptyState
 * (https://github.com/kirodotdev/kirocrew, Copyright Amazon.com, Inc. or its
 * affiliates, Apache License 2.0; see ../../licenses/Apache-2.0 and ../../NOTICE).
 * Modified: the i18n and search variants are removed and the icon, title and
 * hint are props.
 */
export function EmptyState({ icon: Icon = InboxIcon, title, hint, children }: { icon?: typeof InboxIcon; title: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-48 flex-col items-center justify-center gap-2.5 px-6 py-10 text-center">
      <Icon size={26} strokeWidth={1.5} aria-hidden className="text-muted opacity-60" />
      <div className="text-[13px] font-medium text-text">{title}</div>
      {hint && <div className="max-w-md text-[12.5px] text-muted">{hint}</div>}
      {children}
    </div>
  );
}

export function ErrorNotice({ message }: { message: string }) {
  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-danger/40 bg-danger-subtle p-3 text-[13px] text-danger-text">
      <AlertTriangle size={16} aria-hidden className="mt-0.5 shrink-0" />
      <div className="min-w-0 whitespace-pre-line break-words">{message}</div>
    </div>
  );
}

/*
 * Loading placeholders.
 * Adapted from Kiro Crew's issue-radar ShimmerLine and ListSkeleton
 * (https://github.com/kirodotdev/kirocrew, Copyright Amazon.com, Inc. or its
 * affiliates, Apache License 2.0; see ../../licenses/Apache-2.0 and ../../NOTICE).
 * Modified: no i18n, and the placeholder card mirrors this deck's cards.
 */
function ShimmerLine({ w, delay = 0 }: { w: string; delay?: number }) {
  return (
    <div className="relative h-3 overflow-hidden rounded" style={{ width: w, backgroundColor: 'color-mix(in srgb, var(--muted) 18%, transparent)' }}>
      <div
        className="absolute inset-0 animate-shimmer"
        style={{
          backgroundImage: 'linear-gradient(90deg, transparent, color-mix(in srgb, var(--accent) 18%, transparent), color-mix(in srgb, var(--aim) 18%, transparent), transparent)',
          backgroundSize: '200% 100%',
          animationDelay: `${delay}s`,
        }}
      />
    </div>
  );
}
const TITLE_WIDTHS = ['86%', '64%', '92%', '72%', '58%'];
export function ListSkeleton({ count = 4 }: { count?: number }) {
  return (
    <>
      <span className="sr-only" role="status">Loading</span>
      <div aria-hidden className="flex flex-col gap-2.5">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="rounded-xl border border-border bg-card p-4">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <ShimmerLine w="54px" delay={i * 0.06} />
              <ShimmerLine w="42px" delay={i * 0.06 + 0.08} />
            </div>
            <ShimmerLine w={TITLE_WIDTHS[i % TITLE_WIDTHS.length]} delay={i * 0.06 + 0.16} />
            <div className="mt-2.5 flex gap-1.5">
              <ShimmerLine w="48px" delay={i * 0.06 + 0.2} />
              <ShimmerLine w="36px" delay={i * 0.06 + 0.24} />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

/** How carefully a task is shipped, with its one-sentence meaning: a tooltip on hover, and text a tap or focus opens (so touch screens get it too). */
export function CareLabel({ care }: { care: Care | null }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  if (!care) return null;
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button type="button" title={care.explain} aria-describedby={id} aria-expanded={open} onClick={() => setOpen(!open)} className="inline-flex items-center gap-1 rounded-full">
        <Badge tone={care.level === 'Careful' ? 'ok' : care.level === 'Quick' ? 'warn' : 'neutral'}>{care.level}</Badge>
        {care.autoMerge && <Badge tone="info">Auto-merge</Badge>}
      </button>
      <span id={id} className={open ? 'text-[12px] text-muted' : 'sr-only'}>
        {care.explain}
        {care.autoMerge && ' Auto-merge: Quartermaster merges this PR itself once it is green and in scope; otherwise you approve every merge.'}
      </span>
    </span>
  );
}
