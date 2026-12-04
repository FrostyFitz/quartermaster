import { Check, CheckCheck, Send } from 'lucide-react';
import { useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Page } from '../components/Page';
import { Badge, Button, Card, EmptyState, ErrorNotice, Meta, SectionTitle } from '../components/ui';
import { postJson } from '../lib/api';
import { isDeckRequest, useDeck } from '../lib/deck';
import { ago } from '../lib/time';

const MAX = 4000;
const EVENT_LABEL: Record<string, string> = {
  done: 'Done',
  working: 'Working',
  blocked: 'Blocked',
  failed: 'Failed',
  paused: 'Paused',
  'needs-decision': 'Needs a decision',
};
const newRequestId = () => `deck-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function Composer() {
  const { inbox } = useDeck();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  // One request id per draft: a retry after a flaky response replays instead of duplicating.
  const requestId = useRef(newRequestId());

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    setStatus(null);
    try {
      await postJson('/api/messages', { text: body, requestId: requestId.current });
      setText('');
      requestId.current = newRequestId();
      setStatus({ kind: 'ok', text: 'Sent. Quartermaster will pick it up on its next turn.' });
      inbox.refresh();
    } catch (err) {
      setStatus({ kind: 'error', text: err instanceof Error ? err.message : 'Could not send the message.' });
    } finally {
      setBusy(false);
    }
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit();
  };
  return (
    <Card>
      <form onSubmit={submit} className="space-y-2.5">
        <label htmlFor="note" className="block text-[13px] font-medium text-text-strong">Message Quartermaster</label>
        <textarea
          id="note"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          maxLength={MAX}
          rows={3}
          placeholder="Ask a question, add a task, or steer the work…"
          className="block w-full resize-y rounded-md border border-border bg-bg px-3 py-2 text-[14px] text-text outline-none placeholder:text-muted focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent"
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={busy || !text.trim()}>
            <Send size={15} aria-hidden />
            {busy ? 'Sending…' : 'Send'}
          </Button>
          <span className="text-[12px] text-muted">Ctrl or ⌘ + Enter to send</span>
          <span className="ml-auto text-[12px] text-muted">{text.length}/{MAX}</span>
        </div>
        <div aria-live="polite" className="min-h-5 text-[13px]">
          {status?.kind === 'ok' && <span className="text-ok-text">{status.text}</span>}
          {status?.kind === 'error' && <span className="text-danger-text">{status.text}</span>}
        </div>
      </form>
    </Card>
  );
}

interface Entry {
  key: string;
  at: string;
  kind: 'note' | 'event';
  title: string;
  body: string;
  tag: { tone: 'neutral' | 'ok' | 'info' | 'warn'; label: string };
  reply?: { body: string; at: string } | null;
}

export function MessagesView() {
  const { inbox, fleet } = useDeck();
  const entries = useMemo<Entry[]>(() => {
    const out: Entry[] = [];
    for (const n of [...(inbox.data?.pending ?? []), ...(inbox.data?.handled ?? [])].filter((x) => !isDeckRequest(x))) {
      out.push({
        key: `n-${n.id}`,
        at: n.at,
        kind: 'note',
        title: 'You',
        body: n.body,
        reply: n.reply,
        tag: n.reply ? { tone: 'ok', label: 'Answered' } : n.acknowledged ? { tone: 'info', label: 'Seen' } : { tone: 'warn', label: 'Waiting' },
      });
    }
    for (const w of fleet.data?.workers ?? []) {
      if (w.lastEvent?.note && w.lastEvent.at) {
        out.push({ key: `e-${w.id}`, at: w.lastEvent.at, kind: 'event', title: w.title, body: w.lastEvent.note, tag: { tone: 'neutral', label: EVENT_LABEL[w.lastEvent.state ?? ''] ?? 'Update' } });
      }
    }
    return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 60);
  }, [inbox.data, fleet.data]);

  return (
    <Page title="Messages" subtitle="Write to Quartermaster and follow what has been happening.">
      <Composer />
      <section aria-labelledby="feed">
        <SectionTitle title="Activity" count={entries.length} />
        <div id="feed" />
        {inbox.error && !inbox.data && <ErrorNotice message={inbox.error} />}
        {entries.length === 0 && !inbox.error && (
          <Card>
            <EmptyState title="Nothing here yet" hint="Messages you send and reports from workers show up in this feed." />
          </Card>
        )}
        <ul className="space-y-2.5">
          {entries.map((e) => (
            <li key={e.key}>
              <Card className={e.kind === 'note' ? 'border-accent/30' : ''}>
                <div className="mb-1 flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-text-strong">{e.title}</span>
                  <Badge tone={e.tag.tone}>
                    {e.kind === 'note' && (e.reply ? <CheckCheck size={12} aria-hidden /> : <Check size={12} aria-hidden />)}
                    {e.tag.label}
                  </Badge>
                  <Meta>{ago(e.at)}</Meta>
                </div>
                <p className="whitespace-pre-wrap break-words text-[13.5px] text-text">{e.body}</p>
                {e.reply && (
                  <div className="mt-2 rounded-md border-l-2 border-accent bg-accent-subtle px-3 py-2">
                    <div className="mb-0.5 text-[12px] font-medium text-text-strong">Quartermaster replied {ago(e.reply.at)}</div>
                    <p className="whitespace-pre-wrap break-words text-[13px] text-text">{e.reply.body}</p>
                  </div>
                )}
              </Card>
            </li>
          ))}
        </ul>
      </section>
    </Page>
  );
}
