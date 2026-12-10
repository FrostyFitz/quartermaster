// A teammate's shared spec, read-only: the text, the drawings, the approval states and the comments. There is no save and no approve here;
// the owner edits it in their own deck and approves it there.
import { ArrowLeft } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { Markdown } from '../components/Markdown';
import { Page } from '../components/Page';
import { Badge, Card, ErrorNotice, ListSkeleton, Meta } from '../components/ui';
import { useResource } from '../lib/api';
import { deckPaths } from '../lib/paths';
import { Link } from '../lib/router';
import type { TeamSpecDetail } from '../lib/types';
import { CanvasFallback } from '../spec/Diagrams';
import { TeamComments } from '../spec/TeamComments';
import { SPEC_STATE, TESTS_STATE } from './SpecListView';

const ReadonlyCanvas = lazy(() => import('../spec/ReadonlyCanvas'));

export function TeamSpecView({ owner, task }: { owner: string; task: string }) {
  const res = useResource<TeamSpecDetail>(`/api/team/specs/${encodeURIComponent(owner)}/${encodeURIComponent(task)}`, 5_000);
  const back = (
    <Link to={`${deckPaths.spec}?tab=team`} className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium text-muted hover:bg-bg-hover hover:text-text">
      <ArrowLeft size={15} aria-hidden />
      Team specs
    </Link>
  );
  const d = res.data;
  if (!d) {
    return (
      <Page title="Team spec" actions={back} wide>
        {res.error ? <ErrorNotice message={res.error} /> : <ListSkeleton count={3} />}
      </Page>
    );
  }
  const b = d.bundle;
  const [tone, label] = SPEC_STATE[b.states.spec];
  const tests = TESTS_STATE[b.states.tests];
  return (
    <Page
      wide
      title={b.title}
      subtitle={[`shared by ${d.owner}`, b.project].filter(Boolean).join(' · ')}
      actions={
        <div className="flex items-center gap-2">
          {back}
          <Badge tone={tone}>{label.replace('your', `${d.owner}'s`)}</Badge>
          {tests && <Badge tone={tests[0]}>{tests[1].replace('your', `${d.owner}'s`)}</Badge>}
        </div>
      }
    >
      {res.error && <ErrorNotice message={res.error} />}
      <div className="mt-3 space-y-4">
        <Meta>Read-only: {d.owner} edits and approves this in their own deck. Leave a comment below.</Meta>
        <Card className="space-y-2">
          <h2 className="text-[15px] font-semibold text-text-strong">Spec</h2>
          <Markdown text={b.files.spec} />
        </Card>
        <Card className="space-y-2">
          <h2 className="text-[15px] font-semibold text-text-strong">Unit testing</h2>
          <Markdown text={b.files.testing} />
        </Card>
        {b.diagrams.map((g) => (
          <Card key={g.id} className="space-y-2">
            <h2 className="text-[15px] font-semibold text-text-strong">{g.title}</h2>
            <Suspense fallback={CanvasFallback}>
              <ReadonlyCanvas content={g.content} />
            </Suspense>
          </Card>
        ))}
        {b.files.report.trim() && (
          <Card className="space-y-2">
            <h2 className="text-[15px] font-semibold text-text-strong">Tests built</h2>
            <Markdown text={b.files.report} />
            {b.tests.files.length > 0 && <ul className="list-disc pl-5 font-mono text-[12.5px] text-text">{b.tests.files.map((f) => <li key={f}>{f}</li>)}</ul>}
          </Card>
        )}
        <TeamComments owner={d.owner} task={d.task} comments={d.comments} onPosted={res.refresh} />
      </div>
    </Page>
  );
}
