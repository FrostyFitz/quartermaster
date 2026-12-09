import { ArrowLeft, Check, ExternalLink, Send } from 'lucide-react';
import { lazy, Suspense, useState, type ReactNode } from 'react';
import { Markdown } from '../components/Markdown';
import { Page } from '../components/Page';
import { Badge, Button, Card, ErrorNotice, ListSkeleton, Meta } from '../components/ui';
import { useResource, postJson } from '../lib/api';
import { useDeck } from '../lib/deck';
import { deckPaths } from '../lib/paths';
import { Link } from '../lib/router';
import { ago } from '../lib/time';
import type { SpecFileName, SpecItem } from '../lib/types';
import { Mermaid } from '../spec/Mermaid';
import { useSpecFile, type SpecFile } from '../spec/useSpecFile';
import { SPEC_STATE } from './SpecListView';

// Excalidraw is large, so it is its own chunk and only a spec page asks for it.
const Canvas = lazy(() => import('../spec/Canvas'));

export function Pane({ title, hint, file, preview }: { title: string; hint: string; file: SpecFile; preview?: ReactNode }) {
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-semibold text-text-strong">{title}</h2>
          <Meta>{hint}</Meta>
        </div>
        <span className="text-[12px] text-muted" aria-live="polite">{file.conflict ? '' : file.error ? 'Not saved' : file.dirty ? 'Saving...' : 'Saved'}</span>
      </div>
      {file.conflict && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md bg-warn-subtle px-2.5 py-2 text-[12.5px] text-warn-text">
          <span className="min-w-0 flex-1">The agent changed this while you were editing, so your edit is not saved yet.</span>
          <Button variant="ghost" className="border border-border-strong" onClick={file.takeTheirs}>Take the agent&apos;s version</Button>
          <Button variant="ghost" className="border border-border-strong" onClick={file.keepMine}>Keep mine</Button>
        </div>
      )}
      {file.error && <p role="alert" className="rounded-md bg-danger-subtle px-2.5 py-1.5 text-[12.5px] text-danger-text">{file.error}</p>}
      {preview === undefined ? (
        <Suspense fallback={<div className="h-40 animate-pulse rounded-md bg-bg-hover/30" />}>
          <Canvas file={file} />
        </Suspense>
      ) : (
      <div className="grid gap-3 lg:grid-cols-2">
        <textarea
          aria-label={`${title} source`}
          value={file.text}
          onChange={(e) => file.edit(e.target.value)}
          spellCheck={false}
          className="min-h-56 w-full resize-y rounded-md border border-border bg-bg p-2.5 font-mono text-[12.5px] leading-relaxed text-text"
        />
        <div className="min-w-0">{preview}</div>
      </div>
      )}
    </Card>
  );
}

export function SpecView({ id }: { id: string }) {
  const { specs } = useDeck();
  // Two seconds is the "live" in live editing: the agent's file edits and the captain's land within one poll.
  const res = useResource<SpecItem>(`/api/specs/${encodeURIComponent(id)}`, 2_000);
  const refresh = () => {
    res.refresh();
    specs.refresh();
  };
  const item = res.data;
  const files: Record<SpecFileName, SpecFile> = {
    spec: useSpecFile(id, 'spec', item?.files.spec, refresh),
    architecture: useSpecFile(id, 'architecture', item?.files.architecture, refresh),
    program: useSpecFile(id, 'program', item?.files.program, refresh),
    canvas: useSpecFile(id, 'canvas', item?.files.canvas, refresh),
  };
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const back = (
    <Link to={deckPaths.spec} className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium text-muted hover:bg-bg-hover hover:text-text">
      <ArrowLeft size={15} aria-hidden />
      All specs
    </Link>
  );
  if (!item) {
    return (
      <Page title="Spec" actions={back} wide>
        {res.error ? <ErrorNotice message={res.error} /> : <ListSkeleton count={3} />}
      </Page>
    );
  }

  const unsaved = Object.values(files).some((f) => f.dirty || f.conflict);
  const [tone, label] = SPEC_STATE[item.state];
  const act = async (path: string, body: object, done: string) => {
    setBusy(true);
    setNote(null);
    try {
      const out = await postJson<{ warning?: string }>(`/api/specs/${encodeURIComponent(id)}/${path}`, body);
      setNote({ ok: true, text: out.warning ?? done });
      if (path === 'changes') setComment('');
      refresh();
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page
      wide
      title={item.title}
      subtitle={[item.project, item.updated ? `edited ${ago(item.updated)}` : null].filter(Boolean).join(' · ')}
      actions={
        <div className="flex items-center gap-2">
          {back}
          <Badge tone={tone}>{label}</Badge>
        </div>
      }
    >
      {res.error && <ErrorNotice message={res.error} />}
      {item.issue && (
        <Meta>
          Attached to{' '}
          <a href={item.issue} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
            {item.issue}
            <ExternalLink size={12} aria-hidden />
          </a>
        </Meta>
      )}
      <div className="mt-3 space-y-4">
        <Pane title="Spec" hint="What changes, why, and how we will know it works. Markdown." file={files.spec} preview={<Markdown text={files.spec.text} />} />
        <Pane title="Architecture" hint="The parts of the system this touches and how they connect. Mermaid." file={files.architecture} preview={<Mermaid source={files.architecture.text} />} />
        <Pane title="Program design" hint="The modules and calls inside the change. Mermaid." file={files.program} preview={<Mermaid source={files.program.text} />} />
        <Pane title="Sketch" hint="Draw boxes, arrows, text and freehand strokes. The worker can draw here too." file={files.canvas} />
        <Card className="space-y-3">
          {item.state === 'draft' && item.queued && <Meta>Quartermaster has been asked to start a worker on this. You can keep editing anything above; the worker starts from your draft and keeps your text and drawings.</Meta>}
          {item.state === 'draft' && !item.queued && <Meta>The worker has not asked for approval yet. You can already edit anything above, and it sees your edits.</Meta>}
          {item.state === 'approved' && <Meta>You approved this spec. The worker has been told to start building.</Meta>}
          {item.state === 'awaiting' && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Button disabled={busy || unsaved} onClick={() => void act('approve', { rev: item.rev }, 'Approved. Quartermaster will tell the worker to start.')}>
                  <Check size={16} aria-hidden />
                  Approve spec
                </Button>
                {unsaved && <Meta>Waiting for your edits to save.</Meta>}
              </div>
              <div className="space-y-2">
                <label htmlFor="spec-comment" className="text-[13px] font-medium text-text-strong">Not ready? Send it back</label>
                <textarea id="spec-comment" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Optional: what should change. Your edits above are sent along." className="min-h-20 w-full resize-y rounded-md border border-border bg-bg p-2.5 text-[13px] text-text" />
                <Button variant="ghost" className="border border-border-strong" disabled={busy || unsaved} onClick={() => void act('changes', { comment, requestId: crypto.randomUUID() }, 'Sent. The worker will revise and publish again.')}>
                  <Send size={15} aria-hidden />
                  Ask for changes
                </Button>
              </div>
            </>
          )}
          {note && <p role="status" className={note.ok ? 'text-[13px] text-ok-text' : 'text-[13px] text-danger-text'}>{note.text}</p>}
        </Card>
      </div>
    </Page>
  );
}
