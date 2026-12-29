// ShiftScan service worker: precaches the whole app (including OCR engine and
// language data) so it works offline after the first visit. Same-origin only.
const VERSION = '1.3.1';
const CACHE = `shiftscan-${VERSION}`;

const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/main.css',
  './js/app.js',
  './js/scanner.js',
  './js/i18n.js',
  './js/storage.js',
  './js/dates.js',
  './js/codes.js',
  './js/schedule.js',
  './js/schedule-parser.js',
  './js/image-processing.js',
  './js/glyph-classifier.js',
  './js/gray-matcher.js',
  './js/ocr.js',
  './js/pdf-parser.js',
  './js/ics-export.js',
  './locales/th.json',
  './locales/en.json',
  './assets/icons/icon.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png',
  './assets/icons/apple-touch-icon.png',
  './assets/vendor/tesseract/tesseract.min.js',
  './assets/vendor/tesseract/worker.min.js',
  './assets/vendor/tesseract/core/tesseract-core-lstm.wasm.js',
  './assets/vendor/tesseract/core/tesseract-core-simd-lstm.wasm.js',
  './assets/vendor/tesseract/core/tesseract-core-relaxedsimd-lstm.wasm.js',
  './assets/vendor/tesseract/lang/eng.traineddata.gz',
  './assets/vendor/tesseract/lang/tha.traineddata.gz',
  './assets/vendor/pdfjs/pdf.min.mjs',
  './assets/vendor/pdfjs/pdf.worker.min.mjs',
];

// 'no-cache' revalidates with the server: without it an update could store files up to
// 10 minutes old from the HTTP cache under the new version and keep serving them.
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'no-cache' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('shiftscan-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // never touch other origins
  if (req.mode === 'navigate') {
    event.respondWith(caches.match('./index.html').then((r) => r || fetch(req)));
    return;
  }
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok && res.type === 'basic') {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    })),
  );
});
