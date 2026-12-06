import { Hammer, RefreshCw } from 'lucide-react';
import { Page } from '../components/Page';
import { Badge, Button, Card, EmptyState, ErrorNotice, ListSkeleton, Meta, StatRow } from '../components/ui';
import { useResource } from '../lib/api';
import { ago } from '../lib/time';
import type { BuildRow, Builds } from '../lib/types';

const STATE: Record<BuildRow['state'], ['ok' | 'danger' | 'accent' | 'warn' | 'neutral', string]> = {
  success: ['ok', 'Passing'],
  failure: ['danger', 'Failing'],
  running: ['accent', 'Running'],
  other: ['warn', 'Not green'],
  none: ['neutral', 'No runs yet'],
  error: ['warn', "Can't read"],
};

function Row({ r }: { r: BuildRow }) {
  const [tone, label] = STATE[r.state];
  const f = r.failure;
  // The runner annotation names infrastructure failures; the log lines name the build's own error.
  const reasons = f ? [...f.annotations, ...f.lines] : [];
  return (
    <li>
      <Card className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Badge tone={tone}>{label}</Badge>
          <span className="min-w-0 break-all font-medium text-text-strong">{r.repo}</span>
          <span className="min-w-0 break-all font-mono text-[12.5px] text-muted">{r.workflow}</span>
          <Badge>Watched</Badge>
        </div>
        {r.state === 'error' && <p className="text-[12.5px] text-muted">{r.error}</p>}
        {r.url && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px]">
            <a href={r.url} target="_blank" rel="noreferrer noopener" className="min-w-0 break-words text-accent underline-offset-2 hover:underline">
              {r.title || r.name || 'Open the run'}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
            <Meta>{ago(r.at)}</Meta>
            <Meta>{[r.event && `on ${r.event}`, r.branch, r.actor && `by ${r.actor}`].filter(Boolean).join(' · ')}</Meta>
            {r.previous && <Meta>last finished run: {r.previous.result}</Meta>}
          </div>
        )}
        {f && (f.job || reasons.length > 0) && (
          <div className="rounded-lg border border-danger/30 bg-danger-subtle p-2.5 text-[12.5px] text-danger-text">
            {f.job && (
              <div className="font-medium">
                {f.job}
                {f.step ? ` › ${f.step}` : ''}
              </div>
            )}
            {reasons.map((l, i) => (
              <pre key={i} className="mt-1 whitespace-pre-wrap break-words font-mono text-[12px]">{l}</pre>
            ))}
          </div>
        )}
      </Card>
    </li>
  );
}

export function BuildsView() {
  const { data: b, error, loading, refresh } = useResource<Builds>('/api/builds', 60_000);
  const count = (s: BuildRow['state']) => b?.rows.filter((r) => r.state === s).length ?? 0;
  return (
    <Page
      title="Builds"
      subtitle="The latest run of each release pipeline, green or red with the reason."
      actions={<Button variant="ghost" onClick={() => void fetch('/api/builds?refresh=1').then(refresh)}><RefreshCw size={14} aria-hidden /> Refresh</Button>}
    >
      {error && !b && <ErrorNotice message={error} />}
      {loading && !b && !error && <ListSkeleton />}
      {b && (
        <>
          <StatRow stats={[{ label: 'Failing', value: count('failure'), accent: count('failure') > 0 }, { label: 'Running', value: count('running') }, { label: 'Passing', value: count('success') }]} />
          {b.rows.length === 0 ? (
            <Card>
              <EmptyState icon={Hammer} title="No pipelines are watched" hint="List workflows in config/deck-builds.json, for example {&quot;workflows&quot;:[{&quot;repo&quot;:&quot;owner/name&quot;,&quot;workflow&quot;:&quot;release.yml&quot;}]}." />
            </Card>
          ) : (
            <ul className="space-y-2.5">{b.rows.map((r) => <Row key={`${r.repo}/${r.workflow}`} r={r} />)}</ul>
          )}
          <p className="text-[12px] text-muted">
            {b.source === 'config' ? 'Watching the workflows listed in config/deck-builds.json.' : 'No config/deck-builds.json yet, so release, deploy, publish and build workflows in your projects are watched.'} Checked {ago(b.generatedAt)}; results are kept for a minute.
          </p>
          {b.unwatched.length > 0 && (
            <details className="text-[12.5px] text-muted">
              <summary className="cursor-pointer">Not watched ({b.unwatched.length})</summary>
              <ul className="mt-1.5 space-y-0.5 font-mono">
                {b.unwatched.map((u) => <li key={`${u.repo}/${u.workflow}`} className="break-all">{u.repo} · {u.workflow}</li>)}
              </ul>
            </details>
          )}
        </>
      )}
    </Page>
  );
}
