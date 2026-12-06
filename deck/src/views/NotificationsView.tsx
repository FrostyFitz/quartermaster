import { Bell, BellOff, Smartphone } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Page } from '../components/Page';
import { Button, Card, ErrorNotice, Meta } from '../components/ui';
import { postJson, useResource } from '../lib/api';

interface PushStatus {
  publicKey: string;
  subscriptions: number;
}

const keyBytes = (b64u: string) => Uint8Array.from(atob(b64u.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

/** Why this browser cannot take push, or null when it can. */
function unsupportedReason(): string | null {
  if (!window.isSecureContext) return 'Push needs HTTPS. Open the deck through its tailscale serve address (see the deck README), not plain http.';
  if (isIos && !standalone) return 'On iPhone, first tap Share, then Add to Home Screen, and open the deck from that icon.';
  if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) return 'This browser cannot receive push notifications.';
  return null;
}

export function NotificationsView() {
  const status = useResource<PushStatus>('/api/push', 30_000);
  const [here, setHere] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const blocked = unsupportedReason();

  const check = useCallback(async () => {
    if (blocked) return setHere(false);
    const reg = await navigator.serviceWorker.getRegistration('/');
    setHere(!!(await reg?.pushManager.getSubscription()));
  }, [blocked]);
  useEffect(() => { void check(); }, [check]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await fn();
      await check();
      status.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const turnOn = () => run(async () => {
    if (!status.data) throw new Error('The deck has not answered yet; try again in a moment.');
    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked for this site. Allow them in the browser or phone settings, then try again.');
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(status.data.publicKey) }));
    await postJson('/api/push/subscribe', sub.toJSON());
    setMessage('Notifications are on for this device.');
  });

  const turnOff = () => run(async () => {
    const sub = await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription();
    if (sub) {
      await postJson('/api/push/unsubscribe', { endpoint: sub.endpoint });
      await sub.unsubscribe();
    }
    setMessage('Notifications are off for this device.');
  });

  const test = () => run(async () => {
    const out = await postJson<{ sent: number }>('/api/push/test', {});
    setMessage(out.sent ? 'Test sent. It should arrive in a moment.' : 'The push service did not accept the test; turn notifications off and on again.');
  });

  return (
    <Page title="Notifications" subtitle="A push to your phone when something needs you, even with the deck closed.">
      {status.error && !status.data && <ErrorNotice message={status.error} />}
      <Card className="space-y-4">
        <div className="flex items-start gap-3">
          <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-subtle text-accent">{here ? <Bell size={18} /> : <BellOff size={18} />}</span>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="font-medium text-text-strong">{here ? 'On for this device' : 'Off for this device'}</div>
            <p className="text-[13px] text-muted">You get one short notification for each of these, and tapping it opens the right page:</p>
            <ul className="list-disc pl-5 text-[13px] text-muted">
              <li>a decision or worker question is waiting for you</li>
              <li>a pull request is ready for review</li>
              <li>a worker failed or is blocked</li>
              <li>a social post failed to publish</li>
            </ul>
          </div>
        </div>
        {blocked && (
          <p className="flex items-start gap-2 rounded-md border border-border bg-bg-hover/40 p-3 text-[13px] text-text">
            <Smartphone size={16} aria-hidden className="mt-0.5 shrink-0" />
            {blocked}
          </p>
        )}
        {error && <ErrorNotice message={error} />}
        {message && <p role="status" className="text-[13px] text-accent">{message}</p>}
        <div className="flex flex-wrap items-center gap-2">
          {here ? (
            <>
              <Button disabled={busy} onClick={test}>Send a test</Button>
              <Button variant="ghost" disabled={busy} onClick={turnOff}>Turn off</Button>
            </>
          ) : (
            <Button disabled={busy || !!blocked || !status.data} onClick={turnOn}>Turn on notifications</Button>
          )}
          {status.data && <Meta>{status.data.subscriptions} {status.data.subscriptions === 1 ? 'device' : 'devices'} subscribed</Meta>}
        </div>
      </Card>
    </Page>
  );
}
