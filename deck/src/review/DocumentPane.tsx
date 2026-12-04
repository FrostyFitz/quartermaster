import { FileText } from 'lucide-react';
import { Fragment, useMemo } from 'react';
import { cn } from '../lib/cn';
import type { Finding, Severity, Thread } from '../lib/types';
import { Pin, SEVERITY, ThreadCard } from './parts';

const RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

/** The document as published: one numbered row per line, findings pinned to their line ranges, questions under the line they ask about. */
export function DocumentPane({ text, findings, threads, active, onPin }: { text: string; findings: Finding[]; threads: Thread[]; active: string | null; onPin: (id: string) => void }) {
  const rows = useMemo(() => {
    let fenced = false;
    return text.split('\n').map((t) => {
      const fence = /^\s*(```|~~~)/.test(t);
      const code = fenced || fence;
      if (fence) fenced = !fenced;
      return { t, code, heading: !code && /^#{1,6}\s/.test(t) };
    });
  }, [text]);

  const ranged = findings.filter((f): f is Finding & { location: { kind: 'lines'; start: number; end: number } } => f.location?.kind === 'lines');
  const worst = (n: number) => ranged.filter((f) => f.location.start <= n && n <= f.location.end).sort((a, b) => RANK[a.severity] - RANK[b.severity])[0];
  const pinsAt = (n: number) => ranged.filter((f) => f.location.start === n);
  const activeRange = ranged.find((f) => f.id === active)?.location;
  const threadsAfter = (n: number) => threads.filter((t) => t.anchor.kind === 'lines' && t.anchor.end === n);

  return (
    <section aria-label="Document" className="overflow-hidden rounded-xl border border-border bg-card">
      <h2 className="flex items-center gap-2 border-b border-border px-4 py-2.5 text-[13px] font-semibold text-text-strong">
        <FileText size={15} aria-hidden className="text-muted" />
        Document
        <span className="font-normal text-muted">{rows.length} {rows.length === 1 ? 'line' : 'lines'}</span>
      </h2>
      <div className="scroll-pane lg:max-h-[calc(100vh-9rem)] lg:overflow-auto">
        <ol data-askable="document" className="py-2 text-[13.5px] leading-6">
          {rows.map((r, i) => {
            const n = i + 1;
            const w = worst(n);
            const on = activeRange && activeRange.start <= n && n <= activeRange.end;
            return (
              <Fragment key={n}>
                <li
                  id={`line-${n}`}
                  data-line={n}
                  className={cn('grid grid-cols-[2rem_2.25rem_minmax(0,1fr)] sm:grid-cols-[2.25rem_3rem_minmax(0,1fr)] border-l-[3px] border-l-transparent', w && cn(SEVERITY[w.severity].edge, SEVERITY[w.severity].tint), on && 'bg-accent-subtle')}
                >
                  <span className="flex select-none items-start justify-end gap-0.5 py-px pr-1">
                    {pinsAt(n).map((f) => (
                      <Pin key={f.id} n={f.n} severity={f.severity} active={active === f.id} label={`Finding ${f.n}: ${f.title}`} onClick={() => onPin(f.id)} />
                    ))}
                  </span>
                  <span aria-hidden className="select-none py-px pr-3 text-right font-mono text-[11.5px] leading-6 text-muted">{n}</span>
                  <span data-text className={cn('min-w-0 whitespace-pre-wrap break-words py-px pr-4', r.code && 'font-mono text-[12.5px]', r.heading && 'font-semibold text-text-strong')}>{r.t || ' '}</span>
                </li>
                {threadsAfter(n).map((t) => (
                  <li key={t.id} className="px-3 py-2 sm:pl-[5.25rem]">
                    <ThreadCard thread={t} />
                  </li>
                ))}
              </Fragment>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
