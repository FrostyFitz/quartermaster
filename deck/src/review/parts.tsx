import { MessageSquare } from 'lucide-react';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from '../lib/cn';
import { ago } from '../lib/time';
import type { Severity, Thread } from '../lib/types';

export const SEVERITY: Record<Severity, { label: string; tone: 'danger' | 'warn' | 'info'; ring: string; edge: string; tint: string }> = {
  high: { label: 'High', tone: 'danger', ring: 'border-danger', edge: 'border-l-danger', tint: 'bg-danger-subtle' },
  medium: { label: 'Medium', tone: 'warn', ring: 'border-warn', edge: 'border-l-warn', tint: 'bg-warn-subtle' },
  low: { label: 'Low', tone: 'info', ring: 'border-info', edge: 'border-l-info', tint: 'bg-info-subtle' },
};

/** A numbered marker for a finding. The number, not the colour, says which finding it is. */
export function Pin({ n, severity, active, big, label, ...rest }: { n: number; severity: Severity; active?: boolean; big?: boolean; label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      {...rest}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full border-2 bg-card font-bold leading-none text-text-strong shadow-sm transition-transform hover:scale-110',
        SEVERITY[severity].ring,
        big ? 'h-7 w-7 text-[13px]' : 'h-[22px] w-[22px] text-[11.5px]',
        active && 'scale-110 bg-accent text-accent-fg ring-2 ring-accent ring-offset-2 ring-offset-card',
        rest.className,
      )}
    >
      {n}
    </button>
  );
}

/** A question the captain asked, with Quartermaster's reply under it once there is one. */
export function ThreadCard({ thread, showQuote = true }: { thread: Thread; showQuote?: boolean }) {
  return (
    <div className="rounded-lg border border-border bg-bg-elevated p-3 text-[13px]">
      {showQuote && thread.quote && <blockquote className="mb-2 line-clamp-3 whitespace-pre-wrap break-words border-l-2 border-border-strong pl-2.5 text-muted">{thread.quote}</blockquote>}
      <div className="flex items-start gap-2">
        <MessageSquare size={14} aria-hidden className="mt-0.5 shrink-0 text-muted" />
        <div className="min-w-0 flex-1">
          <div className="mb-0.5 text-[12px] text-muted">You asked {ago(thread.at)}</div>
          <p className="whitespace-pre-wrap break-words text-text">{thread.question}</p>
        </div>
      </div>
      {thread.reply ? (
        <div className="mt-2 rounded-md border-l-2 border-accent bg-accent-subtle px-3 py-2">
          <div className="mb-0.5 text-[12px] font-medium text-text-strong">Quartermaster replied {ago(thread.reply.at)}</div>
          <p className="whitespace-pre-wrap break-words text-text">{thread.reply.body}</p>
        </div>
      ) : (
        <p className="mt-2 text-[12px] text-muted">Waiting for Quartermaster to answer.</p>
      )}
    </div>
  );
}

export function scrollToId(id: string) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.getElementById(id)?.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
}
