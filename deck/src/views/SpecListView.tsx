import { PenLine, Plus, Users } from 'lucide-react';
import { Page } from '../components/Page';
import { Badge, Button, Card, EmptyState, ErrorNotice, ListSkeleton, Meta } from '../components/ui';
import { useResource } from '../lib/api';
import { useDeck } from '../lib/deck';
import { deckPaths } from '../lib/paths';
import { Link, navigate, useSearch } from '../lib/router';
import { ago } from '../lib/time';
import type { SpecState, TeamSpecSummary, TeamStatus, TestsState } from '../lib/types';

export const SPEC_STATE: Record<SpecState, ['accent' | 'ok' | 'neutral', string]> = {
  awaiting: ['accent', 'Waiting for your approval'],
  approved: ['ok', 'Approved'],
  draft: ['neutral', 'Draft'],
};

export const TESTS_STATE: Record<TestsState, ['accent' | 'ok' | 'neutral', string] | null> = {
  awaiting: ['accent', 'Tests waiting for your approval'],
  approved: ['ok', 'Tests approved'],
  draft: ['neutral', 'Tests being written'],
  none: null,
  na: null,
};

// What teammates have shared with you, from the team server; only shown when this deck is connected to one.
function TeamList() {
  const res = useResource<{ items: TeamSpecSummary[]; me: string }>('/api/team/specs', 10_000);
  const items = res.data?.items.filter((i) => i.owner !== res.data?.me);
  return (
    <>
      {res.error && !items && <ErrorNotice message={res.error} />}
      {!items && !res.error && <ListSkeleton count={3} />}
      {items && items.length === 0 && (
        <Card>
          <EmptyState icon={Users} title="Nothing shared with you yet" hint="When a teammate shares a spec it appears here, read-only, with a place to comment." />
        </Card>
      )}
      {items && items.length > 0 && (
        <ul className="space-y-2.5">
          {items.map((s) => {
            const [tone, label] = SPEC_STATE[s.states.spec];
            return (
              <li key={`${s.owner}/${s.task}`}>
                <Link to={`${deckPaths.spec}/team/${encodeURIComponent(s.owner)}/${encodeURIComponent(s.task)}`} className="group/card block rounded-xl focus-visible:outline-offset-0">
                  <Card className="transition-colors group-hover/card:border-border-strong group-hover/card:bg-bg-hover/30">
                    <div className="flex items-start gap-3">
                      <Users size={18} aria-hidden className="mt-0.5 shrink-0 text-accent" />
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="font-medium text-text-strong">{s.title}</div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={tone}>{label.replace('your', `${s.owner}'s`)}</Badge>
                          {s.commentCount > 0 && <Badge tone="info">{s.commentCount} {s.commentCount === 1 ? 'comment' : 'comments'}</Badge>}
                        </div>
                        <Meta>{[`shared by ${s.owner}`, s.project, `edited ${ago(s.updatedAt)}`].filter(Boolean).join(' · ')}</Meta>
                      </div>
                    </div>
                  </Card>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

export function SpecListView() {
  const { specs } = useDeck();
  const team = useResource<TeamStatus>('/api/team', 30_000);
  const tab = useSearch().get('tab') === 'team' && team.data?.configured ? 'team' : 'mine';
  const items = specs.data?.items;
  const tabLink = (on: boolean) => `inline-flex min-h-9 items-center rounded-md px-3 text-[13px] font-medium ${on ? 'bg-bg-hover text-text-strong' : 'text-muted hover:bg-bg-hover hover:text-text'}`;
  return (
    <Page title="Spec" subtitle="The spec and design for each task, written before any code. Edit it here or let the worker edit it; approve it when you are happy." actions={<Button onClick={() => navigate(deckPaths.specNew)}><Plus size={16} aria-hidden />New spec</Button>}>
      {team.data?.configured && (
        <nav aria-label="Specs" className="mb-3 flex gap-1.5">
          <Link to={deckPaths.spec} className={tabLink(tab === 'mine')}>Your specs</Link>
          <Link to={`${deckPaths.spec}?tab=team`} className={tabLink(tab === 'team')}>Team</Link>
        </nav>
      )}
      {tab === 'team' && <TeamList />}
      {tab === 'mine' && specs.error && !items && <ErrorNotice message={specs.error} />}
      {tab === 'mine' && !items && !specs.error && <ListSkeleton count={3} />}
      {tab === 'mine' && items && items.length === 0 && (
        <Card>
          <EmptyState icon={PenLine} title="No specs yet" hint="A worker writes one before it starts building, or start one yourself with New spec." />
        </Card>
      )}
      {tab === 'mine' && items && items.length > 0 && (
        <ul className="space-y-2.5">
          {items.map((s) => {
            const [tone, label] = SPEC_STATE[s.state];
            return (
              <li key={s.id}>
                <Link to={`${deckPaths.spec}/${encodeURIComponent(s.id)}`} className="group/card block rounded-xl focus-visible:outline-offset-0">
                  <Card className="transition-colors group-hover/card:border-border-strong group-hover/card:bg-bg-hover/30">
                    <div className="flex items-start gap-3">
                      <PenLine size={18} aria-hidden className="mt-0.5 shrink-0 text-accent" />
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="font-medium text-text-strong">{s.title}</div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={tone}>{s.state === 'draft' && s.queued ? 'Draft - waiting for a worker' : label}</Badge>
                          {s.state === 'approved' && TESTS_STATE[s.tests.state] && <Badge tone={TESTS_STATE[s.tests.state]![0]}>{TESTS_STATE[s.tests.state]![1]}</Badge>}
                        </div>
                        <Meta>{[s.project, s.updated ? `edited ${ago(s.updated)}` : null].filter(Boolean).join(' · ')}</Meta>
                      </div>
                    </div>
                  </Card>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Page>
  );
}
