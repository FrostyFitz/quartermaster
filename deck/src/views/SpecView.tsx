import { ArrowLeft, Check, ExternalLink, MessageSquareText, Send } from 'lucide-react';
import { useCallback, useState, type ReactNode } from 'react';
import { Markdown } from '../components/Markdown';
import { Page } from '../components/Page';
import { Badge, Button, Card, ErrorNotice, ListSkeleton, Meta } from '../components/ui';
import { useResource, postJson } from '../lib/api';
import { useDeck } from '../lib/deck';
import { deckPaths } from '../lib/paths';
import { Link } from '../lib/router';
import { ago } from '../lib/time';
import type { SpecItem } from '../lib/types';
import { Diagrams } from '../spec/Diagrams';
import { ToolFiles } from '../spec/ToolFiles';
import { ReviewCard } from '../spec/Review';
import { SyncNotices, SyncStatus } from '../spec/SyncNotice';
import { useSpecFile, type SpecFile } from '../spec/useSpecFile';
import { SPEC_STATE, TESTS_STATE } from './SpecListView';

// "project webapp" and "spec" read as set there; the rest name where it came from.
const sourceLabel = (s: string) => (s === 'spec' ? 'this spec' : s);

const CRITIQUE_STATE = { requested: 'Critique requested', 'in-progress': 'Critique in progress', ready: 'Critique ready' } as const;

