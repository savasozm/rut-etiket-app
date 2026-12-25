/**
 * Offline-first Service Worker (v2).
 * Uygulama kabuğunu ve varsa yerel OCR dosyalarını önbellekte tutar.
 */
const CACHE_NAME = 'rut-etiket-pro-v2';
const APP_SHELL = [
  './',
  './index.html',
  './tests.html',
  './manifest.json',
  './assets/icon.svg',
  './assets/styles.css',
  './src/config.js',
  './src/state.js',
  './src/ocr-parser.js',
  './src/local-db.js',
  './src/photo-manager.js',
  './src/xlsx-zip-builder.js',
  './src/share-reset-guard.js',
  './src/test-samples.js',
  './src/app.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => {})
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
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  // Aynı origin veya Tesseract dil/CDN dosyalarını cache-first sakla (sonraki açılışlarda offline çalışsın)
  const isOcrAsset =
    url.hostname.includes('jsdelivr.net') ||
    url.hostname.includes('projectnaptha.com');
  if (url.origin !== self.location.origin && !isOcrAsset) return;

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request)
        .then((response) => {
          if (!response || response.status !== 200) return response;
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          return response;
        })
        .catch(() => caches.match('./index.html'));
    })
  );
});
