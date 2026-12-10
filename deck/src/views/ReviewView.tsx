import { ArrowLeft, MessageSquarePlus } from 'lucide-react';
import { useState } from 'react';
import { Page } from '../components/Page';
import { Button, ErrorNotice, ListSkeleton, Meta } from '../components/ui';
import { useResource } from '../lib/api';
import { useDeck } from '../lib/deck';
import { deckPaths } from '../lib/paths';
import { Link } from '../lib/router';
import { ago } from '../lib/time';
import type { Finding, ReviewItem } from '../lib/types';
import { AskContext, AskDialog, SelectionAsk, type AskTarget } from '../review/ask';
import { DocumentPane, type DocumentView } from '../review/DocumentPane';
import { scrollToId } from '../review/parts';
import { ReportPanel } from '../review/ReportPanel';
import { ScreenPane } from '../review/ScreenPane';

export function ReviewView({ id }: { id: string }) {
  const { reviews } = useDeck();
  const res = useResource<ReviewItem>(`/api/reviews/${encodeURIComponent(id)}`, 8_000);
  const [active, setActive] = useState<string | null>(null);
  const [screen, setScreen] = useState(0);
  const [view, setView] = useState<DocumentView>('lines');
  const [target, setTarget] = useState<AskTarget | null>(null);
  const item = res.data;

  const refresh = () => {
    res.refresh();
    reviews.refresh();
  };
  // Choosing a finding highlights it everywhere: its pin, its lines and its card.
  const choose = (f: Finding, where: 'card' | 'source') => {
    setActive((a) => (a === f.id && where === 'card' ? null : f.id));
    if (f.location?.kind === 'spot') setScreen(f.location.screen);
    if (where === 'card') scrollToId(`finding-${f.id}`);
    else if (f.location?.kind === 'lines') {
      // The numbered lines only exist in the Lines view; jump there first, then scroll once they are drawn.
      const line = f.location.start;
      setView('lines');
      setTimeout(() => scrollToId(`line-${line}`), 0);
    }
  };

  const back = (
    <Link to={deckPaths.review} className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium text-muted hover:bg-bg-hover hover:text-text">
      <ArrowLeft size={15} aria-hidden />
      All reviews
    </Link>
  );

  if (!item) {
    return (
      <Page title="Review" actions={back} wide>
        {res.error ? <ErrorNotice message={res.error} /> : <ListSkeleton count={3} />}
      </Page>
    );
  }
  const byId = (fid: string) => item.findings.find((f) => f.id === fid)!;
  return (
    <AskContext.Provider value={setTarget}>
      <Page
        wide
        title={item.title}
        subtitle={[item.project, `published ${ago(item.published)}`].filter(Boolean).join(' · ')}
        actions={
          <div className="flex items-center gap-1">
            {back}
            <Button variant="ghost" className="border border-border-strong" onClick={() => setTarget({ quote: '', anchor: { kind: 'general' } })}>
              <MessageSquarePlus size={15} aria-hidden />
              Ask a question
            </Button>
          </div>
        }
      >
        {res.error && <ErrorNotice message={res.error} />}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-start">
          <div className="min-w-0 lg:order-2">
            <ReportPanel
              item={item}
              active={active}
              screens={item.screens}
              onPick={(fid) => choose(byId(fid), 'card')}
              onShow={(f) => choose(f, 'source')}
              onChanged={refresh}
            />
          </div>
          <div className="min-w-0 space-y-4 lg:order-1 lg:sticky lg:top-2">
            {item.document !== null && <DocumentPane text={item.document} findings={item.findings} threads={item.threads} active={active} onPin={(fid) => choose(byId(fid), 'card')} view={view} onView={setView} />}
            {item.screens.length > 0 && <ScreenPane screens={item.screens} findings={item.findings} active={active} screen={Math.min(screen, item.screens.length - 1)} onScreen={setScreen} onPin={(fid) => choose(byId(fid), 'card')} />}
            {item.document === null && item.screens.length === 0 && <Meta>This item has no document or screens.</Meta>}
          </div>
        </div>
        <SelectionAsk />
        <AskDialog reviewId={item.id} target={target} onClose={() => setTarget(null)} onSent={refresh} />
      </Page>
    </AskContext.Provider>
  );
}
