// Shows the deck's push notifications and opens the right page when one is tapped.
// It caches nothing: the deck is a live view, so offline use is out of scope.
self.addEventListener('push', (event) => {
  let m = {};
  try { m = event.data.json(); } catch (e) {}
  event.waitUntil(self.registration.showNotification(m.title || 'Quartermaster', {
    body: m.body || '',
    tag: m.tag,
    icon: '/icon-192.png',
    badge: '/favicon.svg',
    data: { path: typeof m.path === 'string' && m.path[0] === '/' ? m.path : '/waiting' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data.path, self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const open = list.find((c) => new URL(c.url).origin === self.location.origin);
    return open ? open.navigate(url).then((c) => (c || open).focus()) : self.clients.openWindow(url);
  }));
});