export function Pane({ title, hint, file, preview }: { title: string; hint: string; file: SpecFile; preview: ReactNode }) {
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-semibold text-text-strong">{title}</h2>
          <Meta>{hint}</Meta>
        </div>
        <SyncStatus file={file} />
      </div>
      <SyncNotices file={file} />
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
  const spec = useSpecFile(id, 'spec', item?.files.spec, refresh);
  const testing = useSpecFile(id, 'testing', item?.files.testing, refresh);
  // Which drawings hold an edit that is not on the server yet; Approve waits for all of them.
  const [unsavedDiagrams, setUnsavedDiagrams] = useState<Record<string, boolean>>({});
  const onUnsaved = useCallback((did: string, unsaved: boolean) => setUnsavedDiagrams((cur) => (!!cur[did] === unsaved ? cur : { ...cur, [did]: unsaved })), []);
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

  const unsaved = spec.dirty || spec.conflict || testing.dirty || testing.conflict || Object.values(unsavedDiagrams).some(Boolean);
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
          {item.state === 'approved' && TESTS_STATE[item.tests.state] && <Badge tone={TESTS_STATE[item.tests.state]![0]}>{TESTS_STATE[item.tests.state]![1]}</Badge>}
        </div>
      }
    >
      {res.error && <ErrorNotice message={res.error} />}
      {item.reviewError && <ErrorNotice message={item.reviewError} />}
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
        {item.tool && <Card><Markdown text={spec.text} /></Card>}
        {item.tool ? <ToolFiles tool={item.tool} /> : <Pane title="Spec" hint="What changes, why, and how we will know it works. Markdown." file={spec} preview={<Markdown text={spec.text} />} />}
        <Pane title="Unit testing" hint="Which unit tests this change needs and what each one proves, or N/A and the reason. The worker writes the tests first and you approve them before any implementation." file={testing} preview={<Markdown text={testing.text} />} />
        <Diagrams item={item} refresh={refresh} onUnsaved={onUnsaved} />
        <ReviewCard item={item} refresh={refresh} />
        {(item.tests.report.content.trim() || item.testReview?.summary) && (
          <Card className="space-y-3">
            <div>
              <h2 className="text-[15px] font-semibold text-text-strong">Tests built</h2>
              <Meta>The worker wrote these first. Once you approve them they are locked: the worker may not change one without asking you.</Meta>
            </div>
            {item.testReview?.state === 'stale' && <Meta>The tests changed after the review, so its findings are out of date. The reviewer has to look again.</Meta>}
            {item.testReview?.state === 'unreviewed' && <Meta>Not reviewed: {item.testReview.reason ?? 'no reviewer could run'}. Read the report below yourself before you approve.</Meta>}
            {item.testReview?.summary && (
              <div>
                <Meta>Independent test review</Meta>
                <Markdown text={item.testReview.summary} />
              </div>
            )}
            {item.testReview?.full && item.testReview.full.trim() !== item.testReview.summary && (
              <details>
                <summary className="cursor-pointer text-[13px] font-medium text-text-strong">Criterion-by-criterion review</summary>
                <Markdown text={item.testReview.full} />
              </details>
            )}
            <details open={!item.testReview?.summary}>
              <summary className="cursor-pointer text-[13px] font-medium text-text-strong">Worker report</summary>
              <Markdown text={item.tests.report.content} />
              {item.tests.files.length > 0 && (
                <div className="mt-2">
                  <Meta>Recorded test files</Meta>
                  <ul className="mt-1 list-disc pl-5 font-mono text-[12.5px] text-text">
                    {item.tests.files.map((f) => <li key={f}>{f}</li>)}
                  </ul>
                </div>
              )}
            </details>
            {item.tests.amendments.length > 0 && (
              <div>
                <Meta>Changes you agreed to after approving</Meta>
                <ul className="mt-1 list-disc pl-5 text-[13px] text-text">
                  {item.tests.amendments.map((a) => <li key={a.at}>{a.why}</li>)}
                </ul>
              </div>
            )}
          </Card>
        )}
        {item.testReview && item.conformance && (
          <Card className="space-y-3">
            <div>
              <h2 className="text-[15px] font-semibold text-text-strong">Reviews</h2>
              <Meta>Each review is a separate reader that never changes anything. The worker is not the reader, so neither review is the builder marking its own work.</Meta>
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-medium text-text-strong">Test review: {item.testReview.effective} ({sourceLabel(item.testReview.source)})</span>
                <Button variant="ghost" className="border border-border-strong" disabled={busy} onClick={() => void act('test-review', { value: item.testReview!.effective === 'on' ? 'off' : 'on', requestId: crypto.randomUUID() }, `Test review turned ${item.testReview!.effective === 'on' ? 'off' : 'on'}.`)}>
                  Turn {item.testReview.effective === 'on' ? 'off' : 'on'} test review
                </Button>
              </div>
              <Meta>Before you are asked to approve the tests, an independent reader checks that each acceptance criterion has a test that would fail without it.</Meta>
            </div>
            <div className="flex flex-col items-start gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-medium text-text-strong">Conformance review: {item.conformance.effective} ({sourceLabel(item.conformance.source)})</span>
                <Button variant="ghost" className="border border-border-strong" disabled={busy} onClick={() => void act('conformance', { value: item.conformance!.effective === 'on' ? 'off' : 'on', requestId: crypto.randomUUID() }, `Conformance review turned ${item.conformance!.effective === 'on' ? 'off' : 'on'}.`)}>
                  Turn {item.conformance.effective === 'on' ? 'off' : 'on'} conformance review
                </Button>
              </div>
              <Meta>After the work is built, an independent reader compares it with this approved spec. High findings stop the worker from finishing until you accept or defer them.</Meta>
              {item.conformance.state === 'reviewed' && (
                <Meta>{item.conformance.openHigh.length ? `Open High findings: ${item.conformance.openHigh.join(', ')}.` : 'The last conformance review has no open High findings.'}</Meta>
              )}
              {item.conformance.state === 'unreviewed' && <Meta>Not reviewed: {item.conformance.reason ?? 'no reviewer could run'}.</Meta>}
            </div>
            {item.conformance.report.trim() && (
              <details>
                <summary className="cursor-pointer text-[13px] font-medium text-text-strong">Conformance review report</summary>
                <Markdown text={item.conformance.report} />
              </details>
            )}
          </Card>
        )}
        {(item.state === 'awaiting' || item.critique.state !== 'none') && (
          <Card className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-semibold text-text-strong">Critique</h2>
                <Meta>An independent reviewer reads this spec and writes its findings here. It is advice only: it never approves or blocks anything.</Meta>
              </div>
              {item.critique.state !== 'none' && <Badge tone={item.critique.state === 'ready' ? 'ok' : 'accent'}>{CRITIQUE_STATE[item.critique.state]}</Badge>}
            </div>
            {item.critique.state === 'ready' && (
              <>
                <Meta>Critique written {ago(item.critique.written!)}{item.critique.stale ? '. The spec has changed since it was asked for, so some findings may be out of date.' : '.'}</Meta>
                <Markdown text={item.critique.findings} />
              </>
            )}
            {item.critique.state === 'requested' && <Meta>Critique requested {ago(item.critique.requested!)}. Quartermaster will start the reviewer; the findings show here when they are written.</Meta>}
            {item.critique.state === 'in-progress' && <Meta>The reviewer is reading the spec now. The findings show here when they are written; you can approve or ask for changes meanwhile.</Meta>}
            {item.critique.state === 'none' && <Meta>No critique yet. Ask for one before you approve; it is optional.</Meta>}
            {item.state === 'awaiting' && ['none', 'ready'].includes(item.critique.state) && (
              <div>
                <Button variant="ghost" className="border border-border-strong" disabled={busy} onClick={() => void act('critique', { requestId: crypto.randomUUID() }, 'Critique requested. Quartermaster will start the reviewer; the findings show in this card.')}>
                  <MessageSquareText size={15} aria-hidden />
                  {item.critique.state === 'ready' ? 'Critique spec again' : 'Critique spec'}
                </Button>
              </div>
            )}
          </Card>
        )}
        <Card className="space-y-3">
          {item.state === 'draft' && item.queued && <Meta>Quartermaster has been asked to start a worker on this. You can keep editing anything above; the worker starts from your draft and keeps your text and drawings.</Meta>}
          {item.state === 'draft' && !item.queued && <Meta>The worker has not asked for approval yet. You can already edit anything above, and it sees your edits.</Meta>}
          {item.state === 'approved' && item.tests.state === 'na' && <Meta>You approved this spec. It says unit tests do not apply, so the worker has been told to start building.</Meta>}
          {item.state === 'approved' && ['none', 'draft'].includes(item.tests.state) && <Meta>You approved this spec. The worker is writing the unit tests first and will ask you to approve them before building.</Meta>}
          {item.state === 'approved' && item.tests.state === 'approved' && <Meta>You approved the spec and its unit tests. The worker has been told to start building.</Meta>}
          {item.tests.state === 'awaiting' && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Button disabled={busy || unsaved} onClick={() => void act('approve-tests', { rev: item.tests.rev }, 'Tests approved. Quartermaster will tell the worker to start building.')}>
                  <Check size={16} aria-hidden />
                  Approve tests
                </Button>
                {unsaved && <Meta>Waiting for your edits to save.</Meta>}
              </div>
              <div className="space-y-2">
                <label htmlFor="tests-comment" className="text-[13px] font-medium text-text-strong">Tests not right? Send them back</label>
                <textarea id="tests-comment" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Optional: what the tests should prove instead." className="min-h-20 w-full resize-y rounded-md border border-border bg-bg p-2.5 text-[13px] text-text" />
                <Button variant="ghost" className="border border-border-strong" disabled={busy || unsaved} onClick={() => void act('changes', { stage: 'tests', comment, requestId: crypto.randomUUID() }, 'Sent. The worker will revise the tests and ask again.')}>
                  <Send size={15} aria-hidden />
                  Ask for changes to the tests
                </Button>
              </div>
            </>
          )}
          {item.state === 'awaiting' && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Button disabled={busy || unsaved} onClick={() => void act('approve', { rev: item.rev }, 'Approved. Quartermaster will tell the worker to start.')}>
                  <Check size={16} aria-hidden />
                  Approve spec
                </Button>
                {item.review?.state === 'open' && <Meta>Approving merges the review pull request on GitHub.</Meta>}
                {item.tool && <Meta>Approving covers the {item.tool.files.filter((f) => f.covered).length} covered file(s) shown above.</Meta>}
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
