/// <reference lib="webworker" />
import { build, version } from '$service-worker';

const worker = self as unknown as ServiceWorkerGlobalScope;
const cacheName = `cacao-offline-${version}`;
const assets = ['/icon-192.png', ...build.filter((path) => path.endsWith('.css'))];

worker.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName);
      await cache.addAll(['/offline', ...assets]);
      await worker.skipWaiting();
    })()
  );
});

worker.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('cacao-offline-') && key !== cacheName) await caches.delete(key);
      }
      await worker.clients.claim();
    })()
  );
});

// Keep all application pages, identity flows and API responses out of Cache Storage.
worker.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== worker.location.origin) return;
  const fallback = request.mode === 'navigate' ? '/offline' : url.pathname;
  if (request.mode !== 'navigate' && !assets.includes(fallback)) return;
  event.respondWith(
    fetch(request).catch(async () => {
      const cache = await caches.open(cacheName);
      return (await cache.match(fallback)) ?? Response.error();
    })
  );
});

const notificationPaths = ['/grants', '/money?view=purchasing', '/money?view=owed'];

function notificationPath(path: unknown) {
  return notificationPaths.find((allowed) => allowed === path) ?? '/money';
}

worker.addEventListener('push', (event) => {
  if (!event.data) return;
  const { body, path } = event.data.json();
  event.waitUntil(
    worker.registration.showNotification('Cacao', {
      body,
      icon: '/icon-192.png',
      data: { path: notificationPath(path) }
    })
  );
});

worker.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const path = notificationPath(event.notification.data?.path);
      const windows = await worker.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const existing = windows.find((client) => new URL(client.url).href === new URL(path, worker.location.origin).href);
      if (existing) await existing.focus();
      else await worker.clients.openWindow(path);
    })()
  );
});
