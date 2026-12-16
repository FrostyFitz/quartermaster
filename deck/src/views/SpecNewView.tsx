import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import { Suspense, useState } from 'react';
import { Markdown } from '../components/Markdown';
import { Page } from '../components/Page';
import { Button, Card, ErrorNotice, Meta } from '../components/ui';
import { postJson } from '../lib/api';
import { useDeck } from '../lib/deck';
import { deckPaths } from '../lib/paths';
import { Link, navigate } from '../lib/router';
import { Canvas, CanvasFallback } from '../spec/Diagrams';
import type { SpecFile } from '../spec/useSpecFile';

// A form field that behaves like a spec file the page edits, so the same editors and previews serve both.
const local = (text: string, set: (t: string) => void): SpecFile => ({ text, dirty: false, conflict: false, error: null, edit: set, takeTheirs: () => {}, keepMine: () => {} });

const FIELD = 'w-full rounded-md border border-border bg-bg p-2.5 text-[13px] text-text';

function Editor({ title, hint, file, required }: { title: string; hint: string; file: SpecFile; required?: boolean }) {
  return (
    <div className="space-y-2">
      <div>
        <h2 className="text-[14px] font-semibold text-text-strong">{title} <span className="font-normal text-muted">{required ? '(required)' : '(optional)'}</span></h2>
        <Meta>{hint}</Meta>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <textarea aria-label={`${title} source`} value={file.text} onChange={(e) => file.edit(e.target.value)} spellCheck={false} className={`${FIELD} min-h-40 resize-y font-mono text-[12.5px]`} />
        <div className="min-w-0"><Markdown text={file.text} /></div>
      </div>
    </div>
  );
}

// A drawing the captain starts here; the two the spec phase needs are always listed, the rest are added and removed.
interface NewDiagram {
  key: string;
  id?: 'architecture' | 'program';
  title: string;
  content: string;
}

export function SpecNewView() {
  const { specs } = useDeck();
  const projects = specs.data?.projects ?? [];
  const [project, setProject] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [spec, setSpec] = useState('');
  const [testing, setTesting] = useState('');
  const [diagrams, setDiagrams] = useState<NewDiagram[]>([
    { key: 'architecture', id: 'architecture', title: 'Architecture', content: '' },
    { key: 'program', id: 'program', title: 'Program design', content: '' },
  ]);
  const change = (key: string, patch: Partial<NewDiagram>) => setDiagrams((cur) => cur.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [keepLocal, setKeepLocal] = useState(false);
  const repo = specs.data?.specRepos?.[project];
  const [warning, setWarning] = useState<{ text: string; path: string } | null>(null);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await postJson<{ id: string; warning?: string }>('/api/specs', { project, title, description, ...(repo && keepLocal ? { local: true } : {}), files: { spec, testing }, diagrams: diagrams.map(({ id, title: name, content }) => ({ id, title: name, content })) });
      specs.refresh();
      const path = `${deckPaths.spec}/${encodeURIComponent(out.id)}`;
      if (out.warning) {
        // Saved but Quartermaster was not told: stay here so the warning is read, and keep Create off so it is not made twice.
        setWarning({ text: out.warning, path });
        return;
      }
      navigate(path);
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
        <Editor title="Spec" hint="Your own spec text, if you want to start it. Markdown." file={local(spec, setSpec)} />
        <Editor title="Unit testing" required hint="Which unit tests this change needs and what each one proves. The worker writes them first and you approve them before any implementation. If tests do not apply, write N/A: and the reason. Markdown." file={local(testing, setTesting)} />
        {diagrams.map((d) => (
          <div key={d.key} className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {d.id ? (
                <h2 className="text-[14px] font-semibold text-text-strong">{d.title} <span className="font-normal text-muted">(optional, the worker draws it if you leave it)</span></h2>
              ) : (
                <input aria-label="Diagram name" value={d.title} maxLength={60} onChange={(e) => change(d.key, { title: e.target.value })} className={`${FIELD} max-w-xs font-semibold`} />
              )}
              {!d.id && (
                <Button variant="ghost" className="border border-border-strong" aria-label={`Remove ${d.title}`} onClick={() => setDiagrams((cur) => cur.filter((x) => x.key !== d.key))}>
                  <Trash2 size={15} aria-hidden />
                </Button>
              )}
            </div>
            <Suspense fallback={CanvasFallback}>
              <Canvas file={local(d.content, (t) => change(d.key, { content: t }))} />
            </Suspense>
          </div>
        ))}
        <Button variant="ghost" className="border border-border-strong" onClick={() => setDiagrams((cur) => [...cur, { key: crypto.randomUUID(), title: `Diagram ${cur.length - 1}`, content: '' }])}>
          <Plus size={15} aria-hidden />
          Add diagram
        </Button>
        {repo && (
          <label className="flex items-start gap-2 text-[13px] text-text">
            <input type="checkbox" checked={keepLocal} onChange={(e) => setKeepLocal(e.target.checked)} className="mt-0.5" />
            <span>
              <span className="font-medium text-text-strong">Keep this spec local</span>
              <Meta>Otherwise the worker opens it for review as a pull request in {repo}. A local spec is never sent to GitHub.</Meta>
            </span>
          </label>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={busy || !project || !title.trim() || !testing.trim()} onClick={() => void create()}>Create spec</Button>
          <Meta>The worker starts from this draft and keeps what you write. You can keep editing it after it is created.</Meta>
        </div>
        {warning && (
          <p role="status" className="rounded-md bg-warn-subtle px-2.5 py-1.5 text-[12.5px] text-warn-text">
            {warning.text} <Link to={warning.path} className="font-medium underline">Open the spec</Link>
          </p>
        )}
        {error && <p role="alert" className="rounded-md bg-danger-subtle px-2.5 py-1.5 text-[12.5px] text-danger-text">{error}</p>}
      </Card>
    </Page>
  );
}
