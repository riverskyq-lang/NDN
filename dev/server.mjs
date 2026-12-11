// Локальный стенд: статика из public/ + /api/* → настоящая функция netlify/functions/api с заглушкой Blobs.
// Запуск из корня репозитория:  node --import ./dev/register.mjs dev/server.mjs [порт]
// Данные живут в памяти и пропадают при перезапуске. Наполнить тестовыми данными: node dev/seed.mjs [порт]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
process.env.NDN_STAND = '1';      // стенд: рынок не ждёт, пока аккаунту исполнится неделя
const PORT = +process.argv[2] || 8899;
const { default: handler } = await import('../netlify/functions/api/api.mjs');
const { auth } = await import('../netlify/functions/api/lib.mjs');
const { invStore } = await import('../netlify/functions/api/inv.mjs');

/* только на стенде: читы для проверки инвентаря (на сайте этих адресов нет) */
async function devApi(req, url) {
  const a = await auth(req);
  if (!a) return new Response('{"error":"unauthorized"}', { status: 401 });
  const doc = await invStore().get(a.key, { type: 'json' });
  if (!doc) return new Response('{"error":"no_inv"}', { status: 404 });
  if (url.pathname === '/api/dev/coins') doc.coins += 1000;
  if (url.pathname === '/api/dev/newday') { doc.day = null; doc.login = { d: '', streak: doc.login ? doc.login.streak : 0 }; }
  if (url.pathname === '/api/dev/ex2') doc.exUntil = Math.max(Date.now(), doc.exUntil || 0) + 7 * 864e5;   // курс обмена ×2 на неделю
  // батлпасс: +500 опыта; новый день (счётчики и задания дня заново, снова опыт за вход); конец сезона (награды придут сами)
  if (url.pathname === '/api/dev/bpxp' && doc.bp) doc.bp.xp += 500;
  if (url.pathname === '/api/dev/bpday' && doc.bp) { doc.bp.d = 'x'; doc.bp.ld = ''; }
  if (url.pathname === '/api/dev/bpseason' && doc.bp) doc.bp.s -= 1;
  await invStore().setJSON(a.key, doc);
  return new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } });
}
/* только на стенде: подвести часы сервера — /api/dev/clock?to=2026-12-13T12:00:00Z, без to — вернуть настоящие */
const realNow = Date.now;
function devClock(url) {
  const to = Date.parse(url.searchParams.get('to') || '');
  const shift = Number.isFinite(to) ? to - realNow() : 0;
  Date.now = shift ? () => realNow() + shift : realNow;
  return new Response(JSON.stringify({ now: new Date(Date.now()).toISOString() }), { headers: { 'content-type': 'application/json' } });
}
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff': 'font/woff', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.txt': 'text/plain', '.xml': 'application/xml', '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg' };

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost:' + PORT);
  if (url.pathname.startsWith('/api/')) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const mk = () => new Request(url, { method: req.method, headers: req.headers });
    if (url.pathname.startsWith('/api/dev/')) {
      const d = url.pathname === '/api/dev/clock' ? devClock(url) : await devApi(mk(), url);
      res.writeHead(d.status, Object.fromEntries(d.headers)); res.end(Buffer.from(await d.arrayBuffer())); return;
    }
    const r = await handler(new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }), { ip: '127.0.0.1' });
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
    return;
  }
  let p = path.join(ROOT, decodeURIComponent(url.pathname));
  if (!p.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) {
    if (!url.pathname.endsWith('/')) { res.writeHead(301, { location: url.pathname + '/' + url.search }); res.end(); return; }
    p = path.join(p, 'index.html');
  }
  if (!fs.existsSync(p)) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(p).pipe(res);
}).listen(PORT, () => console.log(`стенд: http://localhost:${PORT}/  (хаб /, казино /casino/, лор /lore/)`));
