import { ClipboardCheck, Radar, type LucideIcon } from 'lucide-react';
import { Page } from '../components/Page';
import { Card, EmptyState } from '../components/ui';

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
      <Card>
        <EmptyState icon={s.icon} title={s.headline} hint={s.hint} />
      </Card>
    </Page>
  );
}
