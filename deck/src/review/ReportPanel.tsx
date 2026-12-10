import { BookOpen, Check, Crosshair, MessageSquarePlus, Scale } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Card, Meta, SectionTitle } from '../components/ui';
import { postJson } from '../lib/api';
import { cn } from '../lib/cn';
import type { Decision, Finding, ReviewItem, Thread } from '../lib/types';
import { useAsk } from './ask';
import { Pin, SEVERITY, ThreadCard } from './parts';
import { Questions } from './Questions';

function AskButton({ onClick, label = 'Ask about this' }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium text-muted hover:bg-bg-hover hover:text-text">
      <MessageSquarePlus size={14} aria-hidden />
      {label}
    </button>
  );
}

function DecisionCard({ reviewId, d, onChanged }: { reviewId: string; d: Decision; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function pick(option: number) {
    setBusy(true);
    setError(null);
    try {
      await postJson(`/api/reviews/${encodeURIComponent(reviewId)}/answer`, { task: d.task, option });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not record the answer.');
    } finally {
      setBusy(false);
      onChanged();
    }
  }
  return (
    <Card className={cn(d.state === 'open' && 'border-accent/50')}>
      <div className="mb-2 flex items-start gap-2">
        <Scale size={16} aria-hidden className="mt-0.5 shrink-0 text-accent" />
        <p className="min-w-0 flex-1 font-medium text-text-strong">{d.question}</p>
        {d.state === 'closed' && <Badge tone="ok"><Check size={12} aria-hidden />Answered</Badge>}
      </div>
      {d.state === 'open' && (
        <div className="flex flex-wrap gap-2">
          {d.options.map((o, i) => (
            <Button key={o.label} variant="ghost" disabled={busy} onClick={() => void pick(i)} className="border border-border-strong max-sm:w-full">
              {o.label}
            </Button>
          ))}
        </div>
      )}
      {d.state === 'closed' && <p className="text-[13px] text-text">{d.chosen ? <>You chose “{d.chosen.label}”.</> : 'This decision has been answered.'}</p>}
      {d.state === 'gone' && <p className="text-[13px] text-muted">The decision this question belonged to no longer exists.</p>}
      {d.state === 'unknown' && <p className="text-[13px] text-warn-text">Could not check whether this decision is still open. It will be checked again shortly.</p>}
      <div aria-live="polite" className="text-[13px] text-danger-text">{error}</div>
    </Card>
  );
}

function FindingCard({ f, active, threads, onPick, onShow, showLabel }: { f: Finding; active: boolean; threads: Thread[]; onPick: () => void; onShow: () => void; showLabel: string | null }) {
  const ask = useAsk();
  const s = SEVERITY[f.severity];
  return (
    <li>
      <Card id={`finding-${f.id}`} className={cn('border-l-4', s.edge, active && 'ring-2 ring-accent')}>
        <div data-askable="finding" data-finding={f.id}>
          <div className="mb-1.5 flex items-start gap-2.5">
            <Pin n={f.n} severity={f.severity} active={active} label={`Finding ${f.n}`} onClick={onPick} />
            <h3 className="min-w-0 flex-1 text-[14px] font-semibold text-text-strong">{f.title}</h3>
            <Badge tone={s.tone}>{s.label}</Badge>
          </div>
          {f.detail && <p className="mb-2 whitespace-pre-wrap break-words text-[13.5px] text-text">{f.detail}</p>}
          <p className="flex items-start gap-1.5 text-[12.5px] text-muted">
            <BookOpen size={14} aria-hidden className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">
              <span className="sr-only">Reason: </span>
              {f.rule}
            </span>
          </p>
        </div>
        <div className="-mb-1 mt-2 flex flex-wrap items-center gap-1">
          {showLabel && (
            <button type="button" onClick={onShow} className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium text-accent hover:bg-accent-subtle">
              <Crosshair size={14} aria-hidden />
              {showLabel}
            </button>
          )}
          <AskButton onClick={() => ask({ quote: [f.title, f.detail].filter(Boolean).join('\n'), anchor: { kind: 'finding', id: f.id } })} />
        </div>
        {threads.length > 0 && (
          <div className="mt-2 space-y-2">
            {threads.map((t) => <ThreadCard key={t.id} thread={t} showQuote={false} />)}
          </div>
        )}
      </Card>
    </li>
  );
}

export function ReportPanel({ item, active, screens, onPick, onShow, onChanged }: { item: ReviewItem; active: string | null; screens: ReviewItem['screens']; onPick: (id: string) => void; onShow: (f: Finding) => void; onChanged: () => void }) {
  const ask = useAsk();
  const inSection = (name: string) => item.threads.filter((t) => t.anchor.kind === 'section' && t.anchor.name === name);
  const general = item.threads.filter((t) => t.anchor.kind === 'general');
  const locationLabel = (f: Finding) =>
    f.location?.kind === 'lines'
      ? f.location.start === f.location.end ? `Show line ${f.location.start}` : `Show lines ${f.location.start}–${f.location.end}`
      : f.location?.kind === 'spot' ? `Show on ${screens[f.location.screen]?.title ?? 'screen'}` : null;

  return (
    <div className="space-y-6">
      {item.hold && item.questions.length > 0 && <Questions reviewId={item.id} hold={item.hold} questions={item.questions} onChanged={onChanged} />}
      {item.decisions.length > 0 && (
        <section aria-labelledby="rv-decisions" className="space-y-2.5">
          <SectionTitle title={item.decisions.some((d) => d.state === 'open') ? 'Needs your decision' : 'Decision'} count={item.decisions.length} />
          <div id="rv-decisions" className="space-y-2.5">
            {item.decisions.map((d) => <DecisionCard key={d.task} reviewId={item.id} d={d} onChanged={onChanged} />)}
          </div>
        </section>
      )}

      <section aria-labelledby="rv-read">
        <SectionTitle title="Overall read" />
        <Card>
          <div data-askable="section" data-section="Overall read" id="rv-read">
            <p className="whitespace-pre-wrap break-words text-[14px] text-text">{item.summary}</p>
          </div>
          <div className="-mb-1 mt-2"><AskButton onClick={() => ask({ quote: item.summary, anchor: { kind: 'section', name: 'Overall read' } })} /></div>
          {inSection('Overall read').map((t) => <div key={t.id} className="mt-2"><ThreadCard thread={t} showQuote={false} /></div>)}
        </Card>
      </section>

      {item.working.length > 0 && (
        <section aria-labelledby="rv-working">
          <SectionTitle title="What's working" count={item.working.length} />
          <Card>
            <div data-askable="section" data-section="What's working" id="rv-working">
              <ul className="space-y-1.5">
                {item.working.map((w) => (
                  <li key={w} className="flex items-start gap-2 text-[13.5px] text-text">
                    <Check size={15} aria-hidden className="mt-1 shrink-0 text-ok-text" />
                    <span className="min-w-0 break-words">{w}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="-mb-1 mt-2"><AskButton onClick={() => ask({ quote: item.working.join('\n'), anchor: { kind: 'section', name: "What's working" } })} /></div>
            {inSection("What's working").map((t) => <div key={t.id} className="mt-2"><ThreadCard thread={t} showQuote={false} /></div>)}
          </Card>
        </section>
      )}

      <section aria-labelledby="rv-findings">
        <SectionTitle title="Findings" count={item.findings.length} hint="Most serious first" />
        {item.findings.length === 0 ? (
          <Card><p className="text-[13.5px] text-text">No findings. Nothing in this item needs changing.</p></Card>
        ) : (
          <ol id="rv-findings" className="space-y-2.5">
            {item.findings.map((f) => (
              <FindingCard
                key={f.id}
                f={f}
                active={active === f.id}
                threads={item.threads.filter((t) => t.anchor.kind === 'finding' && t.anchor.id === f.id)}
                onPick={() => onPick(f.id)}
                onShow={() => onShow(f)}
                showLabel={locationLabel(f)}
              />
            ))}
          </ol>
        )}
      </section>

      {general.length > 0 && (
        <section aria-labelledby="rv-general">
          <SectionTitle title="Your questions" count={general.length} />
          <div id="rv-general" className="space-y-2.5">{general.map((t) => <ThreadCard key={t.id} thread={t} />)}</div>
        </section>
      )}
      <Meta>Select any text and choose “Ask about this” to put a question to Quartermaster. Its answer appears under the text.</Meta>
    </div>
  );
}
