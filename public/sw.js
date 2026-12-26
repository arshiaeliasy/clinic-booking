/**
 * Service Worker — نصب سایت روی صفحهٔ اصلی موبایل و کارکرد آفلاین سبک.
 *  • کد (js/mjs/css): اول شبکه — تا نسخهٔ تازه بلافاصله پس از هر انتشار دیده شود
 *  • فونت و تصویر: cache-first (نام فایل ثابت است و سمت سرور هم طولانی کش می‌شود)
 *  • صفحه‌ها: network-first با جایگزین آفلاین؛ API و مدیریت عبور می‌کنند
 *
 * توجه: با هر تغییر در فایل‌های استاتیک، VERSION را یک پله بالا ببرید تا
 * کش نسخهٔ قبلی در activate پاک شود.
 */
const VERSION = 'clinic-v6-palette1';
const STATIC_CACHE = `${VERSION}-static`;
const PAGE_CACHE = `${VERSION}-pages`;

const PRECACHE = [
  '/offline.html',
  '/css/base.css',
  '/css/site.css',
  '/css/pages.css',
  '/css/animations.css',
  '/fonts/vazirmatn/vazirmatn-arabic-400-normal.woff2',
  '/fonts/vazirmatn/vazirmatn-arabic-700-normal.woff2',
  '/fonts/markazi-text/markazi-text-arabic-700-normal.woff2',
  '/js/theme-boot.js',
  '/js/core/fx.js',
  '/js/hero-3d.js',
  '/vendor/three/three.module.min.js',
  '/vendor/three/GLTFLoader.js',
  '/vendor/three/DRACOLoader.js',
  '/vendor/three/RoomEnvironment.js',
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

const isCode = (url) => /\.(css|js|mjs)$/i.test(url.pathname);
const isAsset = (url) => /\.(woff2?|png|jpe?g|webp|svg|ico|glb|wasm)$/i.test(url.pathname);

const putIn = (cacheName, request, response) => {
  if (!response || response.status !== 200 || response.type === 'opaque') return response;
  const copy = response.clone();
  caches
    .open(cacheName)
    .then((cache) => cache.put(request, copy))
    .catch(() => undefined);
  return response;
};

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // درخواست‌های API و پنل هرگز کش نمی‌شوند
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/admin')) return;

  // کد: اول شبکه. کش فقط وقتی اینترنت نیست. سرور برای این فایل‌ها no-cache + ETag
  // می‌فرستد، پس اعتبارسنجی سبک است و کاربر همیشه نسخهٔ منتشرشده را می‌گیرد.
  if (isCode(url)) {
    event.respondWith(
      fetch(request)
        .then((response) => putIn(STATIC_CACHE, request, response))
        .catch(() => caches.match(request).then((cached) => cached || offlineError()))
    );
    return;
  }

  // فونت و تصویر: cache-first
  if (isAsset(url)) {
    event.respondWith(
      caches.match(request).then(
        (cached) => cached || fetch(request).then((response) => putIn(STATIC_CACHE, request, response))
      )
    );
    return;
  }

  // فقط navigation واقعی می‌تواند صفحهٔ آفلاین HTML بگیرد.
  const fallback = request.mode === 'navigate'
    ? caches.match('/offline.html')
    : offlineError();
  event.respondWith(
    fetch(request)
      .then((response) => putIn(PAGE_CACHE, request, response))
      .catch(() =>
        caches.match(request).then((cached) => cached || fallback)
      )
  );
});

function offlineError() {
  return new Response('Offline', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
