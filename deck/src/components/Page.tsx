import type { ReactNode } from 'react';
import { cn } from '../lib/cn';

export function Page({ title, subtitle, actions, wide, children }: { title: string; subtitle?: string; actions?: ReactNode; wide?: boolean; children: ReactNode }) {
  return (
    <div className={cn('mx-auto w-full px-4 pb-12 pt-4 md:px-8 md:pt-5', wide ? 'max-w-7xl' : 'max-w-5xl')}>
      <header className="mb-5 flex flex-wrap items-end gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 max-md:basis-full">
          <h1 className="text-2xl font-bold tracking-tight text-text-strong md:text-[28px] md:leading-9">{title}</h1>
          {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
        </div>
        {actions}
      </header>
      <div className="animate-rise space-y-6">{children}</div>
    </div>
  );
}
