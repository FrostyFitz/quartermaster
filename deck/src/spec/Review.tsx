// The Spec page's review on GitHub: the spec's pull request in the specs repository, its comments, and the owner's replies.
// bin/fm-spec.sh owns every push and merge; the server only posts comments, so a failure here shows GitHub's own message.
import { ExternalLink, MessageSquare, RefreshCw, Send } from 'lucide-react';
import { useId, useState } from 'react';
import { Badge, Button, Card, Meta, type Tone } from '../components/ui';
import { postJson } from '../lib/api';
import { ago } from '../lib/time';
import type { ReviewThread, SpecItem } from '../lib/types';

const MAX = 1500;
const FIELD = 'w-full rounded-md border border-border bg-bg p-2.5 text-[13px] text-text';
export const commentsUrl = (specId: string) => `/api/specs/${encodeURIComponent(specId)}/review/comments`;
export const STATE: Record<string, [Tone, string]> = { open: ['accent', 'Open on GitHub'], merged: ['ok', 'Merged: approved'], closed: ['warn', 'Closed, not approved'], none: ['neutral', 'Not opened yet'], unavailable: ['danger', 'Cannot reach GitHub'] };

type On = { kind: 'line'; file: string; line: number } | { kind: 'diagram'; diagram: string } | { kind: 'general' } | { kind: 'reply'; thread: string };

// Posts one comment through the deck; shows the server's own reason when GitHub or the push refuses it.
function useComment(endpoint: string, refresh: () => void) {
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const send = async (body: string, on: On) => {
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await postJson(endpoint, { body, on });
      setDone(true);
      refresh();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { send, error, done, busy };
}

export function CommentBox({ endpoint, label, on, refresh, rows = 3, extra }: { endpoint: string; label: string; on: On; refresh: () => void; rows?: number; extra?: () => On | string }) {
  const id = useId();
  const [text, setText] = useState('');
  const c = useComment(endpoint, refresh);
  const submit = async () => {
    const target = extra ? extra() : on;
    if (typeof target === 'string') return; // the extra fields explained why they are not ready
    if (await c.send(text, target)) setText('');
  };
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-[13px] font-medium text-text-strong">{label}</label>
      <textarea id={id} rows={rows} value={text} maxLength={MAX} onChange={(e) => setText(e.target.value)} className={`${FIELD} resize-y`} />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" className="border border-border-strong" disabled={c.busy || !text.trim()} onClick={() => void submit()}>
          <Send size={15} aria-hidden />
          {c.busy ? 'Posting to GitHub…' : 'Post comment'}
        </Button>
        <Meta>Posted to the pull request under your GitHub account. {text.length}/{MAX}</Meta>
      </div>
      {c.done && <p role="status" className="text-[12.5px] text-ok-text">Comment posted to GitHub.</p>}
      {c.error && <p role="alert" className="rounded-md bg-danger-subtle px-2.5 py-1.5 text-[12.5px] text-danger-text">{c.error}</p>}
    </div>
  );
}

export function Comments({ thread }: { thread: ReviewThread }) {
  return (
    <ul className="space-y-2">
      {thread.comments.map((c, i) => (
        <li key={i} className="rounded-md bg-bg-hover/40 px-2.5 py-1.5">
          <Meta>{c.author ?? 'Someone'} · {ago(c.at)}</Meta>
          <p className="whitespace-pre-wrap text-[13px] text-text">{c.body}</p>
        </li>
      ))}
    </ul>
  );
}

// Comments pinned to one drawing, with a box for the owner's own.
export function DiagramComments({ item, diagram, refresh }: { item: SpecItem; diagram: string; refresh: () => void }) {
  const r = item.review;
  const threads = r?.threads.filter((t) => t.kind === 'diagram' && t.diagram === diagram) ?? [];
  if (!r || (r.state !== 'open' && !threads.length)) return null;
  return (
    <div className="space-y-2 border-t border-border pt-3">
      <h3 className="text-[13px] font-semibold text-text-strong">Review comments on this drawing</h3>
      {threads.length === 0 && <Meta>No comments on this drawing yet.</Meta>}
      {threads.map((t) => <Comments key={t.id} thread={t} />)}
      {r.state === 'open' && <CommentBox endpoint={commentsUrl(item.id)} label="Comment on this drawing" on={{ kind: 'diagram', diagram }} refresh={refresh} rows={2} />}
    </div>
  );
}

export function LineThread({ endpoint, open, thread, refresh }: { endpoint: string; open: boolean; thread: ReviewThread; refresh: () => void }) {
  return (
    <div className="space-y-2 rounded-md border border-border p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[12.5px] text-text-strong">{thread.file} line {thread.line}</span>
        {thread.resolved && <Badge tone="ok">Resolved</Badge>}
        {thread.outdated && <Badge tone="neutral">Text changed since</Badge>}
      </div>
      {thread.quote && <blockquote className="border-l-2 border-border-strong pl-2 font-mono text-[12.5px] text-muted">{thread.quote}</blockquote>}
      <Comments thread={thread} />
      {open && <CommentBox endpoint={endpoint} label="Reply" on={{ kind: 'reply', thread: thread.id }} refresh={refresh} rows={2} />}
    </div>
  );
}

