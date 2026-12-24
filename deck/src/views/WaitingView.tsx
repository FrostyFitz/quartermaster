import * as Dialog from '@radix-ui/react-dialog';
import { BellRing, Check, GitMerge, GitPullRequest, HelpCircle, Loader2, MessageCircleQuestion } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Page } from '../components/Page';
import { Badge, Button, Card, CareLabel, EmptyState, ErrorNotice, ListSkeleton, Meta, SectionTitle, StatRow, UrlLink } from '../components/ui';
import { postJson, useResource } from '../lib/api';
import { ProofPanel } from './ProofPanel';
import { Questions } from '../review/Questions';
import { useDeck, waitingCount } from '../lib/deck';
import { parseItemUrl, radarHref } from '../lib/radarLink';
import { deckPaths } from '../lib/paths';
import { Link } from '../lib/router';
import type { Fleet, MergeOutcome, Radar, ReviewItem } from '../lib/types';


const MAX_REPLY = 500;
type Pr = Fleet['waiting']['prs'][number];
type Question = Fleet['waiting']['questions'][number];

/** Pull requests the owner hid in this browser; kept in localStorage, never sent anywhere. */
const DISMISSED_KEY = 'qm-deck-dismissed-prs';
function readDismissed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** The repository and number for a GitHub or Azure DevOps pull request URL, as Radar names it. */
const parsePr = (url: string) => {
  const ref = parseItemUrl(url);
  return ref?.kind === 'pr' ? { repo: ref.repo, number: ref.number } : null;
};

