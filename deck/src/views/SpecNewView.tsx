import { ArrowLeft } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { Markdown } from '../components/Markdown';
import { Page } from '../components/Page';
import { Button, Card, ErrorNotice, Meta } from '../components/ui';
import { postJson } from '../lib/api';
import { useDeck } from '../lib/deck';
import { deckPaths } from '../lib/paths';
import { Link, navigate } from '../lib/router';
import type { SpecFileName } from '../lib/types';
import { Mermaid } from '../spec/Mermaid';
import type { SpecFile } from '../spec/useSpecFile';

const Canvas = lazy(() => import('../spec/Canvas'));

// A form field that behaves like a spec file the page edits, so the same editors and previews serve both.
const local = (text: string, set: (t: string) => void): SpecFile => ({ text, dirty: false, conflict: false, error: null, edit: set, takeTheirs: () => {}, keepMine: () => {} });

const FIELD = 'w-full rounded-md border border-border bg-bg p-2.5 text-[13px] text-text';

function Editor({ title, hint, file, preview }: { title: string; hint: string; file: SpecFile; preview?: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <div>
        <h2 className="text-[14px] font-semibold text-text-strong">{title} <span className="font-normal text-muted">(optional)</span></h2>
        <Meta>{hint}</Meta>
      </div>
      {preview === undefined ? (
        <Suspense fallback={<div className="h-40 animate-pulse rounded-md bg-bg-hover/30" />}>
          <Canvas file={file} />
        </Suspense>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          <textarea aria-label={`${title} source`} value={file.text} onChange={(e) => file.edit(e.target.value)} spellCheck={false} className={`${FIELD} min-h-40 resize-y font-mono text-[12.5px]`} />
          <div className="min-w-0">{preview}</div>
        </div>
      )}
    </div>
  );
}

export function SpecNewView() {
  const { specs } = useDeck();
  const projects = specs.data?.projects ?? [];
  const [project, setProject] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [text, setText] = useState<Record<SpecFileName, string>>({ spec: '', architecture: '', program: '', canvas: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const file = (name: SpecFileName) => local(text[name], (t) => setText((cur) => ({ ...cur, [name]: t })));

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await postJson<{ id: string }>('/api/specs', { project, title, description, files: text });
      specs.refresh();
      navigate(`${deckPaths.spec}/${encodeURIComponent(out.id)}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Page
      wide
      title="New spec"
      subtitle="Start a spec here. Quartermaster is told, files the task and starts a worker, which begins from what you write."
      actions={
        <Link to={deckPaths.spec} className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium text-muted hover:bg-bg-hover hover:text-text">
          <ArrowLeft size={15} aria-hidden />
          All specs
        </Link>
      }
    >
      {specs.error && !specs.data && <ErrorNotice message={specs.error} />}
      <Card className="space-y-4">
        <div className="grid gap-4 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
          <div className="space-y-1.5">
            <label htmlFor="new-spec-project" className="text-[13px] font-medium text-text-strong">Project</label>
            <select id="new-spec-project" value={project} onChange={(e) => setProject(e.target.value)} className={FIELD}>
              <option value="">Choose a project</option>
              {projects.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="new-spec-title" className="text-[13px] font-medium text-text-strong">Title</label>
            <input id="new-spec-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} className={FIELD} />
          </div>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="new-spec-description" className="text-[13px] font-medium text-text-strong">Description</label>
          <textarea id="new-spec-description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What do you want, and why?" className={`${FIELD} min-h-28 resize-y`} />
        </div>
        <Editor title="Spec" hint="Your own spec text, if you want to start it. Markdown." file={file('spec')} preview={<Markdown text={text.spec} />} />
        <Editor title="Architecture" hint="The parts of the system this touches. Mermaid." file={file('architecture')} preview={text.architecture.trim() ? <Mermaid source={text.architecture} /> : <Meta>The diagram appears here as you type.</Meta>} />
        <Editor title="Program design" hint="The modules and calls inside the change. Mermaid." file={file('program')} preview={text.program.trim() ? <Mermaid source={text.program} /> : <Meta>The diagram appears here as you type.</Meta>} />
        <Editor title="Sketch" hint="Draw boxes, arrows and text." file={file('canvas')} />
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={busy || !project || !title.trim()} onClick={() => void create()}>Create spec</Button>
          <Meta>The worker starts from this draft and keeps what you write. You can keep editing it after it is created.</Meta>
        </div>
        {error && <p role="alert" className="rounded-md bg-danger-subtle px-2.5 py-1.5 text-[12.5px] text-danger-text">{error}</p>}
      </Card>
    </Page>
  );
}
