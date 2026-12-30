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
    const [open] = await self.clients.matchAll({ type: 'window' });
    if (!open) return self.clients.openWindow(url);
    await open.focus();
    return open.navigate(url);
  })());
});
