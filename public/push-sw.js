// Web Push im Service Worker (per workbox.importScripts in den generierten Service Worker geladen, siehe
// vite.config.ts). Nachrichten: { title, body, url, tag, lang } vom Worker (src/worker/services/push.ts), in der
// Sprache des Empfängers. Der Rückfall auf den Hostnamen greift nur bei kaputten Nachrichten.

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = data.title || self.location.hostname;
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      tag: data.tag || undefined,
      // Gleicher Tag ersetzt die alte Benachrichtigung; trotzdem erneut vibrieren/klingeln.
      renotify: Boolean(data.tag),
      icon: '/pwa-192x192.png',
      badge: '/pwa-64x64.png',
      lang: data.lang || undefined,
      data: { url: data.url || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = (event.notification.data && event.notification.data.url) || '/';
  const target = new URL(path, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // Offenes Fenster der App bevorzugen und dorthin navigieren.
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin && 'focus' in client) {
          await client.focus();
          if ('navigate' in client) await client.navigate(target).catch(() => undefined);
          return;
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});

// Der Browser hat das Abo erneuert (selten): neu beim Server anmelden, solange die Session gilt.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      const keyRes = await fetch('/api/push/key', { credentials: 'same-origin' });
      if (!keyRes.ok) return;
      const { public_key: key } = await keyRes.json();
      const padding = '='.repeat((4 - (key.length % 4)) % 4);
      const raw = atob((key + padding).replace(/-/g, '+').replace(/_/g, '/'));
      const applicationServerKey = Uint8Array.from(raw, (c) => c.charCodeAt(0));
      const subscription = await self.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      });
      await fetch('/api/push/subscriptions', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(subscription.toJSON()),
      });
    })(),
  );
});
