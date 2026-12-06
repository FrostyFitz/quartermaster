import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Page } from '../components/Page';
import { Badge, Button, Card, EmptyState, ErrorNotice, ListSkeleton, Meta, UrlLink } from '../components/ui';
import { useResource } from '../lib/api';
import { cn } from '../lib/cn';

type Tone = 'neutral' | 'ok' | 'warn' | 'danger' | 'info';
interface Platform { state: string; url?: string; at?: string; error?: string; note?: string }
interface Post { id: string; title: string; kind: string; caption: string; hasThumb: boolean }
interface Day { date: string; posts: Post[]; flag: 'two-posts' | 'no-post' | null; fb: Platform | null; ig: Platform | null }
interface Calendar { today: string; days: Day[]; facebookError: string | null; instagramError: string | null }

const LABEL: Record<string, [string, Tone]> = {
  posted: ['posted', 'ok'], scheduled: ['scheduled', 'info'], armed: ['timer armed', 'info'], failed: ['failed', 'danger'],
  missing: ['not scheduled', 'warn'], ran: ['ran, no link', 'warn'], none: ['no record', 'neutral'], unknown: ['unknown', 'neutral'],
};
const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const monthOf = (d: string) => d.slice(0, 7);
const monthTitle = (m: string) => new Date(`${m}-01T12:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayTitle = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
const shiftMonth = (m: string, n: number) => { const d = new Date(`${m}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };

function Chip({ name, p }: { name: string; p: Platform | null }) {
  if (!p) return null;
  const [text, tone] = LABEL[p.state] ?? [p.state, 'neutral' as Tone];
  return <Badge tone={tone}>{name} {text}</Badge>;
}

function Thumb({ post, className }: { post: Post; className?: string }) {
  return post.hasThumb
    ? <img src={`/api/posts/thumb/${encodeURIComponent(post.id)}`} alt="" loading="lazy" className={cn('rounded-md bg-bg-hover object-cover', className)} />
    : <div aria-hidden className={cn('rounded-md bg-bg-hover', className)} />;
}

function FlagBadge({ day }: { day: Day }) {
  if (day.flag === 'no-post') return <Badge tone="warn">No post</Badge>;
  if (day.flag === 'two-posts') return <Badge tone="warn">Two posts</Badge>;
  return null;
}

