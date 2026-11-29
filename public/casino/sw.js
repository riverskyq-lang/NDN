/* Service worker: сначала сеть, при офлайне — кеш. Обновления после деплоя подхватываются сразу. */
const CACHE = 'ndn-v9';
const CORE = [
  './',
  'index.html',
  'manifest.webmanifest',
  'assets/css/style.css',
  'assets/js/core.js',
  'assets/js/tapper.js',
  'assets/js/slots.js',
  'assets/js/crash.js',
  'assets/js/mines.js',
  'assets/js/plinko.js',
  'assets/js/dice.js',
  'assets/js/bonus.js',
  'assets/js/account.js',
  'assets/js/cards.js',
  'assets/js/app.js',
  'assets/img/logo.png',
  'assets/img/tap.jpg',
  'assets/img/avatar.jpg',
  'assets/img/art-tap.png',
  'assets/img/art-lore.png',
  'assets/img/hub-art.png',
  'assets/img/apple-touch-icon.png',
  'assets/img/favicon-32.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  // API (аккаунты, сохранения, рейтинг) никогда не кешируем
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req, { ignoreSearch: true }).then((hit) => hit || (req.mode === 'navigate' ? caches.match('index.html') : undefined))
      )
  );
});
