/*
 * Small Radar parts: label chips, the checks tally and the state icon.
 * The card anatomy they serve (number, author and age on one line, a two-line
 * title, label chips and a checks tally) is adapted from Kiro Crew's issue-radar
 * PrList and ChecksTally (https://github.com/kirodotdev/kirocrew, Copyright
 * Amazon.com, Inc. or its affiliates, Apache License 2.0; see
 * ../../../licenses/Apache-2.0 and ../../../NOTICE).
 * Modified: written for this deck's tokens and data, with a text label next to
 * every colour.
 */
import { ListChecks, CircleCheck, CircleDot, CircleX, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, Loader2, MinusCircle } from 'lucide-react';
import { Badge } from '../../components/ui';
import { cn } from '../../lib/cn';
import type { RadarItem, RadarLabel } from '../../lib/types';

/** A label colour is only ever a dot: the name carries the meaning and stays in the page's own text colour. */
export function LabelChip({ label }: { label: RadarLabel }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-border px-2 py-px text-[11.5px] leading-4 text-text">
      <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: label.color ? `#${label.color}` : 'var(--muted)' }} />
      <span className="truncate">{label.name}</span>
    </span>
  );
}

export function ItemIcon({ item, size = 16 }: { item: Pick<RadarItem, 'kind' | 'state' | 'draft'>; size?: number }) {
  if (item.kind === 'issue') {
    return item.state === 'open' ? <CircleDot size={size} aria-hidden className="shrink-0 text-ok-text" /> : <CircleCheck size={size} aria-hidden className="shrink-0 text-aim" />;
  }
  if (item.state === 'merged') return <GitMerge size={size} aria-hidden className="shrink-0 text-aim" />;
  if (item.state === 'closed') return <GitPullRequestClosed size={size} aria-hidden className="shrink-0 text-danger-text" />;
  if (item.draft) return <GitPullRequestDraft size={size} aria-hidden className="shrink-0 text-muted" />;
  return <GitPullRequest size={size} aria-hidden className="shrink-0 text-ok-text" />;
}

const CHECKS = {
  pass: { icon: CircleCheck, text: 'Checks passing', tone: 'text-ok-text' },
  fail: { icon: CircleX, text: 'Checks failing', tone: 'text-danger-text' },
  pending: { icon: Loader2, text: 'Checks running', tone: 'text-warn-text' },
  none: { icon: MinusCircle, text: 'No checks', tone: 'text-muted' },
} as const;

export function ChecksTally({ checks, withText = false }: { checks: NonNullable<RadarItem['checks']>; withText?: boolean }) {
  const c = CHECKS[checks];
  const Icon = c.icon;
  return (
    <span className={cn('inline-flex items-center gap-1 text-[12px]', c.tone)} title={c.text}>
      <Icon size={13} aria-hidden className={checks === 'pending' ? 'animate-spin' : ''} />
      {withText ? <span>{c.text}</span> : <span className="sr-only">{c.text}</span>}
    </span>
  );
}

export const REVIEW_TEXT: Record<string, string> = { approved: 'Approved', changes_requested: 'Changes requested', review_required: 'Review needed' };

const TASK_TEXT = { queued: 'Queued', working: 'In progress', ready: 'Ready' } as const;
/** Where this home's work stands on an item, naming the task that refers to it. */
export function TaskBadge({ item }: { item: Pick<RadarItem, 'task'> }) {
  const t = item.task;
  return (
    <Badge tone={t?.state === 'working' ? 'accent' : 'info'} className="max-w-full">
      <ListChecks size={11} aria-hidden className="shrink-0" />
      <span className="truncate">{t ? `${TASK_TEXT[t.state]} · ${t.id}` : 'Queued'}</span>
    </Badge>
  );
}