/** A reply box with a Send button; `onSend` throws to show the reason under the box. */
function ReplyBox({ id, label, placeholder, onSend, extra }: { id: string; label: string; placeholder: string; onSend: (text: string) => Promise<void>; extra?: React.ReactNode }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSend(text.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };
  return (
    <form onSubmit={send} className="mt-2 space-y-2">
      <label htmlFor={id} className="sr-only">{label}</label>
      <textarea
        id={id}
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={MAX_REPLY}
        rows={2}
        placeholder={placeholder}
        disabled={busy}
        className="block w-full resize-y rounded-md border border-border bg-bg px-3 py-2 text-[13.5px] text-text outline-none placeholder:text-muted focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent"
      />
      {error && <ErrorNotice message={error} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={busy || !text.trim()}>{busy && <Loader2 size={14} aria-hidden className="animate-spin" />} Send</Button>
        {extra}
      </div>
    </form>
  );
}

/** A held task that backs a review's questions: each question has its own buttons, so no single click can close the lot. */
function ReviewQuestions({ reviewId, onChanged }: { reviewId: string; onChanged: () => void }) {
  const res = useResource<ReviewItem>(`/api/reviews/${encodeURIComponent(reviewId)}`, 8_000);
  if (res.error) return <ErrorNotice message={res.error} />;
  const item = res.data;
  if (!item?.hold || item.questions.length === 0) return null;
  return <Questions reviewId={item.id} hold={item.hold} questions={item.questions} onChanged={() => { res.refresh(); onChanged(); }} />;
}

function DecisionActions({ id, options, onRecorded }: { id: string; options: { label: string; answer: string }[]; onRecorded: (answer: string) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const record = (body: { text?: string; drop?: boolean; option?: string }) => postJson<{ answer: string }>('/api/waiting/decision', { task: id, ...body }).then((r) => onRecorded(r.answer));
  const submit = (body: { drop?: boolean; option?: string } = { drop: true }) => async () => {
    setBusy(true);
    setError(null);
    try {
      await record(body);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };
  return (
    <>
      {options.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Quick answers">
          {options.map((o) => (
            <Button key={o.label} type="button" title={o.answer} disabled={busy} onClick={submit({ option: o.label })}>{o.label}</Button>
          ))}
        </div>
      )}
      <ReplyBox
        id={`reply-${id}`}
        label="Your reply"
        placeholder="Your answer, or what to change it to…"
        onSend={(text) => record({ text })}
        extra={
          confirming ? (
            <span className="ml-auto flex items-center gap-2 text-[12.5px] text-muted">
              Close this decision as no longer needed?
              <Button type="button" variant="ghost" onClick={() => setConfirming(false)} disabled={busy} className="border border-border">Cancel</Button>
              <Button type="button" onClick={submit()} disabled={busy}>{busy && <Loader2 size={14} aria-hidden className="animate-spin" />} Confirm drop</Button>
            </span>
          ) : (
            <Button type="button" variant="ghost" onClick={() => setConfirming(true)} className="ml-auto border border-border">Drop it</Button>
          )
        }
      />
      {error && <ErrorNotice message={error} />}
    </>
  );
}

function MergePrDialog({ pr, target, onClose, onMerged }: { pr: Pr; target: { repo: string; number: number }; onClose: () => void; onMerged: (out: MergeOutcome) => void }) {
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const name = `${target.repo}#${target.number}`;
  const go = async () => {
    setBusy(true);
    setRefusal(null);
    try {
      // The merge itself is Radar's guarded action; this dialog is the confirmation.
      onMerged(await postJson<MergeOutcome>('/api/radar/action', { repo: target.repo, kind: 'pr', number: target.number, action: 'merge', confirm: name }));
    } catch (err) {
      setRefusal(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };
  return (
    <Dialog.Root open onOpenChange={(o) => !o && !busy && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content aria-describedby="wait-merge-desc" className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[min(92vw,460px)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-bg-elevated p-4 shadow-lg">
          <Dialog.Title className="mb-1 text-[15px] font-semibold text-text-strong">Merge {name}?</Dialog.Title>
          <p id="wait-merge-desc" className="mb-3 break-words text-[13px] text-muted">{pr.title}. Quartermaster’s merge command checks that every check is green and has reported, and refuses otherwise. Once merged, Quartermaster is sent a note so it can clean up.</p>
          {refusal && <div className="mb-3"><ErrorNotice message={refusal} /></div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy} className="border border-border">Cancel</Button>
            <Button type="button" onClick={go} disabled={busy}>{busy ? <Loader2 size={14} aria-hidden className="animate-spin" /> : <GitMerge size={14} aria-hidden />} Merge</Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function QuestionReply({ q, onSent }: { q: Question; onSent: () => void }) {
  const id = `${q.workerId}-${q.key ?? ''}`;
  return (
    <ReplyBox
      id={`qreply-${id}`}
      label="Your reply to the worker"
      placeholder="Your reply. Quartermaster passes it on to the worker…"
      onSend={async (text) => {
        // The deck never types into a worker: this is a note to Quartermaster, which relays it.
        const note = [`Reply to a question from the worker on “${q.workerTitle}” (task ${q.workerId}). Please relay it to that worker.`, '', ...q.summary.split('\n').map((l) => `> ${l}`), '', text].join('\n');
        await postJson('/api/messages', { text: note, requestId: `waiting-q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` });
        onSent();
      }}
    />
  );
}

export function WaitingView() {
  const { fleet } = useDeck();
  const f = fleet.data;
  const radar = useResource<Radar>('/api/radar', 60_000);
  const repos = radar.data?.repos.map((r) => r.repo) ?? [];
  const total = waitingCount(f);
  const [answered, setAnswered] = useState<Record<string, { title: string; answer: string }>>({});
  const [asked, setAsked] = useState<Set<string>>(new Set());
  const [merged, setMerged] = useState<Map<string, MergeOutcome>>(new Map());
  const [mergeFor, setMergeFor] = useState<Pr | null>(null);
  const [dismissed, setDismissed] = useState<string[]>(readDismissed);
  const setDismissedSaved = (next: string[]) => {
    setDismissed(next);
    try {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
    } catch {}
  };
  const prs = f?.waiting.prs.filter((p) => !dismissed.includes(p.url)) ?? [];
  const hiddenPrs = (f?.waiting.prs.length ?? 0) - prs.length;
  return (
    <Page title="Waiting on you" subtitle="Pull requests ready for review and decisions that only you can make. Reply, drop or merge right here.">
      {fleet.error && !f && <ErrorNotice message={fleet.error} />}
      {!f && !fleet.error && <ListSkeleton />}
      {f && (
        <StatRow
          stats={[
            { label: 'Ready for review', value: f.waiting.prs.length, accent: true },
            { label: 'Decisions', value: f.waiting.decisions.length, accent: true },
            { label: 'Worker questions', value: f.waiting.questions.length, accent: true },
            { label: 'Set aside', value: f.waiting.deferred },
          ]}
        />
      )}
      {f && total === 0 && (
        <Card>
          <EmptyState icon={BellRing} title="Nothing is waiting on you" hint="New pull requests and decisions show up here as soon as a worker reports them." />
        </Card>
      )}
      {f && f.waiting.prs.length > 0 && (
        <section aria-labelledby="sec-prs">
          <SectionTitle title="Ready for review" count={prs.length} hint="Merging asks you to confirm first" />
          <ul id="sec-prs" className="space-y-2.5">
            {prs.map((pr) => {
              const target = parsePr(pr.url);
              const canMerge = !!target && repos.some((r) => r.toLowerCase() === target.repo.toLowerCase());
              return (
                <li key={pr.id}>
                  <Card>
                    <div className="flex items-start gap-3">
                      <GitPullRequest size={18} aria-hidden className="mt-0.5 shrink-0 text-ok-text" />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="font-medium text-text-strong">{pr.title}</div>
                        {(() => {
                          const to = radarHref(pr.url, repos);
                          return to ? <Link to={to} className="block w-fit max-w-full break-all font-mono text-[12.5px] text-accent underline-offset-2 hover:underline">{pr.url}</Link> : <UrlLink url={pr.url} />;
                        })()}
                        {pr.repo && <Meta>{pr.repo}</Meta>}
                        <CareLabel care={pr.care} />
                        <ProofPanel task={pr.id} repo={canMerge && target ? repos.find((r) => r.toLowerCase() === target.repo.toLowerCase()) ?? target.repo : null} number={canMerge && target ? target.number : null} list={target && !radar.data ? radar : null} />
                        {merged.has(pr.url) ? (
                          merged.get(pr.url)?.notified === false
                            ? <p role="status" className="text-[13px] text-warn-text">{merged.get(pr.url)?.warning ?? 'Merged, but Quartermaster could not be notified; tell it in chat.'}</p>
                            : <p role="status" className="flex items-center gap-1.5 text-[13px] text-ok-text"><Check size={14} aria-hidden /> Merged. Quartermaster has been notified and will clean up.</p>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {canMerge && <Button onClick={() => setMergeFor(pr)}><GitMerge size={14} aria-hidden /> Merge…</Button>}
                            <Button variant="ghost" className="border border-border" onClick={() => setDismissedSaved([...dismissed, pr.url])}>Dismiss</Button>
                          </div>
                        )}
                      </div>
                      <Badge tone="ok">Checks green</Badge>
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
          {hiddenPrs > 0 && (
            <p className="mt-2 text-[12px] text-muted">
              {hiddenPrs} dismissed in this browser. <button type="button" className="text-accent underline-offset-2 hover:underline" onClick={() => setDismissedSaved([])}>Show again</button>
            </p>
          )}
        </section>
      )}
      {mergeFor && (() => {
        const target = parsePr(mergeFor.url);
        return target ? <MergePrDialog pr={mergeFor} target={{ ...target, repo: repos.find((r) => r.toLowerCase() === target.repo.toLowerCase()) ?? target.repo }} onClose={() => setMergeFor(null)} onMerged={(out) => { setMerged(new Map(merged).set(mergeFor.url, out)); setMergeFor(null); fleet.refresh(); }} /> : null;
      })()}
      {f && (f.waiting.decisions.length > 0 || Object.keys(answered).length > 0) && (
        <section aria-labelledby="sec-decisions">
          <SectionTitle title="Decisions" count={f.waiting.decisions.length} hint="Your words close the decision" />
          <ul id="sec-decisions" className="space-y-2.5">
            {Object.entries(answered).filter(([id]) => !f.waiting.decisions.some((d) => d.id === id)).map(([id, a]) => (
              <li key={id}>
                <Card>
                  <div className="flex items-start gap-3">
                    <Check size={18} aria-hidden className="mt-0.5 shrink-0 text-ok-text" />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="font-medium text-text-strong">{a.title}</div>
                      <p role="status" className="break-words text-[13px] text-ok-text">Recorded: “{a.answer}”</p>
                    </div>
                  </div>
                </Card>
              </li>
            ))}
            {f.waiting.decisions.filter((d) => !answered[d.id]).map((d) => (
              <li key={d.id}>
                <Card>
                  <div className="flex items-start gap-3">
                    <HelpCircle size={18} aria-hidden className="mt-0.5 shrink-0 text-warn-text" />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="font-medium text-text-strong">{d.title}</div>
                      {d.holdReason && <p className="text-[13px] text-text">{d.holdReason}</p>}
                      <Meta>
                        {d.repo ? `${d.repo} · ` : ''}
                        {d.holdAgeDays === null ? 'waiting' : d.holdAgeDays === 0 ? 'raised today' : `waiting ${d.holdAgeDays} day${d.holdAgeDays === 1 ? '' : 's'}`}
                      </Meta>
                      {d.review && <ReviewQuestions reviewId={d.review} onChanged={fleet.refresh} />}
                      {d.specId && (
                        <p className="text-[13px] text-text">
                          Approving a spec happens on its Spec page, where its review is read and merged.{' '}
                          <Link to={`${deckPaths.spec}/${encodeURIComponent(d.specId)}`} className="font-medium text-accent-text underline">Open spec page to approve</Link>
                        </p>
                      )}
                      <DecisionActions id={d.id} options={d.review ? [] : d.holdOptions} onRecorded={(answer) => { setAnswered((a) => ({ ...a, [d.id]: { title: d.title, answer } })); fleet.refresh(); }} />
                    </div>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
          {f.waiting.deferred > 0 && <p className="mt-2 text-[12px] text-muted">{f.waiting.deferred} more {f.waiting.deferred === 1 ? 'decision is' : 'decisions are'} set aside for later.</p>}
        </section>
      )}
      {f && f.waiting.questions.length > 0 && (
        <section aria-labelledby="sec-questions">
          <SectionTitle title="Questions from workers" count={f.waiting.questions.length} />
          <ul id="sec-questions" className="space-y-2.5">
            {f.waiting.questions.map((q) => (
              <li key={`${q.workerId}-${q.key ?? ''}`}>
                <Card>
                  <div className="flex items-start gap-3">
                    <MessageCircleQuestion size={18} aria-hidden className="mt-0.5 shrink-0 text-info-text" />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="font-medium text-text-strong">{q.summary}</div>
                      <Meta>From the worker on “{q.workerTitle}”. Quartermaster has not yet put this to you in plain words. Your reply goes to Quartermaster, which passes it on.</Meta>
                      {asked.has(`${q.workerId}-${q.key ?? ''}`) ? (
                        <p role="status" className="flex items-center gap-1.5 text-[13px] text-ok-text"><Check size={14} aria-hidden /> Sent to Quartermaster.</p>
                      ) : (
                        <QuestionReply q={q} onSent={() => setAsked((a) => new Set(a).add(`${q.workerId}-${q.key ?? ''}`))} />
                      )}
                    </div>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Page>
  );
}
