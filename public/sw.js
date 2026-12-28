/* NIGHTMARE REALMS · 梦魇领域 Service Worker
 * 离线缓存壳 + 音频素材：
 * - HTML / 导航：network-first（不卡旧版），离线回落缓存的 index
 * - 静态资源（哈希 JS/CSS、图标、manifest、女鬼人声 mp3）：cache-first，运行时填充
 * - /api/ 信令接口：永不缓存
 * 改缓存策略或素材清单时 bump VERSION，旧缓存会在 activate 时清掉。
 */
const VERSION = 'v16';
const SHELL_CACHE = `nightmare-shell-${VERSION}`;
const RUNTIME_CACHE = `nightmare-runtime-${VERSION}`;
const KNOWN_CACHES = [SHELL_CACHE, RUNTIME_CACHE];

// 预缓存：应用壳 + 图标 + 女鬼真实人声（public/audio/ghost/）
const PRECACHE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './favicon.ico',
  './favicon-16.png',
  './favicon-32.png',
  './apple-touch-icon.png',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-192.png',
  './icon-maskable-512.png',
  './audio/ghost/breath1.mp3',
  './audio/ghost/breath2.mp3',
  './audio/ghost/cry1.mp3',
  './audio/ghost/laugh1.mp3',
  './audio/ghost/laugh2.mp3',
  './audio/ghost/scream1.mp3',
  './audio/ghost/scream2.mp3',
  './audio/ghost/scream3.mp3',
  './audio/ghost/whisper1.mp3',
  './audio/ghost/whisper2.mp3',
  './audio/ghost/whisper3.mp3',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // 逐个 best-effort 预缓存：单个素材 404 不拖垮整个 SW 安装
      await Promise.allSettled(PRECACHE.map((url) => cache.add(url)));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('nightmare-') && !KNOWN_CACHES.includes(key))
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

function isHtmlRequest(request, url) {
  return (
    request.mode === 'navigate' ||
    request.destination === 'document' ||
    url.pathname.endsWith('/') ||
    url.pathname.endsWith('.html')
  );
}

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // 跨域（信令中转等）不拦截
  if (url.pathname.startsWith('/api/')) return; // 信令接口永不缓存
  if (request.headers.has('range')) return; // Range 请求直走网络，避免缓存分段问题

  if (isHtmlRequest(request, url)) {
    // network-first：在线永远拿最新版 HTML（不卡旧版），离线回落缓存壳
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(request, { cache: 'no-store' }); // 绕HTTP缓存,真机必拿最新HTML
          if (fresh.ok) {
            const cache = await caches.open(SHELL_CACHE);
            cache.put('./index.html', fresh.clone()).catch(() => {});
          }
          return fresh;
        } catch {
          const cache = await caches.open(SHELL_CACHE);
          const cached =
            (await cache.match(request, { ignoreSearch: true })) ||
            (await cache.match('./index.html')) ||
            (await cache.match('./'));
          if (cached) return cached;
          throw new Error('offline and no cached shell');
        }
      })(),
    );
    return;
  }

  // 静态资源 cache-first：哈希文件名不可变；音频/图标命中即播，未命中回源并填充
  event.respondWith(
    (async () => {
      const cached = await caches.match(request, { ignoreSearch: false });
      if (cached) return cached;
      const fresh = await fetch(request);
      if (fresh.ok && (fresh.type === 'basic' || fresh.type === 'default')) {
        const cache = await caches.open(RUNTIME_CACHE);
        cache.put(request, fresh.clone()).catch(() => {});
      }
      return fresh;
    })(),
  );
});
