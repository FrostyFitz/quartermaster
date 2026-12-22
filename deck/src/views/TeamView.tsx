// Team reviews: teammates' open spec pull requests in the spec repository, and one read view with comments and a GitHub review.
// The server (server/team.mjs) does every GitHub call as the viewer's own account; approving here never merges.
import { ArrowLeft, Check, ExternalLink, RefreshCw, Users, X } from 'lucide-react';
import { useId, useState } from 'react';
import { Markdown } from '../components/Markdown';
import { Page } from '../components/Page';
import { Badge, Button, Card, EmptyState, ErrorNotice, ListSkeleton, Meta } from '../components/ui';
import { postJson, useResource } from '../lib/api';
import { deckPaths } from '../lib/paths';
import { Link } from '../lib/router';
import { ago } from '../lib/time';
import type { TeamItem, TeamList, TeamReviewer, TeamView } from '../lib/types';
import { CommentBox, Comments, LineForm, LineThread, STATE } from '../spec/Review';

const FIELD = 'w-full rounded-md border border-border bg-bg p-2.5 text-[13px] text-text';
const MAX = 1500;
const tone = (v: TeamReviewer['verdict']) => (v === 'approved' ? 'ok' : 'warn');
const teamPath = (repo: string, number: number) => `${deckPaths.team}/${repo}/${number}`;
const api = (repo: string, number: number) => `/api/team/${repo}/${number}`;
const dataUri = (svg: string) => `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;

function Reviewers({ list }: { list: TeamReviewer[] }) {
  if (!list.length) return <Meta>No reviews yet</Meta>;
  return <>{list.map((v) => <Badge key={v.who} tone={tone(v.verdict)}>{v.who} {v.verdict}</Badge>)}</>;
}

export function TeamListView() {
  const res = useResource<TeamList>('/api/team', 30_000);
  const d = res.data;
  const refresh = <Button variant="ghost" className="border border-border-strong" onClick={() => res.refresh()}><RefreshCw size={15} aria-hidden />Refresh the list</Button>;
  const back = <Link to={deckPaths.spec} className="text-[13px] text-accent hover:underline">Go to your Spec page</Link>;
  return (
    <Page title="Team reviews" subtitle="Spec pull requests your teammates opened in the spec repository. Read one, comment, and approve it on GitHub from here." actions={d?.enabled ? refresh : undefined}>
      {res.error && !d && <ErrorNotice message={res.error} />}
      {!d && !res.error && <ListSkeleton count={3} />}
      {d && !d.enabled && (
        <Card><EmptyState icon={Users} title="Team reviews need a spec repository" hint={d.message}>{back}</EmptyState></Card>
      )}
      {d?.enabled && d.error && <><ErrorNotice message={d.error} />{refresh}</>}
      {d?.enabled && d.errors?.map((e) => <ErrorNotice key={e} message={e} />)}
      {d?.enabled && !d.error && d.items.length === 0 && (
        <Card>
          <EmptyState icon={Users} title="No teammate's spec is waiting for review" hint={`Open spec pull requests from other people in ${d.repos.join(', ')} show up here. Yours stay on your Spec page.`}>
            <div className="flex items-center gap-3">{refresh}{back}</div>
          </EmptyState>
        </Card>
      )}
      {d?.enabled && d.items.length > 0 && (
        <ul className="space-y-2.5">
          {d.items.map((it: TeamItem) => (
            <li key={`${it.repo}#${it.number}`}>
              <Link to={teamPath(it.repo, it.number)} className="group/card block rounded-xl focus-visible:outline-offset-0">
                <Card className="transition-colors group-hover/card:border-border-strong group-hover/card:bg-bg-hover/30">
                  <div className="space-y-2">
                    <div className="font-medium text-text-strong">{it.title}</div>
                    <div className="flex flex-wrap items-center gap-1.5"><Reviewers list={it.reviewers} /></div>
                    <Meta>{[`${it.repo}#${it.number}`, it.author ? `by ${it.author}` : null, it.project, `active ${ago(it.updatedAt)}`].filter(Boolean).join(' · ')}</Meta>
                  </div>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

