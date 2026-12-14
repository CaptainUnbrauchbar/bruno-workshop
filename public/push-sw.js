// Web push in the service worker (loaded into the generated service worker through workbox.importScripts, see
// vite.config.ts). Messages: { title, body, url, tag, lang } from the Worker (src/worker/services/push.ts), in the
// language of the recipient. The fallback to the host name only applies to broken messages.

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
      // The same tag replaces the old notification; vibrate/ring again all the same.
      renotify: Boolean(data.tag),
      // File names with the icon revision of scripts/icon-files.ts (the build checks that they exist).
      icon: '/pwa-192x192-v2.png',
      badge: '/pwa-64x64-v2.png',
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
      // Prefer an open window of the app and navigate there.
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

// The browser renewed the subscription (rare): register it with the server again while the session is valid.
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
