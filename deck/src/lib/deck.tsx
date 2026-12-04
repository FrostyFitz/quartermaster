import { createContext, useContext, type ReactNode } from 'react';
import { useResource, type Resource } from './api';
import type { Fleet, Inbox } from './types';

interface Deck {
  fleet: Resource<Fleet>;
  inbox: Resource<Inbox>;
}
const Ctx = createContext<Deck | null>(null);

/** One poller per resource for the whole app; pages and the nav badges share it. */
export function DeckProvider({ children }: { children: ReactNode }) {
  const fleet = useResource<Fleet>('/api/fleet', 15_000);
  const inbox = useResource<Inbox>('/api/inbox', 5_000);
  return <Ctx.Provider value={{ fleet, inbox }}>{children}</Ctx.Provider>;
}

export function useDeck(): Deck {
  const d = useContext(Ctx);
  if (!d) throw new Error('useDeck outside DeckProvider');
  return d;
}

export const waitingCount = (f: Fleet | null) => (f ? f.waiting.decisions.length + f.waiting.questions.length + f.waiting.prs.length : 0);
