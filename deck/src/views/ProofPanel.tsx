import { CircleCheck, CircleSlash, CircleX, ExternalLink, FileText, Loader2 } from 'lucide-react';
import { ListSkeleton, ErrorNotice, Meta } from '../components/ui';
import { useResource } from '../lib/api';
import { cn } from '../lib/cn';
import type { RadarDetail } from '../lib/types';

interface ProofFile { name: string; kind: 'image' | 'video' | 'text' | 'other'; size: number; excerpt?: string; truncated?: boolean }

const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const link = 'text-accent underline-offset-2 hover:underline';

const Reading = () => <p role="status" className="flex items-center gap-1.5 text-[12.5px] text-muted"><Loader2 size={14} aria-hidden className="animate-spin" /> Reading the checks from the forge…</p>;

function Checks({ repo, number }: { repo: string; number: number }) {
  const res = useResource<RadarDetail>(`/api/radar/item?repo=${encodeURIComponent(repo)}&kind=pr&number=${number}`, 60_000);
  if (res.error) return <ErrorNotice message={`Could not read this pull request's checks: ${res.error}`} />;
  if (!res.data) return <Reading />;
  const runs = res.data.checkRuns ?? [];
  if (runs.length === 0) return <Meta>The forge lists no individual checks for this pull request.</Meta>;
  return (
    <>
    {res.data.checksIncomplete && <p role="status" className="text-[12.5px] text-warn-text">Not every check is listed: there are more than 100, so some checks or newer reruns are missing. Open the pull request to see them all.</p>}
    <ul className="divide-y divide-border rounded-md border border-border">
      {runs.map((c, i) => {
        const skipped = c.detail === 'skipped';
        return (
        <li key={`${i} ${c.name}`} data-check={c.result} className="flex min-h-9 flex-wrap items-center gap-x-2 px-2.5 py-1 text-[13px]">
          {skipped ? <CircleSlash size={15} aria-hidden className="shrink-0 text-muted" /> : c.result === 'pass' ? <CircleCheck size={15} aria-hidden className="shrink-0 text-ok-text" /> : c.result === 'fail' ? <CircleX size={15} aria-hidden className="shrink-0 text-danger-text" /> : <Loader2 size={15} aria-hidden className="shrink-0 animate-spin text-warn-text" />}
          <span className="min-w-0 grow basis-32 break-words">{c.name}</span>
          <span className={cn('shrink-0 text-[12px]', c.result === 'fail' ? 'text-danger-text' : 'text-muted')}>{skipped ? 'Skipped' : c.result === 'pass' ? 'Passed' : c.result === 'fail' ? 'Failed' : 'Running'}</span>
          {c.url && <a href={c.url} target="_blank" rel="noreferrer" className={cn('flex shrink-0 items-center gap-1 text-[12px]', link)}>Open run <ExternalLink size={12} aria-hidden /></a>}
        </li>
        );
      })}
    </ul>
    </>
  );
}

function ProofFiles({ task }: { task: string }) {
  const res = useResource<{ files: ProofFile[]; total: number }>(`/api/proof/${encodeURIComponent(task)}`, 30_000);
  if (res.error) return <ErrorNotice message={`Could not read the proof files: ${res.error}`} />;
  if (!res.data) return <ListSkeleton count={1} />;
  const { files, total } = res.data;
  if (files.length === 0) return <p><Meta>No proof attached yet. A worker saves screenshots, recordings or test output in <code className="font-mono">data/{task}/proof/</code>, and they appear here.</Meta></p>;
  const url = (f: ProofFile) => `/api/proof/${encodeURIComponent(task)}/${encodeURIComponent(f.name)}`;
  return (
    <>
    {total > files.length && <p role="status" className="break-words text-[12.5px] text-warn-text">Showing the first {files.length} of {total} files. The rest are in <code className="font-mono">data/{task}/proof/</code>.</p>}
    <ul className="space-y-2">
      {files.map((f) => (
        <li key={f.name} className="min-w-0">
          {f.kind === 'image' && (
            <a href={url(f)} target="_blank" rel="noreferrer" className="block w-fit max-w-full" title="Open full size">
              <img src={url(f)} alt={f.name} loading="lazy" className="max-h-40 max-w-full rounded-md border border-border object-contain" />
            </a>
          )}
          {f.kind === 'video' && <video src={url(f)} controls preload="metadata" className="max-h-60 max-w-full rounded-md border border-border" aria-label={f.name} />}
          {f.kind === 'text' && f.excerpt !== undefined && (
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-bg px-2.5 py-2 font-mono text-[12px] text-text">{f.excerpt}{f.truncated ? '\n…' : ''}</pre>
          )}
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-muted">
            <FileText size={13} aria-hidden />
            <span className="break-all">{f.name}</span>
            <span>{kb(f.size)}</span>
            {f.kind === 'text' && f.excerpt !== undefined && <a href={url(f)} target="_blank" rel="noreferrer" className={link}>{f.truncated ? 'Open all' : 'Open'}</a>}
            {(f.kind === 'other' || (f.kind === 'text' && f.excerpt === undefined)) && <a href={`${url(f)}?download=1`} className={link}>Download</a>}
          </div>
        </li>
      ))}
    </ul>
    </>
  );
}

/** The evidence for one ready pull request: its checks and the files in data/<task>/proof/. */
// `list` is set while the repository list is not in yet, so it is too early to say checks are unavailable.
export function ProofPanel({ task, repo, number, list }: { task: string; repo: string | null; number: number | null; list: { error: string | null } | null }) {
  return (
    <section data-proof aria-label="Proof" className="mt-2 space-y-2 border-t border-border pt-2">
      <h3 className="text-[12px] font-medium uppercase tracking-wide text-muted">Proof</h3>
      {repo && number !== null ? <Checks repo={repo} number={number} />
        : list?.error ? <ErrorNotice message={`Could not read this pull request's checks: ${list.error}`} />
        : list ? <Reading />
        : <p><Meta>Per-check results are not available for this repository here; open the pull request to see them.</Meta></p>}
      <ProofFiles task={task} />
    </section>
  );
}
