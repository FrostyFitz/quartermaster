import * as Dialog from '@radix-ui/react-dialog';
import { useState, type FormEvent } from 'react';
import { Button, ErrorNotice } from '../../components/ui';
import { postJson } from '../../lib/api';
import type { Radar } from '../../lib/types';
import { LabelChip } from './bits';

export interface CreatedIssue { repo: string; number: number; url: string; kind: 'issue' }

const field = 'min-h-10 w-full rounded-md border border-border bg-card px-2.5 text-[13px] text-text focus:border-accent';

/** The form behind "New issue": repository, title, a markdown description and labels the repository already has. */
export function NewIssueDialog({ radar, repo: initial, onClose, onCreated }: { radar: Radar; repo: string; onClose: () => void; onCreated: (i: CreatedIssue) => void }) {
  const [repo, setRepo] = useState(radar.repos.some((r) => r.repo === initial) ? initial : (radar.repos[0]?.repo ?? ''));
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const info = radar.repos.find((r) => r.repo === repo);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const out = await postJson<CreatedIssue>('/api/radar/issue', { repo, title, body, labels: [...chosen] });
      onCreated(out);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open onOpenChange={(o) => !o && !busy && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content aria-describedby={undefined} className="fixed left-1/2 top-1/2 z-50 flex max-h-[90vh] w-[min(94vw,560px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl border border-border bg-bg-elevated p-4 shadow-lg">
          <Dialog.Title className="mb-3 text-[15px] font-semibold text-text-strong">New issue</Dialog.Title>
          <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
            <label className="space-y-1 text-[12px] font-semibold text-muted">Repository
              <select value={repo} onChange={(e) => { setRepo(e.target.value); setChosen(new Set()); }} className={`${field} font-normal`}>
                {radar.repos.map((r) => <option key={r.repo} value={r.repo}>{r.repo}</option>)}
              </select>
            </label>
            {info?.forge === 'azure' && <p className="text-[12.5px] text-muted">This creates a work item.</p>}
            {info && !info.canWrite && <p className="text-[12.5px] text-warn-text">You may not have write access here; {info.forgeName ?? 'GitHub'} will say so if it refuses.</p>}
            <label className="space-y-1 text-[12px] font-semibold text-muted">Title
              <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={256} required autoFocus className={`${field} font-normal`} />
            </label>
            <label className="space-y-1 text-[12px] font-semibold text-muted">Description (markdown)
              <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={8} className={`${field} py-2 font-mono font-normal`} />
            </label>
            {info && info.labels.length > 0 && (
              <fieldset className="space-y-1">
                <legend className="text-[12px] font-semibold text-muted">Labels</legend>
                <ul className="flex flex-wrap gap-x-3">
                  {info.labels.map((l) => (
                    <li key={l.name}>
                      <label className="flex min-h-10 items-center gap-2 text-[13px]">
                        <input type="checkbox" checked={chosen.has(l.name)} onChange={(e) => setChosen((c) => { const n = new Set(c); if (e.target.checked) n.add(l.name); else n.delete(l.name); return n; })} className="h-4 w-4 accent-[var(--accent)]" />
                        <LabelChip label={l} />
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
            )}
            {error && <ErrorNotice message={error} />}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
              <Button type="submit" disabled={busy || !title.trim() || !repo}>{busy ? 'Creating…' : 'Create issue'}</Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
