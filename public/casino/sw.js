/* Service worker казино (офлайн и быстрая загрузка).
   - html, js, css — сначала сеть: обновления после деплоя приходят сразу; без сети — из кеша.
     В кеш пишем, только если файл правда поменялся (ETag), а не при каждом открытии.
   - картинки и шрифты — сразу из кеша, сеть только если в кеше нет. Кеш CACHE каждый деплой собирается заново,
     поэтому заменённую картинку всё равно надо называть по-новому (см. CLAUDE.md → «Кеш»).
   - картинки котэка (/casino/assets/img/kotek/, в имени хеш содержимого) — в отдельном кеше ART, он переживает деплои;
     ненужные старые файлы из него убирает kotek.js (pruneArtCache).
   - звуки (браузер качает их кусками, Range) и API не трогаем.
   CACHE при деплое проставляет netlify/build.mjs (номер коммита), он же дописывает в CORE новые js/css — вручную менять не нужно. */
const CACHE = 'ndn-v10';
const ART = 'ndn-art';
const CORE = [
  './',
  'index.html',
  'manifest.webmanifest',
  'assets/css/style.css',
  'assets/js/core.js',
  'assets/js/levels.js',
  'assets/js/tapper.js',
  'assets/js/kotek.js',
  'assets/js/slots.js',
  'assets/js/crash.js',
  'assets/js/mines.js',
  'assets/js/plinko.js',
  'assets/js/dice.js',
  'assets/js/bonus.js',
  'assets/js/account.js',
  'assets/js/cards.js',
  'assets/js/modmenu.js',
  'assets/js/ach.js',
  'assets/js/app.js',
  '/assets/anniv.js',
  'assets/img/logo.webp',
  'assets/img/tap.webp',
  'assets/img/avatar.jpg',
  'assets/img/hub-art.png',
  '/assets/img/door-casino.png',
  '/assets/img/door-lore.png',
  '/assets/img/apple-touch-icon.png',
  '/assets/img/favicon-32.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== ART).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const STATIC = /\.(?:png|jpe?g|webp|avif|gif|svg|ico|woff2?|ttf|otf)$/i;

/** Сразу из кеша; если там нет — из сети, и копию в кеш. */
async function cacheFirst(req, name) {
  const c = await caches.open(name);
  const hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.status === 200) c.put(req, res.clone()).catch(() => {});
  return res;
}

/** Сначала сеть (копию в кеш — только если файл поменялся); без сети — из кеша. */
async function networkFirst(req) {
  const c = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (res.status === 200) {
      const tag = res.headers.get('etag');
      const old = tag && (await c.match(req));
      if (!old || old.headers.get('etag') !== tag) c.put(req, res.clone()).catch(() => {});
    }
    return res;
  } catch (err) {
    const hit = (await c.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? await c.match('index.html') : undefined);
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  // API (аккаунты, сохранения, рейтинг) никогда не кешируем; звуки браузер качает кусками (Range) — их тоже не трогаем
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || req.headers.has('range')) return;
  const p = url.pathname;
  if (p.startsWith('/casino/assets/img/kotek/')) e.respondWith(cacheFirst(req, ART));
  else if (STATIC.test(p)) e.respondWith(cacheFirst(req, CACHE));
  else e.respondWith(networkFirst(req));
});
