import { useEffect, useState } from 'react';
import { Download, Eye, EyeOff, FileText, PackageOpen } from 'lucide-react';
import { Markdown } from '../components/Markdown';
import { Page } from '../components/Page';
import { Badge, Button, Card, EmptyState, ErrorNotice, ListSkeleton, Meta } from '../components/ui';
import { useResource } from '../lib/api';
import { ago } from '../lib/time';
import type { Deliverable } from '../lib/types';

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(1)} GB`);
const fileUrl = (d: Deliverable, inline = false) => `/api/deliverables/${d.id}/file${inline ? '?inline=1' : ''}`;

function MarkdownPreview({ d }: { d: Deliverable }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    fetch(fileUrl(d, true))
      .then(async (r) => (r.ok ? setText(await r.text()) : setError((await r.json().catch(() => ({}))).error ?? `request failed (${r.status})`)))
      .catch(() => setError("Can't reach the deck."));
  }, [d.id]);
  if (error) return <ErrorNotice message={error} />;
  return text === null ? <ListSkeleton count={1} /> : <div className="max-h-[32rem] overflow-auto rounded-lg border border-border p-3"><Markdown text={text} /></div>;
}

function Preview({ d }: { d: Deliverable }) {
  if (d.preview === 'image') return <img src={fileUrl(d, true)} alt={d.title} className="max-h-[32rem] max-w-full rounded-lg border border-border object-contain" />;
  if (d.preview === 'pdf') return <iframe src={fileUrl(d, true)} title={d.title} className="h-[32rem] w-full rounded-lg border border-border bg-white" />;
  return <MarkdownPreview d={d} />;
}

function Item({ d }: { d: Deliverable }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <Card>
        <div className="flex items-start gap-3">
          <FileText size={18} aria-hidden className="mt-0.5 shrink-0 text-accent" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="break-words font-medium text-text-strong">{d.title}</div>
            <div className="flex flex-wrap items-center gap-1.5">
              {d.project && <Badge>{d.project}</Badge>}
              <Badge>{size(d.size)}</Badge>
              {d.missing && <Badge tone="danger">File moved or deleted</Badge>}
            </div>
            <Meta>
              <span className="break-all">{d.name}</span> · sent {ago(new Date(d.registered * 1000).toISOString())}
            </Meta>
            {!d.missing && (
              <div className="flex flex-wrap gap-2">
                <a href={fileUrl(d)} download className="inline-flex">
                  <Button type="button"><Download size={14} aria-hidden /> Download</Button>
                </a>
                {d.preview && (
                  <Button type="button" variant="ghost" onClick={() => setOpen(!open)} aria-expanded={open}>
                    {open ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />} {open ? 'Hide preview' : 'Preview'}
                  </Button>
                )}
              </div>
            )}
            {open && !d.missing && <Preview d={d} />}
          </div>
        </div>
      </Card>
    </li>
  );
}

export function DeliverablesView() {
  const { data, error } = useResource<{ items: Deliverable[] }>('/api/deliverables', 15_000);
  const [project, setProject] = useState('');
  const items = data?.items;
  const projects = [...new Set((items ?? []).map((i) => i.project).filter(Boolean))].sort();
  const shown = (items ?? []).filter((i) => !project || i.project === project);
  return (
    <Page
      title="Deliverables"
      subtitle="Every file Quartermaster has sent you, newest first."
      actions={
        projects.length > 0 && (
          <label className="flex items-center gap-2 text-sm text-muted">
            Project
            <select value={project} onChange={(e) => setProject(e.target.value)} className="rounded-md border border-border bg-bg-card px-2 py-1.5 text-text">
              <option value="">All projects</option>
              {projects.map((p) => <option key={p}>{p}</option>)}
            </select>
          </label>
        )
      }
    >
      {error && !items && <ErrorNotice message={error} />}
      {!items && !error && <ListSkeleton count={3} />}
      {items && items.length === 0 && (
        <Card>
          <EmptyState icon={PackageOpen} title="Nothing delivered yet" hint="Builds, icons, videos and reports Quartermaster sends you are listed here for download." />
        </Card>
      )}
      {items && items.length > 0 && <ul className="space-y-2.5">{shown.map((d) => <Item key={d.id} d={d} />)}</ul>}
    </Page>
  );
}
