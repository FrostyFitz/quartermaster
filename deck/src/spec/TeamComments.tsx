// The comments teammates leave on a shared spec, and the box to leave one. Comments are text from a person, shown as text.
import { Send } from 'lucide-react';
import { useState } from 'react';
import { Button, Card, ErrorNotice, Meta } from '../components/ui';
import { postJson } from '../lib/api';
import { ago } from '../lib/time';
import type { TeamComment } from '../lib/types';

export function TeamComments({ owner, task, comments, onPosted }: { owner: string; task: string; comments: TeamComment[]; onPosted: () => void }) {
  const [text, setText] = useState('');
  const [stage, setStage] = useState<'spec' | 'tests'>('spec');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await postJson(`/api/team/specs/${encodeURIComponent(owner)}/${encodeURIComponent(task)}/comments`, { text, stage });
      setText('');
      onPosted();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="space-y-3" id="team-comments">
      <h2 className="text-[15px] font-semibold text-text-strong">Comments</h2>
      {comments.length === 0 && <Meta>No comments yet.</Meta>}
      <ul className="space-y-2">
        {comments.map((c) => (
          <li key={c.id} className="rounded-md border border-border p-2.5">
            <Meta>{c.author} on the {c.stage === 'tests' ? 'unit tests' : 'spec'} · {ago(c.at)}</Meta>
            <p className="mt-1 whitespace-pre-wrap text-[13.5px] text-text">{c.text}</p>
          </li>
        ))}
      </ul>
      <div className="space-y-2">
        <label htmlFor="team-comment" className="text-[13px] font-medium text-text-strong">Add a comment</label>
        <textarea id="team-comment" value={text} maxLength={1500} onChange={(e) => setText(e.target.value)} className="min-h-20 w-full resize-y rounded-md border border-border bg-bg p-2.5 text-[13px] text-text" />
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="What the comment is about" value={stage} onChange={(e) => setStage(e.target.value as 'spec' | 'tests')} className="rounded-md border border-border bg-bg px-2 py-1.5 text-[13px] text-text">
            <option value="spec">About the spec</option>
            <option value="tests">About the unit tests</option>
          </select>
          <Button disabled={busy || !text.trim()} onClick={() => void send()}>
            <Send size={15} aria-hidden />
            Comment
          </Button>
        </div>
        {error && <ErrorNotice message={error} />}
      </div>
    </Card>
  );
}
