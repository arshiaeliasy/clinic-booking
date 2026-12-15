/**
 * Service Worker — نصب سایت روی صفحهٔ اصلی موبایل و کارکرد آفلاین سبک.
 *  • فایل‌های استاتیک: cache-first (سرعت بالا)
 *  • صفحه‌ها و API: network-first با جایگزین آفلاین
 */
const VERSION = 'clinic-v2';
const STATIC_CACHE = `${VERSION}-static`;
const PAGE_CACHE = `${VERSION}-pages`;

const PRECACHE = [
  '/offline.html',
  '/css/base.css',
  '/css/site.css',
  '/css/pages.css',
  '/css/animations.css',
  '/fonts/estedad/estedad-variable.woff2',
  '/js/theme-boot.js',
  '/js/core/fx.js',
  '/favicon.svg',
  '/icon-192.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const isStatic = (url) => /\.(css|js|mjs|woff2?|png|jpe?g|webp|svg|ico)$/i.test(url.pathname);

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // درخواست‌های API و پنل هرگز کش نمی‌شوند
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/admin')) return;

  if (isStatic(url)) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            const copy = response.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined);
            return response;
          })
      )
    );
    return;
  }

  // صفحه‌ها: اول شبکه، در نبود اینترنت نسخهٔ کش‌شده یا صفحهٔ آفلاین
  event.respondWith(
    fetch(request)
      .then((response) => {
        const copy = response.clone();
        caches.open(PAGE_CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined);
        return response;
      })
      .catch(() =>
        caches.match(request).then((cached) => cached || caches.match('/offline.html'))
      )
  );
});
