import { Check, ListChecks } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Card, SectionTitle } from '../components/ui';
import { postJson } from '../lib/api';
import { cn } from '../lib/cn';
import type { ReviewItem } from '../lib/types';

/** Many questions answered under one held task: a click records that question's answer, and the task closes on the last one or on Done for now. */
export function Questions({ reviewId, hold, questions, onChanged }: { reviewId: string; hold: NonNullable<ReviewItem['hold']>; questions: ReviewItem['questions']; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const open = hold.state === 'open';
  const answered = questions.filter((q) => q.chosen).length;

  async function send(action: 'question' | 'finish', body: object = {}) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const out = await postJson<{ closed?: boolean; notified?: boolean; warning?: string }>(`/api/reviews/${encodeURIComponent(reviewId)}/${action}`, body);
      if (out?.closed && out.notified === false) setNotice({ ok: false, text: `Your answers are saved and these questions are closed, but Quartermaster could not be notified. Ask Quartermaster to read the answers for review ${reviewId}.` });
      else if (out?.closed) setNotice({ ok: true, text: 'Your answers were sent to Quartermaster.' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not record the answer.');
    } finally {
      setBusy(false);
      onChanged();
    }
  }

  return (
    <section aria-labelledby="rv-questions" className="space-y-2.5">
      <SectionTitle title={open ? 'Questions for you' : 'Your answers'} count={questions.length} hint={`${answered} answered`} />
      <div id="rv-questions" className="space-y-2.5">
        {questions.map((q) => (
          <div key={q.id} data-question={q.id}>
          <Card className={cn(open && !q.chosen && 'border-accent/50')}>
            <p className="mb-2 font-medium text-text-strong">{q.question}</p>
            {open && (
              <div className="flex flex-wrap gap-2">
                {q.options.map((o, i) => (
                  <Button key={o.label} variant="ghost" disabled={busy} aria-pressed={q.chosen?.label === o.label} onClick={() => void send('question', { question: q.id, option: i })} className={cn('border border-border-strong max-sm:w-full', q.chosen?.label === o.label && 'border-accent bg-accent-subtle')}>
                    {q.chosen?.label === o.label && <Check size={14} aria-hidden />}
                    {o.label}
                    {o.recommended && <Badge tone="ok" className="ml-1.5">Recommended</Badge>}
                  </Button>
                ))}
              </div>
            )}
            <p className="mt-2 text-[13px] text-text">{q.chosen ? <>You chose “{q.chosen.label}”.</> : open ? <span className="text-muted">Not answered yet.</span> : <span className="text-muted">Left open.</span>}</p>
          </Card>
          </div>
        ))}
      </div>
      {open && (
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={busy || answered === 0} onClick={() => void send('finish')}>
            <ListChecks size={15} aria-hidden />
            Done for now
          </Button>
          <span className="text-[12.5px] text-muted">Answer some now and the rest later; Quartermaster hears the answers when you finish or answer the last one.</span>
        </div>
      )}
      {hold.state === 'gone' && <p className="text-[13px] text-muted">The decision these questions belonged to no longer exists.</p>}
      {hold.state === 'unknown' && <p className="text-[13px] text-warn-text">Could not check whether these questions are still open. It will be checked again shortly.</p>}
      <div aria-live="polite" className="text-[13px] text-danger-text">{error}</div>
      {notice && <p role="status" className={cn('text-[13px]', notice.ok ? 'text-ok-text' : 'text-warn-text')}>{notice.text}</p>}
    </section>
  );
}
