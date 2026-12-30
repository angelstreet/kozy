// Loaded by the service worker (vite.config.ts): shows Kozy's notifications, also when the app is closed.
self.addEventListener('push', (event) => {
  let note = {};
  try { note = event.data.json(); } catch { /* shown with the defaults */ }
  event.waitUntil(self.registration.showNotification(note.title || 'Kozy', {
    body: note.body || '', icon: 'pwa-icon-192.png', tag: 'kozy-whatsapp', renotify: true, data: { page: note.page || '' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data.page, self.registration.scope).href;
  event.waitUntil((async () => {
    // Another open page is left alone: it may hold a half-filled form.
    const open = (await self.clients.matchAll({ type: 'window' })).find((w) => w.url === url);
    return open ? open.focus() : self.clients.openWindow(url);
  })());
});
