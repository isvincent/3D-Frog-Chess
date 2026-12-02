/**
 * 荷塘青蛙棋 3D — Service Worker
 *
 * 更新網站內容後，請把 VERSION 加一，使用者就會收到「有新版本」提示。
 */
const VERSION = 'v1.0.0';
const APP_CACHE = `frogpond-app-${VERSION}`;
const CDN_CACHE = 'frogpond-cdn-v1'; // 第三方函式庫版本已鎖定，不隨 VERSION 清除
const FONT_CACHE = 'frogpond-fonts-v1';

const APP_SHELL = [
  './',
  './index.html',
  './css/style.css',
  './js/main.js',
  './js/audio.js',
  './js/solver.js',
  './js/pwa.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/favicon-32.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './icons/apple-touch-icon.png'
];

// 與 index.html 的 import map / script 完全相同的網址
const CDN_ASSETS = [
  'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js',
  'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/controls/OrbitControls.js',
  'https://cdnjs.cloudflare.com/ajax/libs/tone/14.8.49/Tone.js'
];

const CDN_HOSTS = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com'];
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const app = await caches.open(APP_CACHE);
      await app.addAll(APP_SHELL);

      // CDN 檔案個別快取，單一失敗不影響安裝
      const cdn = await caches.open(CDN_CACHE);
      await Promise.all(
        CDN_ASSETS.map(async (url) => {
          if (await cdn.match(url)) return;
          try {
            const res = await fetch(url, { mode: 'cors' });
            if (res.ok) await cdn.put(url, res);
          } catch (_) { /* 稍後於執行期再快取 */ }
        })
      );
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = [APP_CACHE, CDN_CACHE, FONT_CACHE];
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith('frogpond-') && !keep.includes(k)).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // 1. 頁面導覽：網路優先，離線時回傳快取首頁
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(request);
          const cache = await caches.open(APP_CACHE);
          cache.put('./index.html', res.clone());
          return res;
        } catch (_) {
          return (await caches.match('./index.html', { ignoreSearch: true })) || Response.error();
        }
      })()
    );
    return;
  }

  // 2. 第三方函式庫（版本鎖定）：快取優先
  if (CDN_HOSTS.includes(url.hostname)) {
    event.respondWith(cacheFirst(request, CDN_CACHE));
    return;
  }

  // 3. Google Fonts：先用快取，背景更新
  if (FONT_HOSTS.includes(url.hostname)) {
    event.respondWith(staleWhileRevalidate(request, FONT_CACHE));
    return;
  }

  // 4. 同網域靜態檔：先用快取，背景更新
  if (url.origin === self.location.origin) {
    event.respondWith(staleWhileRevalidate(request, APP_CACHE));
  }
});

async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    const res = await fetch(request);
    if (res.ok || res.type === 'opaque') (await caches.open(cacheName)).put(request, res.clone());
    return res;
  } catch (_) {
    return Response.error();
  }
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request, { ignoreSearch: true });
  const network = fetch(request)
    .then((res) => {
      if (res.ok || res.type === 'opaque') cache.put(request, res.clone());
      return res;
    })
    .catch(() => null);
  return cached || (await network) || Response.error();
}
