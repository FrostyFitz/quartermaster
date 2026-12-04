import { BellRing, GitPullRequest, HelpCircle, MessageCircleQuestion } from 'lucide-react';
import { Page } from '../components/Page';
import { Badge, Card, EmptyState, ErrorNotice, ListSkeleton, Meta, SectionTitle, StatRow, UrlLink } from '../components/ui';
import { useResource } from '../lib/api';
import { useDeck, waitingCount } from '../lib/deck';
import { radarHref } from '../lib/radarLink';
import { Link } from '../lib/router';
import type { Radar } from '../lib/types';

export function WaitingView() {
  const { fleet } = useDeck();
  const f = fleet.data;
  const radar = useResource<Radar>('/api/radar', 60_000);
  const repos = radar.data?.repos.map((r) => r.repo) ?? [];
  const total = waitingCount(f);
  return (
    <Page title="Waiting on you" subtitle="Pull requests ready for review and decisions that only you can make.">
      {fleet.error && !f && <ErrorNotice message={fleet.error} />}
      {!f && !fleet.error && <ListSkeleton />}
      {f && (
        <StatRow
          stats={[
            { label: 'Ready for review', value: f.waiting.prs.length, accent: true },
            { label: 'Decisions', value: f.waiting.decisions.length, accent: true },
            { label: 'Worker questions', value: f.waiting.questions.length, accent: true },
            { label: 'Set aside', value: f.waiting.deferred },
          ]}
        />
      )}
      {f && total === 0 && (
        <Card>
          <EmptyState icon={BellRing} title="Nothing is waiting on you" hint="New pull requests and decisions show up here as soon as a worker reports them." />
        </Card>
      )}
      {f && f.waiting.prs.length > 0 && (
        <section aria-labelledby="sec-prs">
          <SectionTitle title="Ready for review" count={f.waiting.prs.length} hint="Merging stays with you" />
          <ul id="sec-prs" className="space-y-2.5">
            {f.waiting.prs.map((pr) => (
              <li key={pr.id}>
                <Card>
                  <div className="flex items-start gap-3">
                    <GitPullRequest size={18} aria-hidden className="mt-0.5 shrink-0 text-ok-text" />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="font-medium text-text-strong">{pr.title}</div>
                      {(() => {
                        const to = radarHref(pr.url, repos);
                        return to ? <Link to={to} className="block w-fit max-w-full break-all font-mono text-[12.5px] text-accent underline-offset-2 hover:underline">{pr.url}</Link> : <UrlLink url={pr.url} />;
                      })()}
                      {pr.repo && <Meta>{pr.repo}</Meta>}
                    </div>
                    <Badge tone="ok">Checks green</Badge>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      )}
      {f && f.waiting.decisions.length > 0 && (
        <section aria-labelledby="sec-decisions">
          <SectionTitle title="Decisions" count={f.waiting.decisions.length} />
          <ul id="sec-decisions" className="space-y-2.5">
            {f.waiting.decisions.map((d) => (
              <li key={d.id}>
                <Card>
                  <div className="flex items-start gap-3">
                    <HelpCircle size={18} aria-hidden className="mt-0.5 shrink-0 text-warn-text" />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="font-medium text-text-strong">{d.title}</div>
                      {d.holdReason && <p className="text-[13px] text-text">{d.holdReason}</p>}
                      <Meta>
                        {d.repo ? `${d.repo} · ` : ''}
                        {d.holdAgeDays === null ? 'waiting' : d.holdAgeDays === 0 ? 'raised today' : `waiting ${d.holdAgeDays} day${d.holdAgeDays === 1 ? '' : 's'}`}
                      </Meta>
                    </div>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
          {f.waiting.deferred > 0 && <p className="mt-2 text-[12px] text-muted">{f.waiting.deferred} more {f.waiting.deferred === 1 ? 'decision is' : 'decisions are'} set aside for later.</p>}
        </section>
      )}
      {f && f.waiting.questions.length > 0 && (
        <section aria-labelledby="sec-questions">
          <SectionTitle title="Questions from workers" count={f.waiting.questions.length} />
          <ul id="sec-questions" className="space-y-2.5">
            {f.waiting.questions.map((q) => (
              <li key={`${q.workerId}-${q.key ?? ''}`}>
                <Card>
                  <div className="flex items-start gap-3">
                    <MessageCircleQuestion size={18} aria-hidden className="mt-0.5 shrink-0 text-info-text" />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="font-medium text-text-strong">{q.summary}</div>
                      <Meta>From the worker on “{q.workerTitle}”. Answer it from your Quartermaster session.</Meta>
                    </div>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Page>
  );
}