export function LineForm({ endpoint, refresh, note, files = ['spec.md', 'testing.md'] }: { endpoint: string; refresh: () => void; note?: string; files?: string[] }) {
  const [file, setFile] = useState('spec.md');
  const [line, setLine] = useState('');
  const fileId = useId();
  const lineId = useId();
  const n = Number(line);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label htmlFor={fileId} className="text-[13px] font-medium text-text-strong">File</label>
          <select id={fileId} value={file} onChange={(e) => setFile(e.target.value)} className={FIELD}>
            {files.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor={lineId} className="text-[13px] font-medium text-text-strong">Line number</label>
          <input id={lineId} inputMode="numeric" value={line} onChange={(e) => setLine(e.target.value.replace(/\D/g, ''))} className={`${FIELD} w-28`} />
        </div>
      </div>
      <CommentBox
        endpoint={endpoint}
        label="Comment on that line"
        on={{ kind: 'general' }}
        refresh={refresh}
        extra={() => (Number.isInteger(n) && n >= 1 ? { kind: 'line', file, line: n } : 'line')}
      />
      {!(n >= 1) && <Meta>{note ?? 'Enter the line number first; your pending edits are pushed to the pull request before the comment is posted.'}</Meta>}
    </div>
  );
}

export function ReviewCard({ item, refresh }: { item: SpecItem; refresh: () => void }) {
  const r = item.review;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!r) return null;
  const [tone, label] = STATE[r.state] ?? STATE.none!;
  const publish = async () => {
    setBusy(true);
    setError(null);
    try {
      await postJson(`/api/specs/${encodeURIComponent(item.id)}/review/publish`, {});
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const lines = r.threads.filter((t) => t.kind === 'line');
  const general = r.threads.filter((t) => t.kind === 'general');
  return (
    <Card className="space-y-3" id="review">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-[15px] font-semibold text-text-strong">
            <MessageSquare size={16} aria-hidden />
            Review on GitHub
          </h2>
          <Meta>
            This spec is reviewed as a pull request in {r.repo}. Your edits here are pushed to it, comments from reviewers show here, and merging it is the approval.
          </Meta>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={tone}>{label}</Badge>
          {r.url && (
            <a href={r.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[13px] text-accent hover:underline">
              Open the review
              <ExternalLink size={12} aria-hidden />
            </a>
          )}
        </div>
      </div>
      {(r.reviewers?.length ?? 0) > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 text-[13px] text-text">
          <span className="font-medium text-text-strong">Teammate reviews:</span>
          {r.reviewers.map((v) => <Badge key={v.who} tone={v.verdict === 'approved' ? 'ok' : 'warn'}>{v.who} {v.verdict}</Badge>)}
          <Meta>A teammate's approval is advice: merging the pull request is still the spec approval, and it is yours.</Meta>
        </p>
      )}
      {r.state === 'unavailable' && <p role="alert" className="rounded-md bg-danger-subtle px-2.5 py-1.5 text-[12.5px] text-danger-text">{r.error}</p>}
      {r.state === 'none' && (
        <div className="space-y-2">
          <Meta>No review is open for this spec. Opening one creates a pull request in {r.repo} with this spec's files; nothing is shared until you do.</Meta>
          <Button disabled={busy} onClick={() => void publish()}>{busy ? 'Opening the review…' : 'Open the review'}</Button>
        </div>
      )}
      {r.state === 'closed' && (
        <div className="space-y-2">
          <p role="status" className="rounded-md bg-warn-subtle px-2.5 py-1.5 text-[12.5px] text-warn-text">The pull request was closed without being merged. That is not an approval, and this spec is still waiting on you.</p>
          <Button disabled={busy} onClick={() => void publish()}>{busy ? 'Opening a new review…' : 'Open a new review'}</Button>
        </div>
      )}
      {r.state === 'merged' && <p role="status" className="rounded-md bg-ok-subtle px-2.5 py-1.5 text-[12.5px] text-ok-text">The pull request was merged, which approves this spec.</p>}
      {r.state === 'open' && (
        <div className="flex flex-wrap items-center gap-2">
          {r.sync.state === 'pending' && <Meta>Your edits are waiting a few seconds, then they are pushed to the pull request.</Meta>}
          {r.sync.state === 'synced' && <Meta>Your edits are on the pull request.</Meta>}
          {r.sync.state === 'failed' && (
            <>
              <p role="alert" className="rounded-md bg-danger-subtle px-2.5 py-1.5 text-[12.5px] text-danger-text">Your edits are not on the pull request yet: {r.sync.error}</p>
              <Button variant="ghost" className="border border-border-strong" disabled={busy} onClick={() => void publish()}>
                <RefreshCw size={15} aria-hidden />
                Push your edits again
              </Button>
            </>
          )}
        </div>
      )}
      {error && <p role="alert" className="rounded-md bg-danger-subtle px-2.5 py-1.5 text-[12.5px] text-danger-text">{error}</p>}
      {lines.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-[13px] font-semibold text-text-strong">Comments on lines</h3>
          {lines.map((t) => <LineThread key={t.id} endpoint={commentsUrl(item.id)} open={r.state === 'open'} thread={t} refresh={refresh} />)}
        </div>
      )}
      {general.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-[13px] font-semibold text-text-strong">Comments on the whole spec</h3>
          {general.map((t) => <Comments key={t.id} thread={t} />)}
        </div>
      )}
      {r.threads.length === 0 && r.state === 'open' && <Meta>No comments yet. Comments on drawings show under each drawing above.</Meta>}
      {r.state === 'open' && (
        <div className="space-y-4 border-t border-border pt-3">
          <CommentBox endpoint={commentsUrl(item.id)} label="Comment on the whole spec" on={{ kind: 'general' }} refresh={refresh} />
          <LineForm endpoint={commentsUrl(item.id)} refresh={refresh} files={['spec.md', 'testing.md', ...(item.tool?.files ?? []).map((f) => `tool/${f.path}`)]} />
        </div>
      )}
    </Card>
  );
}
