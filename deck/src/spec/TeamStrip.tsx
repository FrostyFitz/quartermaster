// The Team strip on a spec page: share this spec with the team, stop sharing, resolve a "changed elsewhere", and read the comments
// teammates left. Renders nothing at all when this deck is not connected to a team.
import { Trash2, Users } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Card, Meta } from '../components/ui';
import { postJson, useResource } from '../lib/api';
import type { TeamSpecDetail, TeamSpecSummary, TeamStatus } from '../lib/types';
import { TeamComments } from './TeamComments';

export function TeamStrip({ id }: { id: string }) {
  const status = useResource<TeamStatus>('/api/team', 5_000);
  const ready = !!status.data?.configured && !!status.data.ready;
  const list = useResource<{ items: TeamSpecSummary[]; me: string }>(ready ? '/api/team/specs' : null, 5_000);
  const mine = list.data?.items.find((i) => i.owner === list.data?.me && i.task === id);
  const detail = useResource<TeamSpecDetail>(mine && list.data ? `/api/team/specs/${encodeURIComponent(list.data.me)}/${encodeURIComponent(id)}` : null, 5_000);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  if (!status.data?.configured) return null;
  const sync = status.data.sync?.[id];
  const shared = mine?.status === 'shared';
  const act = async (path: string) => {
    setBusy(true);
    setError(null);
    try {
      await postJson(path, {});
      setConfirming(false);
      status.refresh();
      list.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Card className="space-y-2.5" id="team-strip">
        <div className="flex flex-wrap items-center gap-2">
          <Users size={16} aria-hidden className="text-accent" />
          <h2 className="text-[15px] font-semibold text-text-strong">Team</h2>
          {shared && !sync && <Badge tone="ok">Shared</Badge>}
          {shared && sync?.state === 'synced' && <Badge tone="ok">Shared and up to date</Badge>}
          {sync?.state === 'conflict' && <Badge tone="warn">Changed elsewhere</Badge>}
          {sync?.state === 'error' && <Badge tone="danger">The server refused it</Badge>}
          {mine && !shared && <Badge tone="neutral">Not shared (the server keeps your copy and its comments)</Badge>}
        </div>
        {!status.data.ready && <Meta>{status.data.problem ?? 'Connecting to the team server.'}</Meta>}
        {status.data.ready && !mine && <Meta>This spec stays on this machine until you share it. Only its title, project, issue link, text, drawings and approval states leave, and only to the team server{status.data.url ? ` at ${status.data.url}` : ''}.</Meta>}
        {sync && sync.detail && <Meta>{sync.detail}</Meta>}
        <div className="flex flex-wrap items-center gap-2">
          {status.data.ready && !shared && <Button disabled={busy} onClick={() => void act(`/api/specs/${encodeURIComponent(id)}/share`)}>Share with team</Button>}
          {shared && <Button variant="ghost" className="border border-border-strong" disabled={busy} onClick={() => void act(`/api/specs/${encodeURIComponent(id)}/unshare`)}>Stop sharing</Button>}
          {sync?.state === 'conflict' && <Button disabled={busy} onClick={() => void act(`/api/team/sync/${encodeURIComponent(id)}/overwrite`)}>Overwrite the server copy</Button>}
          {mine && !confirming && <Button variant="ghost" className="border border-border-strong" disabled={busy} onClick={() => setConfirming(true)}><Trash2 size={15} aria-hidden />Delete from server</Button>}
          {mine && confirming && (
            <>
              <Meta>This erases the server copy and every comment on it. Your local files are untouched.</Meta>
              <Button disabled={busy} onClick={() => void act(`/api/team/specs/${encodeURIComponent(mine.owner)}/${encodeURIComponent(id)}/delete`)}>Yes, delete it</Button>
              <Button variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
            </>
          )}
        </div>
        {error && <p role="alert" className="text-[13px] text-danger-text">{error}</p>}
      </Card>
      {detail.data && list.data && <TeamComments owner={list.data.me} task={id} comments={detail.data.comments} onPosted={detail.refresh} />}
    </>
  );
}
