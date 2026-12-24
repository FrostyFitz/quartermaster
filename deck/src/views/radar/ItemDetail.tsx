/*
 * Radar detail pane.
 * The order of the pane (sticky header with state and title, an action bar, an
 * AI-style summary card, the description, checks and review threads, then one
 * timeline with a comment box at its foot) follows Kiro Crew's issue-radar
 * IssueDetail and PrDetail (https://github.com/kirodotdev/kirocrew, Copyright
 * Amazon.com, Inc. or its affiliates, Apache License 2.0; see
 * ../../../licenses/Apache-2.0 and ../../../NOTICE).
 * Modified: written for this deck's data. The summary is requested from
 * Quartermaster through the inbox rather than from a model, text is rendered as
 * markdown, and merging goes through a Cancel/Merge confirmation showing the pull request.
 */
import { Markdown } from '../../components/Markdown';
import * as Dialog from '@radix-ui/react-dialog';
import { ArrowLeft, BellRing, Check, CircleCheck, CircleX, GitMerge, ListChecks, Loader2, Milestone, MessageSquare, RotateCw, Sparkles, Tag, ThumbsUp, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Badge, Button, EmptyState, ErrorNotice, Meta, SectionTitle, UrlLink } from '../../components/ui';
import { postJson } from '../../lib/api';
import { cn } from '../../lib/cn';
import { ago } from '../../lib/time';
import type { MergeOutcome, RadarDetail, RadarLabel, TimelineEntry } from '../../lib/types';
import { ChecksTally, ItemIcon, LabelChip, REVIEW_TEXT, TaskBadge } from './bits';

type Notice = { tone: 'ok' | 'warn' | 'error'; text: string } | null;
const STATE_TEXT = { open: 'Open', closed: 'Closed', merged: 'Merged' } as const;
const STATE_TONE = { open: 'ok', closed: 'danger', merged: 'info' } as const;

function Panel({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <SectionTitle title={title} count={count} />
      {children}
    </section>
  );
}

const Body = Markdown;

