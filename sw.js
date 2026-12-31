/* 打倒A股大魔王 · Service Worker（v2.5）
 * 策略：HTML / JS / CSS network-first（始终拿最新，失败回退缓存），
 *       图片等其它静态 cache-first；API 不缓存；断网时用缓存的 index.html 兜底。
 * 注意：每次发布静态资源更新请递增 CACHE 版本号。 */
const CACHE = 'battlestock-v2.11';
const ASSETS = [
  './',
  './index.html',
  './css/style.css',
  './js/data.js',
  './js/market.js',
  './js/indicators.js',
  './js/factors.js',
  './js/autoPilot.js',
  './js/kline.js',
  './js/strategies.js',
  './js/share.js',
  './js/sfx.js',
  './js/i18n.js',
  './js/engine.js',
  './js/portraits.js',
  './js/fx.js',
  './js/ui.js',
  './js/main.js',
  './manifest.json'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c => Promise.all(
      ASSETS.map(u => fetch(new Request(u, { cache: 'reload' }))
        .then(r => { if (r && r.ok) return c.put(u, r); })
        .catch(() => null))
    )).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // API 请求不缓存，走网络
  if (url.pathname.startsWith('/api/') || url.pathname === '/api') {
    e.respondWith(fetch(e.request).catch(() => new Response(JSON.stringify({ error: 'offline' }), { status: 503, headers: { 'Content-Type': 'application/json' } })));
    return;
  }
  // HTML 页面：network-first（始终拿最新版），失败才回退缓存
  if (e.request.mode === 'navigate' || (e.request.headers.get('accept') || '').includes('text/html')) {
    e.respondWith(
      fetch(e.request).then(resp => {
        if (resp && resp.ok) {
          const clone = resp.clone();
          caches.open(CACHE).then(c => c.put('./index.html', clone));
        }
        return resp;
      }).catch(() => caches.match('./index.html'))
    );
    return;
  }
  // JS / CSS / JSON：network-first（绕过 HTTP 缓存），成功后刷新缓存，断网回退缓存
  const isCode = /\.(js|css|json|webmanifest)$/.test(url.pathname);
  if (isCode) {
    e.respondWith(
      fetch(e.request, { cache: 'no-store' }).then(resp => {
        if (resp && resp.ok && url.origin === location.origin) {
          const clone = resp.clone();
          caches.open(CACHE).then(c => c.put(e.request, clone));
        }
        return resp;
      }).catch(() => caches.match(e.request).then(hit => hit || caches.match(e.request, { ignoreSearch: true })
        .then(fallback => fallback || new Response('Offline', { status: 503 }))))
    );
    return;
  }
  // 图片等其它静态资源：cache-first，回退网络并写入缓存
  e.respondWith(
    caches.match(e.request).then(hit => {
      return hit || fetch(e.request).then(resp => {
        if (resp.ok && (url.origin === location.origin)) {
          const clone = resp.clone();
          caches.open(CACHE).then(c => c.put(e.request, clone));
        }
        return resp;
      }).catch(() => {
        // 断网兜底：返回缓存的 index.html
        if (e.request.mode === 'navigate') return caches.match('./index.html');
        return new Response('Offline', { status: 503 });
      });
    })
  );
});
