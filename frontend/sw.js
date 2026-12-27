// ============================================================
// Monetag Ad Service Worker — 3 Zones
// (Ye lines sabse upar rehni chahiye, Monetag docs ke mutabik)
// ============================================================

// Zone 1 — 5gvci.com
self.options = {
  domain: "5gvci.com",
  zoneId: 12578514
};
self.lary = "";
importScripts('https://5gvci.com/act/files/service-worker.min.js?r=sw');

// Zone 2 — 3nbf4.com (zoneId 12578557)
self.options = {
  domain: "3nbf4.com",
  zoneId: 12578557
};
self.lary = "";
importScripts('https://3nbf4.com/act/files/service-worker.min.js?r=sw');

// Zone 3 — 3nbf4.com (zoneId 12578639)
self.options = {
  domain: "3nbf4.com",
  zoneId: 12578639
};
self.lary = "";
importScripts('https://3nbf4.com/act/files/service-worker.min.js?r=sw');

// ============================================================
// PresetHub Service Worker (original code)
// ============================================================
const STATIC_CACHE = 'presethub-static-v27';
const API_CACHE = 'presethub-api-v8';
const IMAGE_CACHE = 'presethub-images-v9';
const CORE = [
  '/', '/index.html', '/manifest.json', '/icons.css?v=3.26.2', '/style.css?v=3.26.6', '/request-utils.js?v=3.26.8', '/app.js?v=3.26.8', '/qr.js?v=3.26.2', '/share-card.js?v=3.26.2', '/texts.js?v=3.26.4', '/shayari/',
  '/privacy.html', '/terms.html', '/about.html', '/blog.html', '/community-guidelines.html',
  '/copyright-policy.html', '/refund-policy.html', '/creator-program.html', '/faq.html', '/contact.html',
  '/download-guide.html', '/lightroom-guide.html', '/download-app.html', '/cookies.html', '/tools.html',
  '/presets/', '/presets/featured/', '/presets/latest/', '/security.txt',
  '/cookie-consent.js?v=3.26.5', '/download-app.js?v=3.26.2', '/sw-register.js?v=3.26.9'
];

self.addEventListener('install', e => e.waitUntil(
  caches.open(STATIC_CACHE).then(async c => {
    await Promise.all(CORE.map(url => c.add(url).catch(() => {})));
    return self.skipWaiting();
  })
));

self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(keys => Promise.all(
    keys.filter(k => ![STATIC_CACHE, API_CACHE, IMAGE_CACHE].includes(k)).map(k => caches.delete(k))
  )).then(() => self.clients.claim())
));

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response && (response.ok || response.type === 'opaque')) {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch (_) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw _;
  }
}

function staleWhileRevalidate(request, cacheName, event, requireImage = false) {
  const update = fetch(request).then(async response => {
    const contentType = response?.headers?.get('Content-Type') || '';
    const cacheControl = response?.headers?.get('Cache-Control') || '';
    const isImage = /^image\//i.test(contentType);
    const isPrivate = /(?:^|,)\s*(?:private|no-store)\b/i.test(cacheControl);
    if (response && (response.ok || response.type === 'opaque') && !isPrivate && (!requireImage || isImage)) {
      const cache = await caches.open(cacheName);
      await cache.put(request, response.clone());
    }
    return response;
  });
  event.waitUntil(update.catch(() => {}));
  return caches.open(cacheName).then(cache => cache.match(request)).then(cached => cached || update);
}

const PUBLIC_API_PREFIXES = ['/api/presets', '/api/texts', '/api/ads/', '/api/features/daily', '/api/features/leaderboard', '/api/users/top', '/api/collections/public/', '/api/comments/', '/api/reviews/'];
const PUBLIC_PROFILE = /^\/api\/users\/[a-f0-9]{24}(\/presets)?\/?$/i;
const PRIVATE_SUFFIX = /\/(file|download|bulk-download|share-stats)(\/|$)/;
function isPublicApi(p) {
  if (PRIVATE_SUFFIX.test(p)) return false;
  return PUBLIC_API_PREFIXES.some(x => p.startsWith(x)) || PUBLIC_PROFILE.test(p);
}

self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.pathname.startsWith('/admin')) return;
  if (u.origin === self.location.origin && e.request.mode === 'navigate') {
    e.respondWith(staleWhileRevalidate(e.request, STATIC_CACHE, e).catch(() => caches.match(e.request).then(cached => cached || caches.match('/'))));
    return;
  }

  if (u.origin === self.location.origin && u.pathname === '/ads-config.js') {
    e.respondWith(fetch(e.request).catch(() => Response.error()));
    return;
  }

  // Only PUBLIC API responses are cached (allowlist). Private data (creator earnings, payout details, notifications,
  // feed, paid preset files) must never be stored on the device, where another user of the same browser could read it offline.
  if (u.origin === self.location.origin && isPublicApi(u.pathname)) {
    e.respondWith(networkFirst(e.request, API_CACHE).catch(() => new Response(JSON.stringify({ error: 'Offline. Try again when you are connected.' }), { status: 503, headers: { 'Content-Type': 'application/json' } })));
    return;
  }
  if (u.origin === self.location.origin && u.pathname.startsWith('/api/')) return;

  // Preview/poster assets must remain visible during temporary network loss.
  if (u.pathname.startsWith('/media/') || u.pathname.startsWith('/uploads/') || /\.(?:png|jpe?g|webp|gif|svg|ico)$/i.test(u.pathname)) {
    e.respondWith(staleWhileRevalidate(e.request, IMAGE_CACHE, e, u.pathname.startsWith('/media/')).catch(() => caches.match(e.request)));
    return;
  }

  e.respondWith(
    caches.match(e.request).then(cached => cached || fetch(e.request).then(r => {
      const cacheControl = r.headers.get('Cache-Control') || '';
      if (r.ok && r.type === 'basic' && !/(?:^|,)\s*(?:private|no-store)\b/i.test(cacheControl)) {
        caches.open(STATIC_CACHE).then(c => c.put(e.request, r.clone())).catch(() => {});
      }
      return r;
    }).catch(() => e.request.mode === 'navigate' ? caches.match('/') : Response.error()))
  );
});

self.addEventListener('message', e => {
  if (e.data?.type !== 'CACHE_IMAGES') return;
  const urls = Array.isArray(e.data.urls) ? e.data.urls.slice(0, 300) : [];
  e.waitUntil((async () => {
    const cache = await caches.open(IMAGE_CACHE);
    await Promise.all(urls.map(async url => {
      try {
        const req = new Request(url, { mode: 'no-cors' });
        const res = await fetch(req);
        if (res.ok || res.type === 'opaque') await cache.put(req, res.clone());
      } catch (_) {}
    }));
  })());
});

self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (_) { data = { body: event.data?.text?.() || 'You have a new PresetHub notification.' }; }
  const title = data.title || 'PresetHub';
  const options = {
    body: data.body || 'You have a new notification.',
    icon: data.icon || '/assets/icons/icon-192.png',
    badge: data.badge || '/assets/icons/icon-192.png',
    data: data.data || { url: '/' },
    vibrate: [120, 60, 120],
    tag: data.tag || 'presethub-notification',
    renotify: true
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = event.notification.data?.url || '/';
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clients) {
      if ('focus' in client) { await client.focus(); if ('navigate' in client) await client.navigate(target); return; }
    }
    if (self.clients.openWindow) await self.clients.openWindow(target);
  })());
});
