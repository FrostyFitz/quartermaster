import { createContext, useContext, type ReactNode } from 'react';
import { useResource, type Resource } from './api';
import type { Fleet, Inbox, ReviewList, SpecList } from './types';

interface Deck {
  fleet: Resource<Fleet>;
  inbox: Resource<Inbox>;
  reviews: Resource<ReviewList>;
  specs: Resource<SpecList>;
}
const Ctx = createContext<Deck | null>(null);

/** One poller per resource for the whole app; pages and the nav badges share it. */
export function DeckProvider({ children }: { children: ReactNode }) {
  const fleet = useResource<Fleet>('/api/fleet', 15_000);
  const inbox = useResource<Inbox>('/api/inbox', 5_000);
  const reviews = useResource<ReviewList>('/api/reviews', 10_000);
  const specs = useResource<SpecList>('/api/specs', 5_000);
  return <Ctx.Provider value={{ fleet, inbox, reviews, specs }}>{children}</Ctx.Provider>;
}

export function useDeck(): Deck {
  const d = useContext(Ctx);
  if (!d) throw new Error('useDeck outside DeckProvider');
  return d;
}

export const waitingCount = (f: Fleet | null) => (f ? f.waiting.decisions.length + f.waiting.questions.length + f.waiting.prs.length : 0);

/** Notes the deck files on its own behalf (Radar summary requests) are not the user's messages. */
export const isDeckRequest = (n: { request_id?: string | null }) => !!n.request_id?.startsWith('radar-sum-');
