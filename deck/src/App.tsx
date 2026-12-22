import { scrollDeckToTop } from './lib/scroll';
import { AppShell } from './components/AppShell';
import { DeckProvider } from './lib/deck';
import { deckPaths } from './lib/paths';
import { usePath } from './lib/router';
import { DeliverablesView } from './views/DeliverablesView';
import { BuildsView } from './views/BuildsView';
import { NotificationsView } from './views/NotificationsView';
import { MessagesView } from './views/MessagesView';
import { RadarView } from './views/RadarView';
import { QueueView } from './views/QueueView';
import { ReviewListView } from './views/ReviewListView';
import { ReviewView } from './views/ReviewView';
import { SpecListView } from './views/SpecListView';
import { SpecNewView } from './views/SpecNewView';
import { SpecView } from './views/SpecView';
import { TeamListView, TeamReviewView } from './views/TeamView';
import { WaitingView } from './views/WaitingView';
import { WorkersView } from './views/WorkersView';
import { useEffect } from 'react';
import extensions from 'virtual:deck-extensions';

function Routes({ path }: { path: string }) {
  switch (path) {
    case deckPaths.workers: return <WorkersView />;
    case deckPaths.queue: return <QueueView />;
    case deckPaths.messages: return <MessagesView />;
    case deckPaths.radar: return <RadarView />;
    case deckPaths.deliverables: return <DeliverablesView />;
    case deckPaths.builds: return <BuildsView />;
    case deckPaths.notifications: return <NotificationsView />;
    case deckPaths.review: return <ReviewListView />;
    case deckPaths.spec: return <SpecListView />;
    case deckPaths.specNew: return <SpecNewView />;
    case deckPaths.team: return <TeamListView />;
    default: {
      const ext = extensions.find((e) => e.path === path);
      if (ext) return <ext.Component />;
      const id = path.startsWith(deckPaths.review + '/') ? decodeURIComponent(path.slice(deckPaths.review.length + 1)) : null;
      const specId = path.startsWith(deckPaths.spec + '/') ? decodeURIComponent(path.slice(deckPaths.spec.length + 1)) : null;
      const team = /^\/team\/([^/]+)\/([^/]+)\/(\d+)$/.exec(path);
      if (team) return <TeamReviewView key={path} repo={`${team[1]}/${team[2]}`} number={Number(team[3])} />;
      if (specId) return <SpecView key={specId} id={specId} />;
      return id ? <ReviewView key={id} id={id} /> : <WaitingView />;
    }
  }
}

export default function App() {
  const path = usePath();
  useEffect(() => {
    if (path === '/') history.replaceState(null, '', deckPaths.waiting);
  }, [path]);
  // A new section starts at the top of the page.
  useEffect(() => {
    scrollDeckToTop();
  }, [path]);
  return (
    <DeckProvider>
      <AppShell path={path}>
        <Routes path={path} />
      </AppShell>
    </DeckProvider>
  );
}
