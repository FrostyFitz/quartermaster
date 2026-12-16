// The Spec page's drawings: any number of freehand Excalidraw canvases, each its own file on disk.
// Add, rename, move and remove here; each canvas keeps the live sync and stale-save handling of
// every spec file (useSpecFile). Older Mermaid diagrams are listed read-only underneath.
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { lazy, Suspense, useEffect, useId, useState } from 'react';
import { Button, Card, Meta } from '../components/ui';
import { postJson } from '../lib/api';
import type { SpecDiagram, SpecItem } from '../lib/types';
import { DiagramComments } from './Review';
import { SyncNotices, SyncStatus } from './SyncNotice';
import { useSpecFile } from './useSpecFile';

// Excalidraw is large, so it is its own chunk and only a spec page asks for it.
export const Canvas = lazy(() => import('./Canvas'));
export const CanvasFallback = <div className="h-40 animate-pulse rounded-md bg-bg-hover/30" />;

const ICON_BUTTON = 'border border-border-strong';

function DiagramCard({ item, refresh, specId, diagram, first, last, onChanged, onUnsaved, onRename, onMove, onRemove }: {
  item: SpecItem;
  refresh: () => void;
  specId: string;
  diagram: SpecDiagram;
  first: boolean;
  last: boolean;
  onChanged: () => void;
  onUnsaved: (id: string, unsaved: boolean) => void;
  onRename: (id: string, title: string) => void;
  onMove: (id: string, by: -1 | 1) => void;
  onRemove: (diagram: SpecDiagram) => void;
}) {
  const file = useSpecFile(specId, diagram.id, diagram, onChanged);
  const [name, setName] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const unsaved = file.dirty || file.conflict;
  useEffect(() => {
    onUnsaved(diagram.id, unsaved);
    return () => onUnsaved(diagram.id, false);
  }, [diagram.id, unsaved, onUnsaved]);
  const commit = () => {
    const t = (name ?? '').trim();
    if (name !== null && t && t !== diagram.title) onRename(diagram.id, t);
    setName(null);
  };
  return (
    <Card className="space-y-3" id={`diagram-${diagram.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <input
          aria-label={`Name of the ${diagram.title} diagram`}
          value={name ?? diagram.title}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') setName(null);
          }}
          className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 py-1 text-[15px] font-semibold text-text-strong hover:border-border focus:border-border-strong"
        />
        <div className="flex items-center gap-1.5">
          <SyncStatus file={file} />
          <Button variant="ghost" className={ICON_BUTTON} disabled={first} aria-label={`Move ${diagram.title} up`} onClick={() => onMove(diagram.id, -1)}>
            <ArrowUp size={15} aria-hidden />
          </Button>
          <Button variant="ghost" className={ICON_BUTTON} disabled={last} aria-label={`Move ${diagram.title} down`} onClick={() => onMove(diagram.id, 1)}>
            <ArrowDown size={15} aria-hidden />
          </Button>
          {!diagram.required && (
            <Button
              variant="ghost"
              className={ICON_BUTTON}
              aria-label={confirming ? `Really remove ${diagram.title}` : `Remove ${diagram.title}`}
              onClick={() => (confirming ? onRemove(diagram) : setConfirming(true))}
              onBlur={() => setConfirming(false)}
            >
              <Trash2 size={15} aria-hidden />
              {confirming && 'Remove it?'}
            </Button>
          )}
        </div>
      </div>
      <SyncNotices file={file} />
      <Suspense fallback={CanvasFallback}>
        <Canvas file={file} />
      </Suspense>
      <DiagramComments item={item} diagram={diagram.id} refresh={refresh} />
    </Card>
  );
}

export function Diagrams({ item, refresh, onUnsaved }: { item: SpecItem; refresh: () => void; onUnsaved: (id: string, unsaved: boolean) => void }) {
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const nameId = useId();
  const base = `/api/specs/${encodeURIComponent(item.id)}`;
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    refresh();
  };
  const titles = Object.fromEntries(item.diagrams.map((d) => [d.id, d.title]));
  const layout = (order: string[], next: Record<string, string>) => run(() => postJson(`${base}/layout`, { order, titles: next, baseHash: item.layout.hash }, 'PUT'));

  return (
    <div className="space-y-4">
      {item.diagrams.map((d, i) => (
        <DiagramCard
          key={d.id}
          item={item}
          refresh={refresh}
          specId={item.id}
          diagram={d}
          first={i === 0}
          last={i === item.diagrams.length - 1}
          onChanged={refresh}
          onUnsaved={onUnsaved}
          onRename={(id, title) => void layout(item.layout.order, { ...titles, [id]: title })}
          onMove={(id, by) => {
            const order = item.diagrams.map((x) => x.id);
            const at = order.indexOf(id);
            [order[at], order[at + by]] = [order[at + by], order[at]];
            void layout(order, titles);
          }}
          onRemove={(x) => void run(() => postJson(`${base}/diagrams/${encodeURIComponent(x.id)}/remove`, { baseHash: x.hash }))}
        />
      ))}
      <Card className="space-y-2">
        {adding ? (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await postJson(`${base}/diagrams`, { title: newName });
                setNewName('');
                setAdding(false);
              });
            }}
          >
            <div className="min-w-0 flex-1 space-y-1">
              <label htmlFor={nameId} className="text-[13px] font-medium text-text-strong">Name of the new diagram</label>
              <input id={nameId} autoFocus value={newName} maxLength={60} onChange={(e) => setNewName(e.target.value)} className="w-full rounded-md border border-border bg-bg p-2 text-[13px] text-text" />
            </div>
            <Button type="submit" disabled={!newName.trim()}>Add</Button>
            <Button type="button" variant="ghost" className="border border-border-strong" onClick={() => setAdding(false)}>Cancel</Button>
          </form>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="ghost" className="border border-border-strong" onClick={() => setAdding(true)}>
              <Plus size={15} aria-hidden />
              Add diagram
            </Button>
            <Meta>Draw boxes, arrows, text and freehand strokes. The worker can draw in any diagram too.</Meta>
          </div>
        )}
        {error && <p role="alert" className="rounded-md bg-danger-subtle px-2.5 py-1.5 text-[12.5px] text-danger-text">{error}</p>}
      </Card>
      {item.legacy.length > 0 && (
        <Card>
          <details>
            <summary className="cursor-pointer text-[13px] font-medium text-text-strong">Earlier Mermaid diagrams (read only)</summary>
            <Meta>This spec was written before diagrams were drawings. They are kept as they were; draw the same picture in a diagram above.</Meta>
            {item.legacy.map((l) => (
              <div key={l.name} className="mt-3">
                <p className="text-[12.5px] font-medium text-text-strong">{l.name}</p>
                <pre className="mt-1 overflow-auto rounded-md bg-bg-hover/30 p-2.5 font-mono text-[12.5px] text-text">{l.content}</pre>
              </div>
            ))}
          </details>
        </Card>
      )}
    </div>
  );
}