function ReviewActions({ v, refresh }: { v: TeamView; refresh: () => void }) {
  const id = useId();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<null | 'approve' | 'request-changes'>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const submit = async (event: 'approve' | 'request-changes') => {
    setBusy(event);
    setError(null);
    setDone(null);
    try {
      await postJson(`${api(v.repo, v.number)}/review`, { event, body: event === 'request-changes' ? reason : undefined });
      setDone(event === 'approve' ? `You approved this on GitHub. ${v.author ?? 'The owner'} sees it on their Spec page; only they can approve the spec by merging it.` : `You asked for changes on GitHub. ${v.author ?? 'The owner'} sees your reason on the pull request.`);
      if (event === 'request-changes') setReason('');
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-[15px] font-semibold text-text-strong">Your review</h2>
        {v.myReview && <Badge tone={tone(v.myReview)}>You {v.myReview}</Badge>}
      </div>
      {v.state !== 'open' ? (
        <p role="status" className="rounded-md bg-warn-subtle px-2.5 py-1.5 text-[12.5px] text-warn-text">This pull request is {v.state}, so it can no longer be reviewed. <Link to={deckPaths.team} className="underline">Back to Team reviews</Link></p>
      ) : (
        <>
          <Meta>Posted to the pull request as a GitHub review under your account ({v.viewer}). It does not merge anything: only {v.author ?? 'the owner'} approves the spec, by merging it, so your approval cannot start their build.</Meta>
          <div className="space-y-1.5">
            <label htmlFor={id} className="text-[13px] font-medium text-text-strong">What should change (needed to request changes)</label>
            <textarea id={id} rows={3} value={reason} maxLength={MAX} onChange={(e) => setReason(e.target.value)} className={`${FIELD} resize-y`} />
            <Meta>{reason.length}/{MAX}</Meta>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={!!busy} onClick={() => void submit('approve')}><Check size={15} aria-hidden />{busy === 'approve' ? 'Sending your approval to GitHub…' : 'Approve on GitHub'}</Button>
            <Button variant="ghost" className="border border-border-strong" disabled={!!busy || !reason.trim()} onClick={() => void submit('request-changes')}><X size={15} aria-hidden />{busy === 'request-changes' ? 'Sending your request to GitHub…' : 'Request changes'}</Button>
            {!reason.trim() && <Meta>Write what should change to turn on Request changes.</Meta>}
          </div>
        </>
      )}
      {done && <p role="status" className="rounded-md bg-ok-subtle px-2.5 py-1.5 text-[12.5px] text-ok-text">{done}</p>}
      {error && <p role="alert" className="rounded-md bg-danger-subtle px-2.5 py-1.5 text-[12.5px] text-danger-text">{error}</p>}
    </Card>
  );
}

export function TeamReviewView({ repo, number }: { repo: string; number: number }) {
  const res = useResource<TeamView>(api(repo, number), 20_000);
  const v = res.data;
  const endpoint = `${api(repo, number)}/comments`;
  const open = v?.review.state === 'open';
  const [stateTone, stateLabel] = STATE[v?.review.state ?? 'open']!;
  return (
    <Page title={v?.title ?? 'Team review'} subtitle={v ? `${repo}#${number} · by ${v.author ?? 'someone'}${v.project ? ` · ${v.project}` : ''}` : undefined} actions={<Link to={deckPaths.team} className="inline-flex items-center gap-1 text-[13px] text-accent hover:underline"><ArrowLeft size={14} aria-hidden />Back to Team reviews</Link>}>
      {res.error && !v && (
        <>
          <ErrorNotice message={res.error} />
          <Link to={deckPaths.team} className="text-[13px] text-accent hover:underline">Back to Team reviews</Link>
        </>
      )}
      {!v && !res.error && <ListSkeleton count={3} />}
      {v && (
        <div className="space-y-4">
          <Card className="flex flex-wrap items-center gap-2">
            <Badge tone={stateTone}>{stateLabel}</Badge>
            <Reviewers list={v.reviewers} />
            <a href={v.url} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 text-[13px] text-accent hover:underline">Open the review on GitHub<ExternalLink size={12} aria-hidden /></a>
          </Card>
          <Card className="space-y-2"><h2 className="text-[15px] font-semibold text-text-strong">Spec</h2><Markdown text={v.files.spec.content} /></Card>
          {v.files.tool.map((f) => <Card key={f.path} className="space-y-2"><h2 className="font-mono text-[14px] font-semibold text-text-strong">{f.path}</h2>{f.path.endsWith('.md') ? <Markdown text={f.content} /> : <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[12.5px] text-text">{f.content}</pre>}</Card>)}
          <Card className="space-y-2"><h2 className="text-[15px] font-semibold text-text-strong">Unit testing</h2><Markdown text={v.files.testing.content} /></Card>
          {v.files.report && <Card className="space-y-2"><h2 className="text-[15px] font-semibold text-text-strong">Tests built</h2><Markdown text={v.files.report.content} /></Card>}
          {v.drawings.map((dr) => {
            const threads = v.review.threads.filter((t) => t.kind === 'diagram' && t.diagram === dr.id);
            return (
              <Card key={dr.id} className="space-y-3">
                <h2 className="text-[15px] font-semibold text-text-strong">{dr.title}</h2>
                {dr.svg ? <img src={dataUri(dr.svg)} alt={dr.title} className="max-w-full rounded-md border border-border bg-white" /> : <Meta>This drawing has no picture on the pull request.</Meta>}
                {threads.length === 0 && <Meta>No comments on this drawing yet.</Meta>}
                {threads.map((t) => <Comments key={t.id} thread={t} />)}
                {open && <CommentBox endpoint={endpoint} label="Comment on this drawing" on={{ kind: 'diagram', diagram: dr.id }} refresh={res.refresh} rows={2} />}
              </Card>
            );
          })}
          <Card className="space-y-3">
            <h2 className="text-[15px] font-semibold text-text-strong">Comments</h2>
            {v.review.threads.filter((t) => t.kind === 'line').map((t) => <LineThread key={t.id} endpoint={endpoint} open={open} thread={t} refresh={res.refresh} />)}
            {v.review.threads.filter((t) => t.kind === 'general').map((t) => <Comments key={t.id} thread={t} />)}
            {v.review.threads.length === 0 && <Meta>No comments yet.</Meta>}
            {open && (
              <div className="space-y-4 border-t border-border pt-3">
                <CommentBox endpoint={endpoint} label="Comment on the whole spec" on={{ kind: 'general' }} refresh={res.refresh} />
                <LineForm endpoint={endpoint} refresh={res.refresh} files={['spec.md', 'testing.md', ...v.files.tool.map((f) => f.path)]} note="Enter the line number first; the comment is posted on that line of the pull request." />
              </div>
            )}
          </Card>
          <ReviewActions v={v} refresh={res.refresh} />
        </div>
      )}
    </Page>
  );
}
