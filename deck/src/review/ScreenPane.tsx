import { Image } from 'lucide-react';
import { useState } from 'react';
import { cn } from '../lib/cn';
import type { Finding } from '../lib/types';
import { Pin } from './parts';

export function ScreenPane({ screens, findings, active, screen, onScreen, onPin }: { screens: { title: string; url: string }[]; findings: Finding[]; active: string | null; screen: number; onScreen: (n: number) => void; onPin: (id: string) => void }) {
  const [failed, setFailed] = useState(false);
  const here = screens[screen];
  const pins = findings.filter((f): f is Finding & { location: { kind: 'spot'; screen: number; x: number; y: number } } => f.location?.kind === 'spot' && f.location.screen === screen);
  return (
    <section aria-label="Screens" className="overflow-hidden rounded-xl border border-border bg-card">
      <h2 className="flex items-center gap-2 border-b border-border px-4 py-2.5 text-[13px] font-semibold text-text-strong">
        <Image size={15} aria-hidden className="text-muted" />
        {here.title}
      </h2>
      {screens.length > 1 && (
        <div role="group" aria-label="Screens in this review" className="flex flex-wrap gap-1.5 border-b border-border px-3 py-2">
          {screens.map((s, n) => (
            <button
              key={s.url}
              type="button"
              aria-pressed={n === screen}
              onClick={() => { onScreen(n); setFailed(false); }}
              className={cn('min-h-8 rounded-md px-2.5 text-[12.5px] font-medium', n === screen ? 'bg-accent-subtle text-accent' : 'text-muted hover:bg-bg-hover hover:text-text')}
            >
              {s.title}
            </button>
          ))}
        </div>
      )}
      <div className="p-3">
        <div className="relative mx-auto w-fit max-w-full">
          {failed ? (
            <div className="px-6 py-10 text-center text-[13px] text-muted">This screenshot could not be loaded.</div>
          ) : (
            <img src={here.url} alt={`Screenshot: ${here.title}`} onError={() => setFailed(true)} className="block h-auto max-h-[75vh] max-w-full rounded-md border border-border" />
          )}
          {!failed &&
            pins.map((f) => (
              <Pin
                key={f.id}
                n={f.n}
                big
                severity={f.severity}
                active={active === f.id}
                label={`Finding ${f.n}: ${f.title}`}
                onClick={() => onPin(f.id)}
                style={{ position: 'absolute', left: `${f.location.x * 100}%`, top: `${f.location.y * 100}%`, transform: 'translate(-50%, -50%)' }}
              />
            ))}
        </div>
      </div>
    </section>
  );
}
