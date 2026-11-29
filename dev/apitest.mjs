// Проверки API на заглушке Blobs (аккаунты, комментарии, аватарки, модерация, предложка).
// Запуск из корня репозитория:  node --import ./dev/register.mjs dev/apitest.mjs
import assert from 'node:assert/strict';
const { default: handler } = await import('../netlify/functions/api/api.mjs');
const call = async (method, path, body, token) => {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = 'Bearer ' + token;
  const r = await handler(new Request('http://x/api/' + path, { method, headers, body: body ? JSON.stringify(body) : undefined }));
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()), headers: r.headers };
};
const log = (...a) => console.log('✓', ...a);

// регистрация модератора и двух игроков
const adm = await call('POST', 'register', { username: 'riverskyq', password: 'secret1', save: { balance: 5000 } });
assert.equal(adm.status, 200); const A = adm.data.token;
const v = await call('POST', 'register', { username: 'Виталия', password: 'secret2', save: { balance: 777, stats: { bets: 3, wagered: 300, won: 450, bestWin: 200, bestMult: 4.5, byGame: { slots: { n: 3, w: 300, p: 450 } } }, tapper: { taps: 50, earned: 9000, cards: { cat: 2 } } } });
assert.equal(v.status, 200); const V = v.data.token;
const k = await call('POST', 'register', { username: 'kapchuk', password: 'secret3' });
const K = k.data.token;
log('register x3');

// комментарии
let c = await call('GET', 'comments');
assert.equal(c.data.list.length, 0); assert.equal(c.data.me, null);
c = await call('GET', 'comments', null, V);
assert.equal(c.data.me.name, 'Виталия'); assert.equal(c.data.me.next, 0); assert.equal(c.data.me.admin, false);
let p = await call('POST', 'comments', { text: '  Жанна лучшая\n\n\n\nправда  ' }, V);
assert.equal(p.status, 200); assert.equal(p.data.comment.text, 'Жанна лучшая\n\nправда');
const cid = p.data.comment.id;
p = await call('POST', 'comments', { text: 'ещё раз' }, V);
assert.equal(p.status, 429); assert.ok(p.data.next > Date.now() + 29 * 864e5);
log('post + 30-day cooldown', new Date(p.data.next).toISOString());
p = await call('POST', 'comments', { text: 'x'.repeat(501) }, K); assert.equal(p.data.error, 'too_long');
p = await call('POST', 'comments', { text: '   ' }, K); assert.equal(p.data.error, 'empty');
p = await call('POST', 'comments', { text: 'без входа' }); assert.equal(p.status, 401);
// параллельная отправка — проходит только одна
const par = await Promise.all([call('POST', 'comments', { text: 'раз' }, K), call('POST', 'comments', { text: 'два' }, K)]);
assert.deepEqual(par.map((x) => x.status).sort(), [200, 429]);
log('validation + race');
c = await call('GET', 'comments', null, A);
assert.equal(c.data.list.length, 2); assert.equal(c.data.me.admin, true);
assert.equal(c.data.list[0].name, 'kapchuk');

// аватарка
const png1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
let av = await call('PUT', 'avatar', { image: 'data:image/png;base64,' + png1x1 }, V);
assert.equal(av.status, 200); assert.match(av.data.ava, /^\/api\/avatar\/u_[\w-]+\?v=\d+$/);
const avPath = av.data.ava.slice(5);
const img = await call('GET', avPath);
assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/png'); assert.match(img.headers.get('cache-control'), /immutable/);
assert.equal((await call('PUT', 'avatar', { image: 'data:image/png;base64,' + Buffer.from('hello world!!').toString('base64') }, V)).data.error, 'bad_image');
assert.equal((await call('PUT', 'avatar', { image: 'data:image/png;base64,' + png1x1 })).status, 401);
c = await call('GET', 'comments', null, V);
assert.equal(c.data.list.find((x) => x.name === 'Виталия').ava, av.data.ava); assert.equal(c.data.me.ava, av.data.ava);
let lb = await call('GET', 'leaderboard', null, K);
assert.equal(lb.data.byBalance.find((x) => x.name === 'Виталия').ava, av.data.ava);
log('avatar upload / serve / shown in comments & leaderboard');

// сохранение после смены аватарки не должно давать конфликт
let sv = await call('GET', 'save', null, V);
assert.equal(sv.data.ava, av.data.ava);
await call('PUT', 'avatar', { image: 'data:image/png;base64,' + png1x1 }, V);
const put = await call('PUT', 'save', { save: { ...sv.data.save, balance: 999 }, rev: sv.data.rev, device: 'dev1' }, V);
assert.equal(put.status, 200, JSON.stringify(put.data));
log('save after avatar change OK, rev', put.data.rev);

// профиль игрока
let pl = await call('GET', 'player?name=' + encodeURIComponent('виталия'));
assert.equal(pl.status, 200); assert.equal(pl.data.name, 'Виталия'); assert.equal(pl.data.balance, 999);
assert.equal(pl.data.stats.byGame.slots.n, 3); assert.equal(pl.data.level >= 1, true); assert.equal(pl.data.rankBalance, 2);
assert.equal((await call('GET', 'player?name=nobody')).status, 404);
log('player profile', pl.data.level, pl.data.levelName, 'rank', pl.data.rankBalance, '/', pl.data.total);