function SummaryCard({ d, onAsk, busy }: { d: RadarDetail; onAsk: () => void; busy: boolean }) {
  const s = d.summary;
  return (
    <section aria-labelledby="sum-h" className="rounded-xl border border-accent/30 bg-accent-subtle/30 p-4">
      <div className="mb-2 flex items-center gap-2">
        <Sparkles size={15} aria-hidden className="text-accent" />
        <h2 id="sum-h" className="text-[15px] font-semibold text-text-strong">Summary from Quartermaster</h2>
        {s.state === 'ready' && <span className="ml-auto text-[12px] text-muted">{ago(s.at)}</span>}
      </div>
      {s.state === 'none' && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 basis-56 text-[13px] text-muted">Quartermaster can write a short summary. Everything below works without it.</p>
          <Button variant="ghost" onClick={onAsk} disabled={busy} className="border border-border">Ask for a summary</Button>
        </div>
      )}
      {s.state === 'asked' && (
        <p role="status" className="flex items-center gap-2 text-[13px] text-muted">
          <Loader2 size={14} aria-hidden className="animate-spin" /> Asked Quartermaster. The answer appears here when it replies.
        </p>
      )}
      {s.state === 'ready' && (
        <>
          <Body text={s.text} />
          {s.outdated && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[12.5px] text-warn-text">
              <span>This was written before the latest activity.</span>
              <Button variant="ghost" onClick={onAsk} disabled={busy} className="min-h-9 border border-border">Ask again</Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function LabelsDialog({ d, all, onClose, onSave }: { d: RadarDetail; all: RadarLabel[]; onClose: () => void; onSave: (add: string[], remove: string[]) => void }) {
  const has = new Set(d.labels.map((l) => l.name));
  const [chosen, setChosen] = useState(has);
  const [extra, setExtra] = useState<RadarLabel[]>([]);
  const [fresh, setFresh] = useState('');
  const names = [...new Map([...all, ...d.labels, ...extra].map((l) => [l.name, l])).values()].sort((a, b) => a.name.localeCompare(b.name));
  const addFresh = () => {
    const name = fresh.trim();
    if (!name) return;
    setExtra((x) => [...x, { name, color: null }]);
    setChosen((c) => new Set(c).add(name));
    setFresh('');
  };
  const add = [...chosen].filter((n) => !has.has(n));
  const remove = [...has].filter((n) => !chosen.has(n));
  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content aria-describedby={undefined} className="fixed left-1/2 top-1/2 z-50 flex max-h-[85vh] w-[min(92vw,420px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl border border-border bg-bg-elevated p-4 shadow-lg">
          <Dialog.Title className="mb-3 text-[15px] font-semibold text-text-strong">Labels on #{d.number}</Dialog.Title>
          {names.length === 0 ? <p className="text-[13px] text-muted">This repository has no {d.forge === 'azure' ? 'tags' : 'labels'} yet.</p> : (
            <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
              {names.map((l) => (
                <li key={l.name}>
                  <label className="flex min-h-10 items-center gap-2.5 rounded-md px-2 text-[13px] hover:bg-bg-hover/60">
                    <input type="checkbox" checked={chosen.has(l.name)} onChange={(e) => setChosen((c) => { const n = new Set(c); if (e.target.checked) n.add(l.name); else n.delete(l.name); return n; })} className="h-4 w-4 accent-[var(--accent)]" />
                    <LabelChip label={l} />
                  </label>
                </li>
              ))}
            </ul>
          )}
          {d.forge === 'azure' && (
            <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); addFresh(); }}>
              <input aria-label="New tag" value={fresh} onChange={(e) => setFresh(e.target.value)} maxLength={50} placeholder="New tag" className="min-h-10 min-w-0 flex-1 rounded-md border border-border bg-card px-2.5 text-[13px] text-text focus:border-accent" />
              <Button type="submit" variant="ghost" className="border border-border" disabled={!fresh.trim()}>Add</Button>
            </form>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button disabled={!add.length && !remove.length} onClick={() => onSave(add, remove)}>Save labels</Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function MergeDialog({ d, onClose, onMerged }: { d: RadarDetail; onClose: () => void; onMerged: (out: MergeOutcome) => void }) {
  const name = `${d.repo}#${d.number}`;
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setRefusal(null);
    try {
      const out = await postJson<MergeOutcome>('/api/radar/action', { repo: d.repo, kind: d.kind, number: d.number, action: 'merge' });
      onMerged(out);
    } catch (err) {
      setRefusal(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog.Root open onOpenChange={(o) => !o && !busy && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content aria-describedby="merge-desc" className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[min(92vw,460px)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-bg-elevated p-4 shadow-lg">
          <Dialog.Title className="mb-1 text-[15px] font-semibold text-text-strong">Merge {name}</Dialog.Title>
          <p id="merge-desc" className="mb-3 break-words text-[13px] text-muted">{d.title}</p>
          <div className="mb-3 flex flex-wrap items-center gap-2">{d.checks && <ChecksTally checks={d.checks} withText />}{d.review && REVIEW_TEXT[d.review] && <Badge>{REVIEW_TEXT[d.review]}</Badge>}</div>
          <p className="mb-3 text-[12.5px] text-muted">Quartermaster’s merge command checks that every check is green and has reported, and refuses otherwise. Its reason is shown here.</p>
          <div className="space-y-3">
            {refusal && <ErrorNotice message={refusal} />}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
              <Button type="button" onClick={go} disabled={busy}>{busy ? <Loader2 size={14} aria-hidden className="animate-spin" /> : <GitMerge size={14} aria-hidden />} Merge</Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Entry({ e }: { e: TimelineEntry }) {
  if (e.type === 'event') {
    return <li className="flex gap-2 px-1 text-[12.5px] text-muted"><span aria-hidden className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-border-strong" /><span className="min-w-0 break-words"><strong className="font-medium text-text">{e.who ?? 'Someone'}</strong> {e.text} · {ago(e.at)}</span></li>;
  }
  return (
    <li className="rounded-lg border border-border bg-bg/40 p-3">
      <div className="mb-1 flex flex-wrap items-center gap-x-2 text-[12.5px] text-muted">
        <strong className="font-medium text-text-strong">{e.who ?? 'Someone'}</strong>
        {e.type === 'review' && <Badge tone={e.verdict === 'approved' ? 'ok' : e.verdict === 'requested changes' ? 'warn' : 'neutral'}>{e.verdict}</Badge>}
        <span>{ago(e.at)}</span>
      </div>
      {e.body ? <Body text={e.body} /> : null}
    </li>
  );
}

export function ItemDetail({ detail: d, error, loading, onBack, onChanged, allLabels }: { detail: RadarDetail | null; error: string | null; loading: boolean; onBack: () => void; onChanged: () => void; allLabels: RadarLabel[] }) {
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'labels' | 'merge' | null>(null);
  const [comment, setComment] = useState('');
  const key = d ? `${d.repo}#${d.number}` : '';
  useEffect(() => { setNotice(null); setComment(''); setDialog(null); }, [key]);

  const back = (
    <button type="button" onClick={onBack} className="-ml-1 mb-2 flex min-h-10 items-center gap-1.5 rounded-md px-1 text-[13px] text-muted hover:text-text md:hidden">
      <ArrowLeft size={16} aria-hidden /> Back to the list
    </button>
  );
  if (!d) {
    return (
      <div className="h-full overflow-y-auto px-4 py-4">
        {back}
        {error ? <ErrorNotice message={error} /> : loading ? <EmptyState icon={Loader2} title="Loading" /> : <EmptyState icon={MessageSquare} title="Pick an issue or pull request" hint="Its description, checks, review threads and timeline show here." />}
      </div>
    );
  }

  const act = async (action: string, label: string, extra: Record<string, unknown> = {}) => {
    setBusy(action);
    setNotice(null);
    try {
      await postJson('/api/radar/action', { repo: d.repo, kind: d.kind, number: d.number, action, ...extra });
      setNotice({ tone: 'ok', text: label });
      onChanged();
      return true;
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof Error ? e.message : String(e) });
      return false;
    } finally {
      setBusy(null);
    }
  };
  const askSummary = async () => {
    setBusy('summary');
    try {
      await postJson('/api/radar/summary', { repo: d.repo, kind: d.kind, number: d.number });
      onChanged();
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };
  const isPr = d.kind === 'pr';
  const open = d.state === 'open';
  const bar = 'min-h-10 border border-border';

  return (
    <div className="h-full overflow-y-auto scroll-pane">
      <div className="md:sticky top-0 z-10 border-b border-border bg-bg/95 px-4 pb-3 pt-3 backdrop-blur">
        {back}
        <div className="flex flex-wrap items-center gap-1.5">
          <ItemIcon item={d} />
          <Badge tone={STATE_TONE[d.state]}>{d.draft ? 'Draft' : STATE_TEXT[d.state]}</Badge>
          {d.ready && <Badge tone="accent"><BellRing size={11} aria-hidden /> Ready for you</Badge>}
          {(d.task || d.queued) && <TaskBadge item={d} />}
          {d.milestone && <Badge><Milestone size={11} aria-hidden /> {d.milestone}</Badge>}
          {isPr && d.review && REVIEW_TEXT[d.review] && <Badge tone={d.review === 'approved' ? 'ok' : 'warn'}>{REVIEW_TEXT[d.review]}</Badge>}
          {isPr && d.checks && <ChecksTally checks={d.checks} withText />}
          {!d.canWrite && <Badge>Read-only access</Badge>}
        </div>
        <h2 className="mt-1.5 break-words text-[19px] font-bold leading-snug text-text-strong">{d.title} <span className="font-normal text-muted">#{d.number}</span></h2>
        <div className="mt-1 text-[12.5px] text-muted">{d.repo} · opened {ago(d.createdAt)}{d.author ? ` by ${d.author}` : ''} · updated {ago(d.updatedAt)}</div>
        {isPr && d.branch && <div className="mt-0.5 break-all font-mono text-[12px] text-muted">{d.branch} → {d.base}{d.additions !== undefined && ` · +${d.additions} −${d.deletions} in ${d.files} file${d.files === 1 ? '' : 's'}`}</div>}
        <div className="mt-1"><UrlLink url={d.url} /></div>
        <div role="toolbar" aria-label="Actions" className="mt-3 flex flex-wrap gap-2">
          <Button variant="ghost" className={bar} onClick={() => setDialog('labels')} disabled={!!busy}><Tag size={14} aria-hidden /> Labels</Button>
          {open ? (
            <Button variant="ghost" className={bar} onClick={() => act('close', `Closed #${d.number}`)} disabled={!!busy}><X size={14} aria-hidden /> Close</Button>
          ) : d.state === 'closed' ? (
            <Button variant="ghost" className={bar} onClick={() => act('reopen', `Reopened #${d.number}`)} disabled={!!busy}>Reopen</Button>
          ) : null}
          <Button variant="ghost" className={bar} onClick={() => act('queue', d.queued ? 'It is already on the queue.' : 'Queued, and Quartermaster has been told to start a worker on it.')} disabled={!!busy || d.queued}><ListChecks size={14} aria-hidden /> {d.queued ? 'Queued' : 'Queue for a worker'}</Button>
          {isPr && open && (
            <>
              <Button variant="ghost" className={bar} onClick={() => act('approve', `Approved #${d.number}`)} disabled={!!busy}><ThumbsUp size={14} aria-hidden /> Approve</Button>
              <Button variant="ghost" className={bar} onClick={() => act('rerun', 'Re-running the failed checks.')} disabled={!!busy || d.checks !== 'fail'}><RotateCw size={14} aria-hidden /> Re-run failed checks</Button>
              <Button className="min-h-10" aria-describedby={d.mergeBlocked ? 'merge-why' : undefined} onClick={() => setDialog('merge')} disabled={!!busy || !!d.mergeBlocked}><GitMerge size={14} aria-hidden /> Merge…</Button>
            </>
          )}
        </div>
        {isPr && open && d.mergeBlocked && <p id="merge-why" className="mt-2 text-[12px] text-muted"><strong className="font-medium text-text">Merge is unavailable.</strong> {d.mergeBlocked}</p>}
        <div aria-live="polite" className="mt-2 empty:hidden">
          {notice?.tone === 'error' && <ErrorNotice message={notice.text} />}
          {notice?.tone === 'warn' && <p role="status" className="text-[13px] text-warn-text">{notice.text}</p>}
          {notice?.tone === 'ok' && <p role="status" className="flex items-center gap-1.5 text-[13px] text-ok-text"><Check size={14} aria-hidden /> {notice.text}</p>}
        </div>
      </div>

      <div className="space-y-4 px-4 py-4">
        {d.labels.length > 0 && <ul aria-label="Labels" className="flex flex-wrap gap-1.5">{d.labels.map((l) => <li key={l.name}><LabelChip label={l} /></li>)}</ul>}
        <SummaryCard d={d} onAsk={askSummary} busy={busy === 'summary'} />
        <Panel title="Description">{d.body.trim() ? <Body text={d.body} /> : <Meta>No description was written.</Meta>}</Panel>
        {isPr && d.reviewers && d.reviewers.length > 0 && (
          <Panel title="Reviewers" count={d.reviewers.length}>
            <ul className="divide-y divide-border">
              {d.reviewers.map((r, i) => (
                <li key={i} className="flex min-h-10 items-center gap-2 py-1.5 text-[13px]">
                  <span className="min-w-0 flex-1 truncate">{r.name ?? 'Someone'}{r.required ? <span className="text-muted"> · required</span> : null}</span>
                  <Badge tone={r.vote >= 5 ? 'ok' : r.vote < 0 ? 'warn' : undefined}>{r.verdict}</Badge>
                </li>
              ))}
            </ul>
          </Panel>
        )}
        {isPr && d.checkRuns && d.checkRuns.length > 0 && (
          <Panel title="Checks" count={d.checkRuns.length}>
            {d.checksIncomplete && <p role="status" className="mb-2 text-[12.5px] text-warn-text">Not every check is listed: there are more than 100, so some checks or newer reruns are missing. Open the pull request to see them all.</p>}
            <ul className="divide-y divide-border">
              {d.checkRuns.map((c, i) => (
                <li key={`${i} ${c.name}`} className="flex min-h-10 items-center gap-2 py-1.5 text-[13px]">
                  {c.result === 'pass' ? <CircleCheck size={15} aria-hidden className="shrink-0 text-ok-text" /> : c.result === 'fail' ? <CircleX size={15} aria-hidden className="shrink-0 text-danger-text" /> : <Loader2 size={15} aria-hidden className="shrink-0 animate-spin text-warn-text" />}
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  <span className={cn('shrink-0 text-[12px]', c.result === 'fail' ? 'text-danger-text' : 'text-muted')}>{c.result === 'pass' ? 'Passed' : c.result === 'fail' ? 'Failed' : 'Running'}{c.detail && c.result !== 'pass' ? ` (${c.detail})` : ''}</span>
                </li>
              ))}
            </ul>
          </Panel>
        )}
        {isPr && d.threads && d.threads.length > 0 && (
          <Panel title="Review threads" count={d.threads.length}>
            <ul className="space-y-3">
              {d.threads.map((t, i) => (
                <li key={i} className="rounded-lg border border-border bg-bg/40 p-3">
                  <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[12px] text-muted">
                    <span className="min-w-0 break-all font-mono">{t.path}{t.line ? `:${t.line}` : ''}</span>
                    <Badge tone={t.resolved ? 'ok' : 'warn'}>{t.resolved ? 'Resolved' : 'Open'}</Badge>
                    {t.outdated && <Badge>Outdated</Badge>}
                  </div>
                  <ul className="space-y-2">{t.comments.map((c, j) => <li key={j}><div className="text-[12.5px] text-muted"><strong className="font-medium text-text-strong">{c.who ?? 'Someone'}</strong> · {ago(c.at)}</div><Body text={c.body} /></li>)}</ul>
                </li>
              ))}
            </ul>
          </Panel>
        )}
        <Panel title="Timeline" count={d.timeline.length}>
          {d.timeline.length === 0 ? <Meta>Nothing has happened here yet.</Meta> : <ul className="space-y-2">{d.timeline.map((e, i) => <Entry key={i} e={e} />)}</ul>}
          <form
            className="mt-4 space-y-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await act('comment', 'Comment posted.', { body: comment })) setComment('');
            }}
          >
            <label className="block text-[13px] font-medium text-text-strong" htmlFor="radar-comment">Add a comment</label>
            <textarea id="radar-comment" value={comment} onChange={(e) => setComment(e.target.value)} rows={3} className="min-h-24 w-full resize-y rounded-lg border border-border bg-card p-2.5 text-[13.5px] placeholder:text-muted focus:border-accent" placeholder={`Write on ${d.forge === 'azure' ? 'Azure DevOps' : 'GitHub'} as yourself`} />
            <div className="flex justify-end"><Button type="submit" disabled={!!busy || !comment.trim()}>{busy === 'comment' ? <Loader2 size={14} aria-hidden className="animate-spin" /> : null} Comment</Button></div>
          </form>
        </Panel>
      </div>

      {dialog === 'labels' && <LabelsDialog d={d} all={allLabels} onClose={() => setDialog(null)} onSave={(add, remove) => { setDialog(null); void act('label', 'Labels updated.', { add, remove }); }} />}
      {dialog === 'merge' && <MergeDialog d={d} onClose={() => setDialog(null)} onMerged={(out) => { setDialog(null); setNotice(out.notified === false ? { tone: 'warn', text: out.warning ?? `Merged ${key}, but Quartermaster could not be notified; tell it in chat.` } : { tone: 'ok', text: `Merged ${key}. Quartermaster has been notified and will clean up.` }); onChanged(); }} />}
    </div>
  );
}