function Detail({ day }: { day: Day }) {
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold text-text-strong">{dayTitle(day.date)}</h2>
        <FlagBadge day={day} />
      </div>
      {day.posts.length === 0 && <p className="text-sm text-muted">Nothing is planned for this day.</p>}
      {day.posts.map((p) => (
        <div key={p.id} className="flex gap-3 border-t border-border pt-3 first:border-t-0 first:pt-0 max-sm:flex-col">
          <Thumb post={p} className="h-40 w-40 shrink-0 max-sm:w-full" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="font-medium text-text-strong">{p.title} <Meta>{p.kind}</Meta></div>
            <div className="flex flex-wrap gap-1.5"><Chip name="Facebook" p={day.fb} /><Chip name="Instagram" p={day.ig} /></div>
            {[['Facebook', day.fb], ['Instagram', day.ig]].map(([n, pl]) => {
              const x = pl as Platform | null;
              return x && (x.url || x.error || x.at) ? (
                <div key={n as string} className="space-y-0.5 text-[12.5px]">
                  {x.at && <Meta>{n as string}: {new Date(x.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</Meta>}
                  {x.url && <UrlLink url={x.url} />}
                  {x.error && <p className="text-danger-text">{x.error}</p>}
                </div>
              ) : null;
            })}
            <p className="whitespace-pre-wrap break-words text-sm text-text">{p.caption || 'No caption file.'}</p>
          </div>
        </div>
      ))}
    </Card>
  );
}

export function PostsView() {
  const { data, error } = useResource<Calendar>('/api/posts', 60_000);
  const [month, setMonth] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const months = useMemo(() => [...new Set((data?.days ?? []).map((d) => monthOf(d.date)))], [data]);
  useEffect(() => {
    if (data && !month) setMonth(months.includes(monthOf(data.today)) ? monthOf(data.today) : months.at(-1) ?? null);
  }, [data, month, months]);

  const byDate = useMemo(() => new Map((data?.days ?? []).map((d) => [d.date, d])), [data]);
  const inMonth = (data?.days ?? []).filter((d) => month && monthOf(d.date) === month);
  const selected = picked ? byDate.get(picked) : undefined;
  const cells = useMemo(() => {
    if (!month) return [];
    const first = new Date(`${month}-01T12:00:00Z`);
    const n = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    return [...Array(first.getUTCDay()).fill(null), ...Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  }, [month]);

  return (
    <Page wide title="Posts" subtitle="Every scheduled social post, one a day at 6 PM Eastern, with where each stands on Facebook and Instagram.">
      {error && !data && <ErrorNotice message={error} />}
      {!data && !error && <ListSkeleton />}
      {data?.facebookError && <ErrorNotice message={`${data.facebookError}. Facebook states are shown as unknown.`} />}
      {data?.instagramError && <ErrorNotice message={data.instagramError} />}
      {data && data.days.length === 0 && (
        <Card><EmptyState icon={CalendarDays} title="No post folders found" hint="Folders named like 2026-12-06 Title under ~/Videos/Reels appear here." /></Card>
      )}
      {data && month && (
        <>
          <div className="flex items-center gap-2">
            <Button variant="ghost" aria-label="Previous month" disabled={!months.includes(shiftMonth(month, -1))} onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft size={16} /></Button>
            <h2 className="min-w-40 text-center text-lg font-semibold text-text-strong">{monthTitle(month)}</h2>
            <Button variant="ghost" aria-label="Next month" disabled={!months.includes(shiftMonth(month, 1))} onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight size={16} /></Button>
          </div>

          <div className="hidden grid-cols-7 gap-2 md:grid" role="grid" aria-label={monthTitle(month)}>
            {WEEK.map((w) => <div key={w} className="px-1 text-[12px] font-medium text-muted">{w}</div>)}
            {cells.map((date, i) => {
              const d = date ? byDate.get(date) : undefined;
              if (!date) return <div key={`b${i}`} />;
              const p = d?.posts[0];
              return (
                <button
                  key={date}
                  type="button"
                  onClick={() => setPicked(date)}
                  aria-pressed={picked === date}
                  className={cn('flex min-h-36 min-w-0 flex-col gap-1.5 rounded-lg border bg-card p-2 text-left transition-colors hover:bg-bg-hover/60',
                    picked === date ? 'border-accent' : 'border-border', date === data.today && 'ring-1 ring-accent', !d && 'opacity-50')}
                >
                  <span className="flex items-center justify-between text-[12px] font-semibold text-muted"><span>{Number(date.slice(8))}</span>{d && <FlagBadge day={d} />}</span>
                  {p && d && (
                    <>
                      <Thumb post={p} className="h-14 w-full" />
                      <span className="line-clamp-2 text-[12px] font-medium leading-4 text-text-strong">{p.title}{d.posts.length > 1 ? ` +${d.posts.length - 1}` : ''}</span>
                      <span className="mt-auto flex flex-wrap gap-1"><Chip name="FB" p={d.fb} /><Chip name="IG" p={d.ig} /></span>
                    </>
                  )}
                </button>
              );
            })}
          </div>

          <ul className="space-y-2 md:hidden">
            {inMonth.map((d) => (
              <li key={d.date}>
                <button type="button" onClick={() => setPicked(d.date)} aria-pressed={picked === d.date} className={cn('flex w-full gap-3 rounded-lg border bg-card p-2.5 text-left', picked === d.date ? 'border-accent' : 'border-border')}>
                  {d.posts[0] ? <Thumb post={d.posts[0]} className="h-16 w-16 shrink-0" /> : <div aria-hidden className="h-16 w-16 shrink-0 rounded-md border border-dashed border-border" />}
                  <span className="min-w-0 flex-1 space-y-1">
                    <span className="flex items-center gap-2 text-[12px] font-semibold text-muted">{dayTitle(d.date)}<FlagBadge day={d} /></span>
                    {d.posts.map((p) => <span key={p.id} className="block truncate text-sm font-medium text-text-strong">{p.title} <Meta>{p.kind}</Meta></span>)}
                    <span className="flex flex-wrap gap-1"><Chip name="FB" p={d.fb} /><Chip name="IG" p={d.ig} /></span>
                  </span>
                </button>
              </li>
            ))}
          </ul>

          {selected && <Detail day={selected} />}
          {!selected && <p className="text-[12px] text-muted">Pick a day to read its caption. This page is read-only; scheduling is done with the social publisher.</p>}
        </>
      )}
    </Page>
  );
}