// модерация
assert.equal((await call('DELETE', 'comments/' + cid, null, V)).status, 403);
assert.equal((await call('DELETE', 'comments/' + cid, null, A)).status, 200);
assert.equal((await call('DELETE', 'comments/' + cid, null, A)).status, 404);
assert.equal((await call('POST', 'admin/delete-user', { name: 'kapchuk' }, V)).status, 403);
assert.equal((await call('POST', 'admin/delete-user', { name: 'riverskyq' }, A)).data.error, 'self');
const del = await call('POST', 'admin/delete-user', { name: 'KAPCHUK' }, A);
assert.equal(del.status, 200); assert.equal(del.data.removedComments, 1); assert.equal(del.data.sessions, 1);
log('admin delete comment + user', JSON.stringify(del.data));
assert.equal((await call('GET', 'save', null, K)).status, 401);
c = await call('GET', 'comments'); assert.equal(c.data.list.length, 0);
lb = await call('GET', 'leaderboard'); assert.ok(!lb.data.byBalance.some((x) => x.name === 'kapchuk'));
assert.equal((await call('POST', 'login', { username: 'kapchuk', password: 'secret3' })).status, 401);
const again = await call('POST', 'register', { username: 'Kapchuk', password: 'other1' });
assert.equal(again.status, 409); assert.equal(again.data.error, 'name_locked');
log('deleted: no login, gone from board, name locked until', new Date(again.data.until).toISOString());
// через 14 дней ник снова свободен
const st = globalThis.__BLOBS__.get('ndn-deleted');
for (const [kk, vv] of st) { const d = JSON.parse(vv.buf); d.at -= 15 * 864e5; vv.buf = Buffer.from(JSON.stringify(d)); }
const re = await call('POST', 'register', { username: 'kapchuk', password: 'other1' });
assert.equal(re.status, 200);
assert.equal((await call('GET', 'save', null, K)).status, 401); // старая сессия не подходит
const c2 = await call('POST', 'comments', { text: 'я вернулся' }, re.data.token); assert.equal(c2.status, 200); // кулдаун сброшен вместе с аккаунтом
log('name free after 14 days, old session invalid, fresh cooldown');

// пагинация
c = await call('GET', 'comments?limit=1'); assert.equal(c.data.list.length, 1); assert.equal(c.data.more, false);
// HTML-инъекция хранится как текст (экранирует клиент)
// ---------- модераторы ----------
const vi = await call('POST', 'register', { username: 'vitaincc', password: 'secret5' });
const VI = vi.data.token;
c = await call('GET', 'comments', null, VI); assert.equal(c.data.me.admin, true, 'vitaincc — модератор');
c = await call('GET', 'comments', null, V); assert.equal(c.data.me.admin, false);
let pr = await call('POST', 'admin/promote', { name: 'Виталия' }, V); assert.equal(pr.status, 403);
pr = await call('POST', 'admin/promote', { name: 'Виталия' }, A); assert.equal(pr.status, 200, JSON.stringify(pr.data));
c = await call('GET', 'comments', null, V); assert.equal(c.data.me.admin, true, 'Виталия стала модератором'); assert.equal(c.data.me.promoteNext, 0);
pr = await call('POST', 'admin/promote', { name: 'kapchuk' }, A); assert.equal(pr.status, 429); assert.equal(pr.data.error, 'promote_soon');
assert.equal((await call('POST', 'admin/promote', { name: 'riverskyq' }, VI)).data.error, 'already_mod');
pr = await call('POST', 'admin/promote', { name: 'kapchuk' }, V); assert.equal(pr.status, 200); // у каждого модератора свой лимит
assert.equal((await call('POST', 'admin/delete-user', { name: 'kapchuk' }, VI)).data.error, 'is_mod');
assert.equal((await call('POST', 'admin/delete-user', { name: 'riverskyq' }, V)).data.error, 'is_mod');
pl = await call('GET', 'player?name=kapchuk', null, A);
assert.equal(pl.data.mod, true); assert.ok(pl.data.viewer.mod); assert.ok(pl.data.viewer.promoteNext > Date.now());
pl = await call('GET', 'player?name=kapchuk'); assert.equal(pl.data.viewer, null);
c = await call('GET', 'comments'); assert.equal(c.data.list.find((x) => x.name === 'kapchuk').mod, true);
log('mods: root vitaincc, promote once a day per moderator, mods protected from deletion');

// ---------- предложка ----------
for (let i = 0; i < 3; i++) assert.equal((await call('POST', 'suggestions', { text: 'идея ' + i })).status, 200);
let sg = await call('POST', 'suggestions', { text: 'идея 4' }); assert.equal(sg.status, 429); assert.equal(sg.data.error, 'suggest_soon');
assert.equal((await call('POST', 'suggestions', { text: 'от Виталии' }, V)).status, 200);  // свой лимит у аккаунта
assert.equal((await call('GET', 'suggestions')).status, 401);
const plain = await call('POST', 'register', { username: 'prostoy', password: 'secret6' });
assert.equal((await call('GET', 'suggestions', null, plain.data.token)).status, 403);
sg = await call('GET', 'suggestions', null, VI);
assert.equal(sg.data.list.length, 4); assert.equal(sg.data.list[0].name, 'Виталия'); assert.equal(sg.data.list[1].name, null);
assert.ok(sg.data.list[0].until - sg.data.list[0].at === 7 * 864e5);
// через 8 дней предложения пропадают
const ss = globalThis.__BLOBS__.get('ndn-suggest').get('all'); const sd = JSON.parse(ss.buf); sd.list.forEach((x) => (x.at -= 8 * 864e5)); ss.buf = Buffer.from(JSON.stringify(sd));
sg = await call('GET', 'suggestions', null, VI); assert.equal(sg.data.list.length, 0);
assert.equal((await call('POST', 'suggestions', { text: 'снова можно' })).status, 200);
log('suggestions: anyone can send (3/day), only mods read, kept 7 days');

log('ALL API TESTS PASSED');
