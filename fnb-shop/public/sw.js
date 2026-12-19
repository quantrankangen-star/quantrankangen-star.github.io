/* Service worker cho app quản trị: nhận thông báo đẩy "Tiểu nhị..." kể cả khi đã đóng app */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let d = {};
  try {
    d = event.data ? event.data.json() : {};
  } catch {
    d = { title: 'Tiểu nhị ơi! Có đơn mới', body: event.data && event.data.text() };
  }
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      clients.forEach((c) => c.postMessage({ type: 'push-order', data: d }));
      await self.registration.showNotification(d.title || 'Tiểu nhị... tiểu nhị... tiểu nhị!', {
        body: d.body || 'Có đơn hàng mới',
        tag: d.tag || 'order',
        renotify: true,
        requireInteraction: true,
        vibrate: [400, 150, 400, 150, 400, 150, 800],
        icon: '/icons/icon-192.png',
        badge: '/icons/badge-96.png',
        data: { url: d.url || '/admin#/orders' },
      });
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/admin#/orders', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const c = clients.find((x) => x.url.includes('/admin'));
      if (c) {
        await c.focus();
        c.postMessage({ type: 'open-orders' });
        return;
      }
      await self.clients.openWindow(url);
    })()
  );
});
