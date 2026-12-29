const CACHE_NAME = 'veso-integral-v4';
const CORE_ASSETS = [
  '/',
  '/manifest.webmanifest',
  '/scanner-manifest.webmanifest',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/apple-touch-icon.png',
  '/splash-veso.jpg',
];

function shouldBypassCache(url) {
  const path = url.pathname;
  if (path.startsWith('/api/')) return true;
  if (path.startsWith('/.netlify/')) return true;
  if (path.startsWith('/src/')) return true;
  if (path.startsWith('/node_modules/')) return true;
  if (path.startsWith('/@vite/')) return true;
  if (path.startsWith('/@fs/')) return true;
  if (path.startsWith('/@id/')) return true;
  if (path.startsWith('/@react-refresh')) return true;
  if (url.search.includes('v=') || url.search.includes('t=') || url.search.includes('import')) return true;
  return false;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(CORE_ASSETS).catch(() => undefined);
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (shouldBypassCache(url)) return;

  if (request.mode === 'navigate') {
    const isScannerNav = url.pathname === '/escaner' || url.pathname.startsWith('/escaner/');
    event.respondWith(
      fetch(request).catch(() => caches.match(isScannerNav ? '/escaner' : '/').then((m) => m || caches.match('/')))
    );
    return;
  }

  // Solo cachear estáticos seguros (imágenes, manifiestos y bundles de producción /assets/)
  const isStaticAsset =
    url.pathname.startsWith('/assets/') ||
    /\.(png|jpg|jpeg|webp|svg|ico|webmanifest|woff2?)$/i.test(url.pathname);

  if (!isStaticAsset) {
    event.respondWith(
      fetch(request).catch(() => caches.match(request))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'VESO Integral',
    body: 'Tienes una nueva notificación.',
    url: '/?tab=notificaciones',
    tag: 'veso-notif',
  };
  try {
    if (event.data) {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    }
  } catch {
    if (event.data) {
      try {
        payload.body = event.data.text();
      } catch {
        // Mantener mensaje por defecto
      }
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title || 'VESO Integral', {
      body: payload.body || 'Tienes una nueva notificación.',
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      vibrate: [260, 100, 260, 100, 180],
      tag: payload.tag || 'veso-notif',
      renotify: true,
      data: { url: payload.url || '/?tab=notificaciones' },
    })
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SHOW_VESO_NOTIFICATION') {
    const { title, body, url, tag } = event.data;
    event.waitUntil(
      self.registration.showNotification(title || 'VESO Integral', {
        body: body || 'Nueva notificación disponible.',
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        vibrate: [260, 100, 260, 100, 180],
        tag: tag || 'veso-live',
        renotify: true,
        data: { url: url || '/?tab=notificaciones' },
      })
    );
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/?tab=notificaciones';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsArr) => {
      for (const client of clientsArr) {
        if ('focus' in client) {
          client.focus();
          client.postMessage({ type: 'OPEN_TAB', tab: 'notificaciones', url: targetUrl });
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
