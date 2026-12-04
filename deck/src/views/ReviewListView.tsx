import { ClipboardCheck, FileText, GitPullRequest, Image, Mail, MessageSquare, Scale, type LucideIcon } from 'lucide-react';
import { Page } from '../components/Page';
import { Badge, Card, EmptyState, ErrorNotice, ListSkeleton, Meta } from '../components/ui';
import { useDeck } from '../lib/deck';
import { deckPaths } from '../lib/paths';
import { Link } from '../lib/router';
import { ago } from '../lib/time';
import type { ReviewSummary } from '../lib/types';

const KINDS: Record<string, [string, LucideIcon]> = {
  report: ['Report', FileText],
  plan: ['Plan', ClipboardCheck],
  pr: ['Pull request', GitPullRequest],
  email: ['Email', Mail],
  screens: ['Screens', Image],
  other: ['Write-up', Scale],
};

function Item({ r }: { r: ReviewSummary }) {
  const [label, Icon] = KINDS[r.kind] ?? KINDS.other;
  const f = r.findings;
  return (
    <li>
      <Link to={`${deckPaths.review}/${encodeURIComponent(r.id)}`} className="group/card block rounded-xl focus-visible:outline-offset-0">
        <Card className="transition-colors group-hover/card:border-border-strong group-hover/card:bg-bg-hover/30">
          <div className="flex items-start gap-3">
            <Icon size={18} aria-hidden className="mt-0.5 shrink-0 text-accent" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="font-medium text-text-strong">{r.title}</div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge>{label}</Badge>
                {f.high > 0 && <Badge tone="danger">{f.high} high</Badge>}
                {f.medium > 0 && <Badge tone="warn">{f.medium} medium</Badge>}
                {f.low > 0 && <Badge tone="info">{f.low} low</Badge>}
                {r.decisionsOpen > 0 && <Badge tone="accent">{r.decisionsOpen === 1 ? 'A decision is waiting' : `${r.decisionsOpen} decisions waiting`}</Badge>}
                {r.questions > 0 && (
                  <Badge>
                    <MessageSquare size={12} aria-hidden />
                    {r.questions}
                    <span className="sr-only">{r.questions === 1 ? 'question' : 'questions'}</span>
                  </Badge>
                )}
              </div>
              <Meta>
                {r.project ? `${r.project} · ` : ''}
                published {ago(r.published)}
              </Meta>
            </div>
          </div>
        </Card>
      </Link>
    </li>
  );
}

export function ReviewListView() {
  const { reviews } = useDeck();
  const items = reviews.data?.items;
  return (
    <Page title="Review" subtitle="Reports, plans and write-ups Quartermaster hands you to read, question and decide on.">
      {reviews.error && !items && <ErrorNotice message={reviews.error} />}
      {!items && !reviews.error && <ListSkeleton count={3} />}
      {items && items.length === 0 && (
        <Card>
          <EmptyState icon={ClipboardCheck} title="Nothing to review yet" hint="When Quartermaster has a report, plan or draft for you to judge, it appears here with its findings pinned to the text." />
        </Card>
      )}
      {items && items.length > 0 && <ul className="space-y-2.5">{items.map((r) => <Item key={r.id} r={r} />)}</ul>}
    </Page>
  );
}
