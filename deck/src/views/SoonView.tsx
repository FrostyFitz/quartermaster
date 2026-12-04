import { ClipboardCheck, Radar, type LucideIcon } from 'lucide-react';
import { Page } from '../components/Page';
import { Badge, Card } from '../components/ui';

interface Slot {
  title: string;
  subtitle: string;
  icon: LucideIcon;
  headline: string;
  hint: string;
}

const SLOTS: Record<'radar' | 'review', Slot> = {
  radar: {
    title: 'Radar',
    subtitle: 'Issues and pull requests across every project this home manages.',
    icon: Radar,
    headline: 'Radar is not built yet',
    hint: 'This slot will browse and filter issues and pull requests across all registered repositories.',
  },
  review: {
    title: 'Review',
    subtitle: 'Plans, reports and write-ups that Quartermaster hands you for a decision.',
    icon: ClipboardCheck,
    headline: 'Review is not built yet',
    hint: 'This slot will show a report with findings pinned to the lines they describe, and answer buttons for each decision.',
  },
};

export function SoonView({ slot }: { slot: keyof typeof SLOTS }) {
  const s = SLOTS[slot];
  return (
    <Page title={s.title} subtitle={s.subtitle}>
      <Card className="relative overflow-hidden">
        <div aria-hidden className="pointer-events-none absolute -bottom-24 -left-24 h-72 w-72 rounded-full border border-accent/15" />
        <div aria-hidden className="pointer-events-none absolute -bottom-12 -left-12 h-48 w-48 rounded-full border border-accent/20" />
        <div className="relative flex min-h-64 flex-col items-center justify-center gap-3 px-4 py-10 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-subtle text-accent">
            <s.icon size={28} strokeWidth={1.6} aria-hidden />
          </span>
          <Badge tone="accent">Coming next</Badge>
          <div className="text-base font-semibold text-text-strong">{s.headline}</div>
          <div className="max-w-md text-[13px] text-muted">{s.hint}</div>
        </div>
      </Card>
    </Page>
  );
}
