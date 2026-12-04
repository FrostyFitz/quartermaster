import * as Dialog from '@radix-ui/react-dialog';
import { MessageSquarePlus, X } from 'lucide-react';
import { createContext, useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '../components/ui';
import { postJson } from '../lib/api';
import type { Anchor } from '../lib/types';

/** What the captain is asking about: the words they chose and where those words sit. */
export interface AskTarget {
  quote: string;
  anchor: Anchor;
}
export const AskContext = createContext<(t: AskTarget) => void>(() => {});
export const useAsk = () => useContext(AskContext);

const MAX_QUESTION = 1500;
const newRequestId = () => `ask-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const elementOf = (n: Node | null) => (n && n.nodeType === Node.ELEMENT_NODE ? (n as Element) : (n?.parentElement ?? null));

/** Work out which part of the page a text selection sits in; null when it spans parts or leaves them. */
function targetFor(range: Range, quote: string): AskTarget | null {
  const root = elementOf(range.commonAncestorContainer)?.closest<HTMLElement>('[data-askable]');
  if (!root) return null;
  const kind = root.dataset.askable;
  if (kind === 'document') {
    const a = elementOf(range.startContainer)?.closest<HTMLElement>('[data-line]');
    const b = elementOf(range.endContainer)?.closest<HTMLElement>('[data-line]');
    if (!a || !b) return null;
    const start = Number(a.dataset.line);
    let end = Number(b.dataset.line);
    // A selection that ends at the very start of the next line does not include that line.
    if (range.endOffset === 0 && end > start) end -= 1;
    return { quote, anchor: { kind: 'lines', start, end: Math.max(start, end) } };
  }
  if (kind === 'finding') return { quote, anchor: { kind: 'finding', id: root.dataset.finding ?? '' } };
  if (kind === 'section') return { quote, anchor: { kind: 'section', name: root.dataset.section ?? '' } };
  return null;
}

/** The "Ask about this" button that appears next to any selected report or document text. */
export function SelectionAsk() {
  const ask = useAsk();
  const [sel, setSel] = useState<{ target: AskTarget; top: number; left: number } | null>(null);
  useEffect(() => {
    const update = () => {
      const s = document.getSelection();
      const quote = s?.toString().trim() ?? '';
      if (!s || s.isCollapsed || s.rangeCount === 0 || !quote) return setSel(null);
      const range = s.getRangeAt(0);
      const target = targetFor(range, quote);
      if (!target) return setSel(null);
      const r = range.getBoundingClientRect();
      setSel({ target, top: r.bottom, left: r.left + r.width / 2 });
    };
    document.addEventListener('selectionchange', update);
    return () => document.removeEventListener('selectionchange', update);
  }, []);
  if (!sel) return null;
  // On a phone the system's own selection menu sits at the selection, so the button waits at the bottom.
  const narrow = innerWidth < 768;
  const style = narrow
    ? { bottom: 16, left: '50%', transform: 'translateX(-50%)' }
    : { top: Math.min(sel.top + 8, innerHeight - 56), left: Math.max(8, Math.min(sel.left - 70, innerWidth - 152)) };
  return (
    <button
      type="button"
      style={{ position: 'fixed', ...style }}
      // Pressing the button must not clear the selection it is about to quote.
      onPointerDown={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => ask(sel.target)}
      className="z-30 inline-flex min-h-10 items-center gap-2 rounded-full bg-accent px-4 text-sm font-medium text-accent-fg shadow-lg hover:bg-accent-hover"
    >
      <MessageSquarePlus size={16} aria-hidden />
      Ask about this
    </button>
  );
}

export function AskDialog({ reviewId, target, onClose, onSent }: { reviewId: string; target: AskTarget | null; onClose: () => void; onSent: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One request id per draft: a retry after a flaky response replays instead of duplicating.
  const requestId = useRef(newRequestId());
  useEffect(() => {
    if (target) {
      setText('');
      setError(null);
      requestId.current = newRequestId();
    }
  }, [target]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!target || !text.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await postJson(`/api/reviews/${encodeURIComponent(reviewId)}/ask`, { requestId: requestId.current, quote: target.quote, anchor: target.anchor, question: text.trim() });
      onSent();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the question.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Root open={target !== null} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content aria-describedby={undefined} onOpenAutoFocus={(e) => { e.preventDefault(); document.getElementById('ask-text')?.focus(); }} className="fixed inset-x-4 top-[10vh] z-50 mx-auto max-w-lg rounded-xl border border-border bg-bg-elevated p-4 shadow-lg">
          <div className="mb-3 flex items-center gap-2">
            <Dialog.Title className="flex-1 text-[15px] font-semibold text-text-strong">Ask about this</Dialog.Title>
            <Dialog.Close aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-md text-muted hover:bg-bg-hover hover:text-text">
              <X size={18} aria-hidden />
            </Dialog.Close>
          </div>
          {target?.quote && <blockquote className="mb-3 max-h-32 overflow-y-auto whitespace-pre-wrap break-words rounded-md border-l-2 border-accent bg-accent-subtle px-3 py-2 text-[13px] text-text">{target.quote}</blockquote>}
          <form onSubmit={submit} className="space-y-2.5">
            <label htmlFor="ask-text" className="block text-[13px] font-medium text-text-strong">Your question</label>
            <textarea
              id="ask-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && void submit(e)}
              maxLength={MAX_QUESTION}
              rows={4}
              className="block w-full resize-y rounded-md border border-border bg-bg px-3 py-2 text-[14px] text-text outline-none placeholder:text-muted focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent"
              placeholder="What would you like to know?"
            />
            <div className="flex items-center gap-3">
              <Button type="submit" disabled={busy || !text.trim()}>{busy ? 'Sending…' : 'Send'}</Button>
              <span className="text-[12px] text-muted">Quartermaster answers here, under the text.</span>
            </div>
            <div aria-live="polite" className="min-h-5 text-[13px] text-danger-text">{error}</div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
