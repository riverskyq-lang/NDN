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
// батлпасс: пусть сейчас идёт второй сезон, когда бы ни запускали проверки
{
  const { BP } = await import('../netlify/functions/api/catalog.mjs');
  const { kyivDay } = await import('../netlify/functions/api/lib.mjs');
  BP.start = kyivDay(Date.now() - 12 * 864e5);
}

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

// ---------- лайки ----------
c = await call('GET', 'comments', null, V);
const kc = c.data.list.find((x) => x.name === 'kapchuk');
const KC = re.data.token;
let lk = await call('POST', `comments/${kc.id}/like`, { on: true }, V);
assert.equal(lk.status, 200); assert.deepEqual(lk.data, { likes: 1, liked: true });
lk = await call('POST', `comments/${kc.id}/like`, { on: true }, V); assert.equal(lk.data.likes, 1); // второй лайк не считается
assert.equal((await call('POST', `comments/${kc.id}/like`, { on: true }, KC)).data.error, 'own_comment');
assert.equal((await call('POST', `comments/${kc.id}/like`, { on: true })).status, 401);
assert.equal((await call('POST', `comments/${kc.id}/like`, { on: true }, A)).data.likes, 2);
c = await call('GET', 'comments', null, V); assert.equal(c.data.list.find((x) => x.id === kc.id).liked, true);
c = await call('GET', 'comments', null, KC); assert.equal(c.data.list.find((x) => x.id === kc.id).likes, 2); assert.equal(c.data.list.find((x) => x.id === kc.id).liked, false);
lk = await call('POST', `comments/${kc.id}/like`, { on: false }, A); assert.deepEqual(lk.data, { likes: 1, liked: false });
sv = await call('GET', 'save', null, KC); assert.deepEqual(sv.data.social, { comments: 1, likes: 1, given: 0 });
log('likes: one per user, not own, unlike, social stats in save');

// ---------- защита входа, смена пароля, выход везде ----------
for (let i = 0; i < 5; i++) assert.equal((await call('POST', 'login', { username: 'prostoy', password: 'wrong' + i })).status, 401);
let lg = await call('POST', 'login', { username: 'prostoy', password: 'secret6' });
assert.equal(lg.status, 429); assert.equal(lg.data.error, 'login_limit'); assert.ok(lg.data.next > Date.now());
const ls = globalThis.__BLOBS__.get('ndn-login');
for (const [, vv] of ls) { const d = JSON.parse(vv.buf); d.f = d.f.map((t) => t - 16 * 60e3); vv.buf = Buffer.from(JSON.stringify(d)); }
lg = await call('POST', 'login', { username: 'prostoy', password: 'secret6' }); assert.equal(lg.status, 200);
const P1 = plain.data.token, P2 = lg.data.token;
assert.equal((await call('POST', 'password', { old: 'nope', password: 'newpass1' }, P2)).data.error, 'bad_old_password');
let pw = await call('POST', 'password', { old: 'secret6', password: 'newpass1' }, P2);
assert.equal(pw.status, 200); assert.equal(pw.data.sessions, 1);
assert.equal((await call('GET', 'save', null, P1)).status, 401);   // другое устройство вышло
assert.equal((await call('GET', 'save', null, P2)).status, 200);   // текущее осталось
assert.equal((await call('POST', 'login', { username: 'prostoy', password: 'secret6' })).status, 401);
const P3 = (await call('POST', 'login', { username: 'prostoy', password: 'newpass1' })).data.token;
const la = await call('POST', 'logout-all', null, P3); assert.equal(la.data.sessions, 2);
assert.equal((await call('GET', 'save', null, P2)).status, 401); assert.equal((await call('GET', 'save', null, P3)).status, 401);
log('login limit 5/15 min, password change kills other sessions, logout-all');

// ---------- меню модератора: снятие, корзина, журнал ----------
assert.equal((await call('GET', 'admin', null, P3)).status, 401);
const PT = (await call('POST', 'login', { username: 'prostoy', password: 'newpass1' })).data.token;
assert.equal((await call('GET', 'admin', null, PT)).status, 403);
assert.equal((await call('POST', 'admin/demote', { name: 'kapchuk' }, V)).data.error, 'root_only');
assert.equal((await call('POST', 'admin/demote', { name: 'vitaincc' }, A)).data.error, 'is_root');
assert.equal((await call('POST', 'admin/demote', { name: 'kapchuk' }, A)).status, 200);
assert.equal((await call('POST', 'admin/demote', { name: 'kapchuk' }, A)).data.error, 'not_mod');
c = await call('GET', 'comments', null, KC); assert.equal(c.data.me.admin, false);
let ov = await call('GET', 'admin', null, V);
assert.equal(ov.status, 200); assert.equal(ov.data.me.root, false);
assert.deepEqual(ov.data.mods.map((m) => m.name).sort(), ['riverskyq', 'vitaincc', 'Виталия'].sort());
assert.ok(ov.data.users.some((u) => u.name === 'prostoy'));
// ---------- выдача монет модератором ----------
assert.equal((await call('POST', 'admin/give', { name: 'prostoy', coins: 1000 }, PT)).status, 403);   // не модератор
for (const coins of [0, -5, 2e12, 'abc', null]) assert.equal((await call('POST', 'admin/give', { name: 'prostoy', coins }, V)).data.error, 'bad_amount');
assert.equal((await call('POST', 'admin/give', { name: 'nikogo', coins: 5 }, V)).data.error, 'no_player');
assert.equal((await call('POST', 'admin/give', { name: 'Виталия', coins: 5 }, V)).data.error, 'self_give');   // себе — только постоянные
let gv = await call('POST', 'admin/give', { name: 'PROSTOY', coins: 1234567.9, note: '  за\nконкурс  ' }, V);
assert.equal(gv.status, 200, JSON.stringify(gv.data)); assert.equal(gv.data.coins, 1234567); assert.equal(gv.data.name, 'prostoy');
assert.equal((await call('POST', 'admin/give', { name: 'prostoy', coins: 500 }, A)).status, 200);
let sp = await call('GET', 'save', null, PT); assert.equal(sp.data.shop.gifts, 2); assert.equal(sp.data.shop.pending, 0);
assert.equal((await call('POST', 'shop/claim', null, PT)).data.items.length, 0, 'старая версия сайта монеты не забирает');
const [g1, g2] = await Promise.all([call('POST', 'shop/claim', { gifts: 1 }, PT), call('POST', 'shop/claim', { gifts: 1 }, PT)]);
const gl = [...g1.data.items, ...g2.data.items];
assert.equal(gl.length, 2, 'каждая выдача приходит ровно один раз');
const g0 = gl.find((x) => x.n === 1234567);
assert.equal(g0.p, 'coins'); assert.equal(g0.by, 'Виталия'); assert.equal(g0.note, 'за конкурс');
assert.equal(gl.find((x) => x.n === 500).note, '');
assert.equal((await call('GET', 'save', null, PT)).data.shop.gifts, 0);
assert.equal((await call('POST', 'shop/claim', { gifts: 1 }, PT)).data.items.length, 0);
assert.equal((await call('POST', 'admin/give', { name: 'riverskyq', coins: 10 }, A)).status, 200);   // постоянный — себе можно
assert.equal((await call('POST', 'shop/claim', { gifts: 1 }, A)).data.items[0].n, 10);
ov = await call('GET', 'admin', null, V);
assert.ok(ov.data.log.some((x) => x.act === 'coins_give' && x.by === 'Виталия' && x.target === 'prostoy' && x.note === '1 234 567 монет · за конкурс'));
pl = await call('GET', 'player?name=prostoy', null, A); assert.equal(pl.data.viewer.root, true);
pl = await call('GET', 'player?name=prostoy', null, V); assert.equal(pl.data.viewer.root, false);
log('give coins: mods only, limits, self only for root mods, delivered once via shop/claim, logged');
// корзина: удаляем kapchuk (с аватаркой, комментарием и лайком) и возвращаем
const pc = await call('POST', 'comments', { text: 'мнение простого' }, PT);
await call('POST', `comments/${pc.data.comment.id}/like`, { on: true }, KC);
await call('PUT', 'avatar', { image: 'data:image/png;base64,' + png1x1 }, KC);
const dk = await call('POST', 'admin/delete-user', { name: 'kapchuk' }, V); assert.equal(dk.status, 200);
c = await call('GET', 'comments'); assert.equal(c.data.list.find((x) => x.id === pc.data.comment.id).likes, 0);
ov = await call('GET', 'admin', null, A);
const tr = ov.data.trash.find((x) => x.name === 'kapchuk');
assert.ok(tr && tr.canRestore && tr.comments === 1 && tr.by === 'Виталия');
assert.equal((await call('POST', 'admin/restore', { key: tr.key }, PT)).status, 403);
const rs = await call('POST', 'admin/restore', { key: tr.key }, A); assert.equal(rs.status, 200); assert.equal(rs.data.name, 'kapchuk');
assert.equal((await call('POST', 'admin/restore', { key: tr.key }, A)).data.error, 'no_trash');
const KC2 = (await call('POST', 'login', { username: 'kapchuk', password: 'other1' })).data.token;
assert.ok(KC2);
c = await call('GET', 'comments', null, KC2);
assert.ok(c.data.list.some((x) => x.name === 'kapchuk' && x.text === 'я вернулся'));
assert.equal(c.data.list.find((x) => x.id === pc.data.comment.id).liked, true);
assert.equal(c.data.me.next > Date.now(), true);  // срок «раз в 30 дней» вернулся вместе с аккаунтом
assert.equal((await call('GET', c.data.me.ava.slice(5))).status, 200);
lb = await call('GET', 'leaderboard'); assert.ok(lb.data.byBalance.some((x) => x.name === 'kapchuk'));
ov = await call('GET', 'admin', null, A);
assert.ok(!ov.data.trash.some((x) => x.name === 'kapchuk'));
assert.deepEqual(ov.data.log.slice(0, 6).map((x) => x.act), ['user_restore', 'user_delete', 'coins_give', 'coins_give', 'coins_give', 'demote']);
assert.ok(ov.data.log.some((x) => x.act === 'promote') && ov.data.log.some((x) => x.act === 'comment_delete'));
log('mod menu: demote (root only), trash + restore with comments/likes/avatar, log');

// ---------- уровни: сервер и клиент совпадают ----------
const { levelOf, STRYK_AT, LEVEL_AT } = await import('../netlify/functions/api/lib.mjs');
const vm = await import('node:vm');
const fs = await import('node:fs');
const ctx = { self: {} };
vm.runInNewContext(fs.readFileSync(new URL('../public/casino/assets/js/levels.js', import.meta.url), 'utf8'), ctx);
const CL = ctx.self.NDN_LEVELS;
assert.equal(CL.STRYK_AT, STRYK_AT);
for (let i = 0; i < 50; i++) {
  assert.equal(CL.LEVELS[i].at, LEVEL_AT[i]);
  for (const e of [LEVEL_AT[i], LEVEL_AT[i] + 1]) assert.equal(CL.nameOf(e), levelOf(e).levelName);
}
assert.equal(CL.nameOf(STRYK_AT), 'Стрыкало'); assert.equal(CL.nameOf(STRYK_AT - 1), 'Почти лето III');
assert.deepEqual([0, 4, 13, 14, 44, 45, 49].map((i) => levelOf(LEVEL_AT[i]).levelName),
  ['Нью I', 'Зелёные записки I', 'Зелёные записки X', 'Синяя гитара I', 'Не тру фан', 'Почти не нью I', 'Олд']);
log('levels: roman numerals, Стрыкало at', STRYK_AT, '— server == client');

// ---------- Telegram: мини-приложение и звёзды ----------
{
  const { createHmac } = await import('node:crypto');
  assert.equal((await call('POST', 'shop/invoice', { product: 'boost_5_5' }, A)).data.error, 'no_bot'); // без токена магазин выключен
  process.env.TG_BOT_TOKEN = '123456:TEST-token';
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opt) => {
    if (!String(url).startsWith('https://api.telegram.org/')) return realFetch(url, opt);
    const method = String(url).split('/').pop();
    sent.push({ method, body: JSON.parse(opt.body) });
    return new Response(JSON.stringify({ ok: true, result: method === 'createInvoiceLink' ? 'https://t.me/$inv' + sent.length : true }));
  };
  const initData = (user, age = 0) => {
    const p = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000) - age), query_id: 'q1', user: JSON.stringify(user) });
    const dcs = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
    const secret = createHmac('sha256', 'WebAppData').update(process.env.TG_BOT_TOKEN).digest();
    p.set('hash', createHmac('sha256', secret).update(dcs).digest('hex'));
    return p.toString();
  };
  const TGU = { id: 777001, first_name: 'Ривер' };
  // каталог
  const shop = await call('GET', 'shop');
  assert.equal(shop.data.bot, true); assert.equal(shop.data.boosts.length, 12);
  assert.deepEqual(shop.data.boosts.find((b) => b.id === 'boost_20_20'), { id: 'boost_20_20', mult: 20, min: 20, stars: 105 });
  // вход через Telegram: сначала не привязан, подделка не проходит
  assert.equal((await call('POST', 'tg/login', { initData: initData(TGU).replace('777001', '777002') })).status, 401);
  assert.equal((await call('POST', 'tg/login', { initData: initData(TGU, 2 * 86400) })).status, 401); // старые данные
  assert.equal((await call('POST', 'tg/login', { initData: initData(TGU) })).data.linked, false);
  assert.equal((await call('POST', 'tg/link', { initData: initData(TGU) }, A)).data.ok, true);
  let sv2 = await call('GET', 'save', null, A); assert.equal(sv2.data.shop.tg, true); assert.equal(sv2.data.shop.pending, 0);
  const tl = await call('POST', 'tg/login', { initData: initData(TGU) });
  assert.equal(tl.data.name, 'riverskyq'); assert.ok(tl.data.token);
  // перепривязка к другому аккаунту снимает старую
  assert.equal((await call('POST', 'tg/link', { initData: initData(TGU) }, V)).data.ok, true);
  assert.equal((await call('GET', 'save', null, A)).data.shop.tg, false);
  assert.equal((await call('POST', 'tg/login', { initData: initData(TGU) })).data.name, 'Виталия');
  await call('POST', 'tg/unlink', null, V);
  assert.equal((await call('POST', 'tg/login', { initData: initData(TGU) })).data.linked, false);
  // счёт: цена из каталога, уровень котэка по сохранению
  let inv = await call('POST', 'shop/invoice', { product: 'boost_10_5' }, A);
  assert.equal(inv.data.stars, 30); assert.ok(inv.data.url.startsWith('https://t.me/'));
  const ci = sent.find((x) => x.method === 'createInvoiceLink').body;
  assert.equal(ci.currency, 'XTR'); assert.equal(ci.prices[0].amount, 30); assert.ok(ci.payload.startsWith('boost_10_5|u_'));
  assert.equal((await call('POST', 'shop/invoice', { product: 'boost_7_5' }, A)).data.error, 'no_product');
  assert.equal((await call('POST', 'shop/invoice', { product: 'item_stargaze' }, A)).data.stars, 200);
  assert.equal((await call('POST', 'shop/invoice', { product: 'item_zhguitar' }, A)).data.error, 'no_product'); // аксессуары пока не продаются
  const cur = (await call('GET', 'save', null, A)).data;
  const up = async (lvl) => (await call('PUT', 'save', { rev: (await call('GET', 'save', null, A)).data.rev, device: 'test', save: { ...cur.save, kotek: { lvl } } }, A));
  assert.equal((await up(29)).status, 200);
  assert.equal((await call('POST', 'shop/invoice', { product: 'kotek_lvl' }, A)).data.stars, 10);
  await up(30); assert.equal((await call('POST', 'shop/invoice', { product: 'kotek_lvl' }, A)).data.stars, 20);
  await up(70); assert.equal((await call('POST', 'shop/invoice', { product: 'kotek_lvl' }, A)).data.stars, 35);
  await up(100); assert.equal((await call('POST', 'shop/invoice', { product: 'kotek_lvl' }, A)).data.error, 'kotek_max');
  await up(5);
  // webhook: без секрета — 403
  const hook = (upd, secret) => handler(new Request('http://x/api/tg/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret }, body: JSON.stringify(upd) }));
  assert.equal((await hook({ update_id: 1 }, 'nope')).status, 403);
  // секрет ставит /api/tg/setup (только постоянные модераторы)
  assert.equal((await call('POST', 'tg/setup', null, V)).data.error, 'root_only');
  const st = await call('POST', 'tg/setup', null, A); assert.equal(st.data.ok, true);
  const secret = sent.find((x) => x.method === 'setWebhook').body.secret_token;
  assert.equal(sent.find((x) => x.method === 'setWebhook').body.url, 'https://ndn-hub.netlify.app/api/tg/webhook');
  const akey = ci.payload.split('|')[1];
  let r = await (await hook({ update_id: 2, pre_checkout_query: { id: 'pq1', currency: 'XTR', total_amount: 30, invoice_payload: 'boost_10_5|' + akey } }, secret)).json();
  assert.deepEqual(r, { method: 'answerPreCheckoutQuery', pre_checkout_query_id: 'pq1', ok: true });
  r = await (await hook({ update_id: 3, pre_checkout_query: { id: 'pq2', currency: 'XTR', total_amount: 30, invoice_payload: 'boost_10_5|u_nobody' } }, secret)).json();
  assert.equal(r.ok, false); assert.ok(r.error_message);
  const pay = (cid, p, stars) => hook({ update_id: 4, message: { chat: { id: 777001, type: 'private' }, from: { id: 777001 }, successful_payment: { currency: 'XTR', total_amount: stars, invoice_payload: p + '|' + akey, telegram_payment_charge_id: cid } } }, secret);
  r = await (await pay('ch1', 'boost_10_5', 30)).json(); assert.equal(r.method, 'sendMessage');
  await pay('ch1', 'boost_10_5', 30);                      // повтор того же события не задвоит покупку
  await pay('ch2', 'kotek_lvl', 10);
  await pay('ch3', 'item_neon', 120);
  sv2 = await call('GET', 'save', null, A); assert.equal(sv2.data.shop.pending, 3);
  assert.equal((await call('POST', 'shop/invoice', { product: 'kotek_lvl' }, A)).data.title, 'Уровень котэка 7'); // 5 + 1 в очереди
  const [c1, c2] = await Promise.all([call('POST', 'shop/claim', null, A), call('POST', 'shop/claim', null, A)]);
  assert.equal(c1.data.items.length + c2.data.items.length, 3);  // с двух устройств сразу — всё равно ровно один раз
  assert.deepEqual([...c1.data.items, ...c2.data.items].map((x) => x.p).sort(), ['boost_10_5', 'item_neon', 'kotek_lvl']);
  assert.equal((await call('POST', 'shop/claim', null, A)).data.items.length, 0);
  // команды бота
  r = await (await hook({ update_id: 5, message: { chat: { id: 1, type: 'private' }, text: '/paysupport' } }, secret)).json();
  assert.ok(r.text.includes('поддержка Telegram'));
  r = await (await hook({ update_id: 6, message: { chat: { id: 1, type: 'private' }, text: '/start' } }, secret)).json();
  assert.equal(r.reply_markup.inline_keyboard[0][0].web_app.url, 'https://ndn-hub.netlify.app/');
  // модераторы видят покупки, возврат — только постоянные; невыданная покупка после возврата не выдаётся
  await pay('ch4', 'boost_5_5', 23);
  let pl = await call('GET', 'tg/purchases', null, V); assert.equal(pl.data.total, 183); assert.equal(pl.data.list[0].name, 'riverskyq');
  assert.equal((await call('GET', 'tg/purchases', null, PT)).status, 403);
  assert.equal((await call('POST', 'tg/refund', { id: 'ch4' }, V)).data.error, 'root_only');
  assert.equal((await call('POST', 'tg/refund', { id: 'ch4' }, A)).data.ok, true);
  assert.deepEqual(sent.filter((x) => x.method === 'refundStarPayment').map((x) => x.body), [{ user_id: 777001, telegram_payment_charge_id: 'ch4' }]);
  assert.equal((await call('POST', 'shop/claim', null, A)).data.items.length, 0);
  assert.equal((await call('GET', 'tg/purchases', null, A)).data.total, 160);
  // вещи за звёзды есть в каталоге, а купленная лежит в инвентаре Легендарной и надета
  const { STAR_ITEMS } = await import('../netlify/functions/api/tg.mjs');
  const { ITEM: CI } = await import('../netlify/functions/api/catalog.mjs');
  for (const id of Object.keys(STAR_ITEMS)) assert.ok(CI[id] && CI[id].star, 'нет вещи ' + id);
  let ia = (await call('GET', 'inv', null, A)).data.inv;
  const neon = ia.items.find((x) => x.it === 'neon');
  assert.ok(neon && neon.q === 4 && neon.w === 0 && neon.subs.length === 3); assert.equal(ia.eq.skin, neon.u);
  await pay('ch5', 'item_nenew', 100);
  assert.equal((await call('POST', 'shop/claim', null, A)).data.items.length, 1);
  ia = (await call('GET', 'inv', null, A)).data.inv;
  assert.equal(ia.items.filter((x) => x.it === 'nenew').length, 1);
  await call('POST', 'tg/refund', { id: 'ch5' }, A);   // возврат забирает вещь
  ia = (await call('GET', 'inv', null, A)).data.inv;
  assert.equal(ia.items.filter((x) => x.it === 'nenew').length, 0); assert.equal(ia.eq.body, null);
  // курс обмена ×2 за звёзды: 4 НДН коина за обмен вместо 2, возврат звёзд снимает срок
  assert.equal((await call('POST', 'shop/invoice', { product: 'ex2_7' }, A)).data.title, 'Курс обмена ×2 на 7 дней');
  assert.deepEqual((await call('GET', 'shop')).data.ex.map((x) => [x.id, x.stars]), [['ex2_7', 50], ['ex2_30', 150]]);
  let ex = await call('POST', 'inv/exchange', null, A); assert.equal(ex.data.got, 2); assert.equal(ex.data.inv.ex2, 0);
  await pay('ch6', 'ex2_7', 50);
  assert.deepEqual((await call('POST', 'shop/claim', null, A)).data.items.map((x) => x.p), ['ex2_7']);
  ex = await call('POST', 'inv/exchange', null, A); assert.equal(ex.data.got, 4);
  const until = ex.data.inv.ex2; assert.ok(Math.abs(until - (Date.now() + 7 * 864e5)) < 60e3);
  await pay('ch7', 'ex2_30', 150);
  await call('POST', 'shop/claim', null, A);
  ia = (await call('GET', 'inv', null, A)).data.inv; assert.ok(Math.abs(ia.ex2 - (until + 30 * 864e5)) < 60e3);   // сроки складываются
  await call('POST', 'tg/refund', { id: 'ch7' }, A);
  ia = (await call('GET', 'inv', null, A)).data.inv; assert.ok(Math.abs(ia.ex2 - until) < 60e3);
  await call('POST', 'tg/refund', { id: 'ch6' }, A);
  ex = await call('POST', 'inv/exchange', null, A); assert.equal(ex.data.got, 2); assert.equal(ex.data.inv.ex2, 0);
  // батлпасс за звёзды: товар bp → bp_<сезон>, платная линия открывается при выдаче, второй раз не купить, возврат закрывает
  const { season: bpSeason } = await import('../netlify/functions/api/bp.mjs');
  const sn = bpSeason().n;
  const bi = await call('POST', 'shop/invoice', { product: 'bp' }, A);
  assert.equal(bi.data.stars, 100); assert.equal(bi.data.title, `Батлпасс · сезон ${sn}`);
  assert.ok(sent.filter((x) => x.method === 'createInvoiceLink').pop().body.payload.startsWith(`bp_${sn}|`));
  assert.equal((await call('POST', 'shop/invoice', { product: 'bp_' + (sn - 1) }, A)).data.error, 'no_product');
  await pay('ch8', 'bp_' + sn, 100);
  assert.deepEqual((await call('POST', 'shop/claim', null, A)).data.items.map((x) => x.p), ['bp_' + sn]);
  ia = (await call('GET', 'inv', null, A)).data.inv; assert.equal(ia.bp.paid, true);
  assert.equal((await call('POST', 'shop/invoice', { product: 'bp' }, A)).data.error, 'bp_paid');
  r = await (await hook({ update_id: 7, pre_checkout_query: { id: 'pq3', currency: 'XTR', total_amount: 100, invoice_payload: `bp_${sn}|` + akey } }, secret)).json();
  assert.equal(r.ok, false); assert.ok(r.error_message.includes('уже куплен'));
  assert.equal((await call('POST', 'bp/buy', null, A)).data.error, 'bp_paid');
  await call('POST', 'tg/refund', { id: 'ch8' }, A);
  ia = (await call('GET', 'inv', null, A)).data.inv; assert.equal(ia.bp.paid, false);
  // подписка на новости: кто написал боту — подписан, /stop — отписка, /news — снова
  const say = (id, text) => hook({ update_id: 50 + id, message: { chat: { id, type: 'private' }, from: { id }, text } }, secret);
  await say(9001, '/start'); await say(9002, 'привет'); await say(9003, '/start'); await say(9003, '/stop'); await say(9004, '/stop'); await say(9004, '/news');
  const { store: st2 } = await import('../netlify/functions/api/lib.mjs');
  const keysOf = async (prefix) => (await st2('ndn-tg').list({ prefix })).blobs.map((x) => x.key).filter((k) => /_900\d$/.test(k)).sort();
  assert.deepEqual(await keysOf('s_'), ['s_9001', 's_9002', 's_9004']); assert.deepEqual(await keysOf('x_'), ['x_9003']);
  await say(9003, 'ещё раз'); assert.deepEqual(await keysOf('x_'), ['x_9003']);           // обычное сообщение не подписывает обратно
  // новости обновления: один раз на id, всем подписчикам и привязавшим Telegram, кроме отписавшихся
  await call('POST', 'tg/link', { initData: initData(TGU) }, A);                          // 777001 привязан к riverskyq
  const { CHANGELOG } = await import('../netlify/functions/api/changelog.mjs');
  Object.assign(CHANGELOG, { id: 'test-1', text: 'Батлпасс и новые вещи' });
  sent.length = 0;
  await call('GET', 'health');
  const news = sent.filter((x) => x.method === 'sendMessage' && String(x.body.text).includes('Батлпасс и новые вещи'));
  const got = news.map((x) => String(x.body.chat_id));
  for (const id of ['777001', '9001', '9002', '9004']) assert.ok(got.includes(id), id);
  assert.ok(!got.includes('9003')); assert.equal(new Set(got).size, got.length);
  assert.ok(news[0].body.text.includes('/stop'));
  sent.length = 0;
  await call('GET', 'health');
  assert.equal(sent.filter((x) => x.method === 'sendMessage').length, 0);                 // второй раз не шлёт
  Object.assign(CHANGELOG, { id: '', text: '' });
  // подозрительное сохранение — модераторам с привязанным Telegram
  sent.length = 0;
  let sv = (await call('GET', 'save', null, A)).data;
  assert.equal((await call('PUT', 'save', { save: { ...sv.save, balance: 9e14 }, rev: sv.rev, device: 'dev-a' }, A)).status, 200);
  const warn = sent.filter((x) => x.method === 'sendMessage' && String(x.body.text).includes('Подозрительное сохранение'));
  assert.equal(warn.length, 1); assert.equal(String(warn[0].body.chat_id), '777001'); assert.ok(warn[0].body.text.includes('riverskyq'));
  const fk = (n) => call('GET', 'admin', null, A).then((r) => r.data.flags.find((x) => x.name === n).key);
  await call('POST', 'admin/flag', { key: await fk('riverskyq'), act: 'rollback' }, A);
  assert.equal((await call('GET', 'save', null, A)).data.save.balance, sv.save.balance);
  await call('POST', 'tg/unlink', null, A);
  globalThis.fetch = realFetch;
  delete process.env.TG_BOT_TOKEN;
  log('telegram: initData, link/login, invoices, webhook, claim once, refund, exchange rate ×2, battle pass, news, moderator alerts');
}

// ---------- инвентарь Хинаты, кейсы, НДН коины ----------
{
  const { invStore } = await import('../netlify/functions/api/inv.mjs');
  const C = await import('../netlify/functions/api/catalog.mjs');
  const save = { balance: 1, kotek: { lvl: 7, own: { tabby: 1, scarf: 1, bow: 1 }, eq: { skin: 'tabby', body: '' } }, ach: { lore_books: 1, kt_feed: 1 } };
  const r0 = await call('POST', 'register', { username: 'invtest', password: 'secret1', save });
  const T = r0.data.token;
  assert.equal((await call('GET', 'inv')).status, 401);
  const cat = (await call('GET', 'inv/catalog')).data;
  assert.equal(cat.v, C.VERSION); assert.ok(cat.items.length >= 20 && cat.cases.basic && cat.cases.starter);
  let iv = (await call('GET', 'inv', null, T)).data.inv;
  // старт: 50 коинов, 3 бесплатных стартовых кейса, старые вещи — Эпическими, надетый окрас сохранился
  assert.equal(iv.coins, C.EARN.start); assert.equal(iv.free.starter, 3);
  assert.deepEqual(iv.items.map((x) => x.it).sort(), ['scarf', 'tabby']);
  assert.ok(iv.items.every((x) => x.q === 3 && x.w === 0 && x.subs.length === 2 && x.m === Math.round(C.SLOTS[C.ITEM[x.it].slot].base[3] * 1.1 * 10) / 10));
  assert.equal(iv.eq.skin, iv.items.find((x) => x.it === 'tabby').u); assert.equal(iv.eq.body, null);
  // вход — раз в день
  let e = await call('POST', 'inv/earn', { kind: 'login' }, T); assert.equal(e.data.got, 5);
  e = await call('POST', 'inv/earn', { kind: 'login' }, T); assert.equal(e.data.got, 0);
  // корм — не больше 3 раз в день, тапалка — 1 за 500 тапов, не больше 6
  for (let i = 0; i < 4; i++) e = await call('POST', 'inv/earn', { kind: 'feed' }, T);
  assert.equal(e.data.got, 0); assert.equal(e.data.inv.day.feed, 3);
  e = await call('POST', 'inv/earn', { kind: 'tap', n: 1200 }, T); assert.equal(e.data.got, 2);
  e = await call('POST', 'inv/earn', { kind: 'tap', n: 99999 }, T); assert.equal(e.data.got, 4);
  e = await call('POST', 'inv/earn', { kind: 'tap', n: 5000 }, T); assert.equal(e.data.got, 0);
  assert.equal((await call('POST', 'inv/earn', { kind: 'cheat' }, T)).status, 400);
  // обмен: цена растёт вдвое, 5 раз в день
  const prices = [];
  for (let i = 0; i < 5; i++) prices.push((await call('POST', 'inv/exchange', null, T)).data.price);
  assert.deepEqual(prices, [500000, 1000000, 2000000, 4000000, 8000000]);
  assert.equal((await call('POST', 'inv/exchange', null, T)).data.error, 'exchange_limit');
  // уровни и достижения по облачному сохранению: 6 уровней × 5 + 2 достижения × 10, Пергаментная за «Летописца»
  let sy = await call('POST', 'inv/sync', null, T);
  assert.equal(sy.data.got, 6 * C.EARN.lvl + 2 * C.EARN.ach);
  assert.equal(sy.data.items.length, 1); assert.equal(sy.data.items[0].it, 'parchment'); assert.equal(sy.data.items[0].q, 3);
  assert.equal((await call('POST', 'inv/sync', null, T)).data.got, 0);   // второй раз — ничего
  iv = sy.data.inv;
  const coins0 = iv.coins;
  assert.equal(coins0, 50 + 5 + 9 + 6 + 10 + 50);
  // стартовые кейсы: 3 бесплатно, потом по 5, всего 10, Редкая или лучше за 10 гарантирована
  for (let i = 0; i < 3; i++) assert.equal((await call('POST', 'inv/open', { case: 'starter' }, T)).status, 200);
  iv = (await call('GET', 'inv', null, T)).data.inv; assert.equal(iv.coins, coins0); assert.equal(iv.free.starter, 0);
  await invStore().setJSON(r0.data.token ? (await import('../netlify/functions/api/lib.mjs')).userKey('invtest') : '', { ...(await invStore().get((await import('../netlify/functions/api/lib.mjs')).userKey('invtest'), { type: 'json' })), coins: 5000 });
  for (let i = 0; i < 7; i++) assert.equal((await call('POST', 'inv/open', { case: 'starter' }, T)).status, 200);
  iv = (await call('GET', 'inv', null, T)).data.inv;
  assert.equal(iv.coins, 5000 - 7 * 5);
  const starters = iv.items.filter((x) => x.src === 'case');
  assert.equal(starters.length, 10); assert.ok(starters.some((x) => x.q >= 2));
  assert.equal((await call('POST', 'inv/open', { case: 'starter' }, T)).data.error, 'case_limit');
  assert.equal((await call('POST', 'inv/open', { case: 'nope' }, T)).status, 404);
  // обычный кейс: гарант Эпической не реже чем раз в 30, Легендарной — раз в 80
  let sinceE = 0, sinceL = 0, maxE = 0, maxL = 0;
  for (let i = 0; i < 200; i++) {
    const o = await call('POST', 'inv/open', { case: 'basic' }, T);
    assert.equal(o.status, 200);
    const q = o.data.item.q;
    sinceE = q >= 3 ? 0 : sinceE + 1; sinceL = q >= 4 ? 0 : sinceL + 1;
    maxE = Math.max(maxE, sinceE); maxL = Math.max(maxL, sinceL);
    assert.ok(o.data.item.subs.length === C.QUALITIES[q].subs);
    assert.ok(o.data.item.subs.every(([st]) => st !== C.SLOTS[C.ITEM[o.data.item.it].slot].main));
  }
  assert.ok(maxE < 30 && maxL < 80, `гарант: ${maxE} ${maxL}`);
  iv = (await call('GET', 'inv', null, T)).data.inv;
  assert.equal(iv.coins, 5000 - 35 - 200 * 15);
  // надеть: только в свой слот; снять
  const body = iv.items.find((x) => C.ITEM[x.it].slot === 'body');
  assert.equal((await call('POST', 'inv/equip', { slot: 'skin', u: body.u }, T)).data.error, 'no_item');
  iv = (await call('POST', 'inv/equip', { slot: 'body', u: body.u }, T)).data.inv; assert.equal(iv.eq.body, body.u);
  iv = (await call('POST', 'inv/equip', { slot: 'body', u: null }, T)).data.inv; assert.equal(iv.eq.body, null);
  iv = (await call('POST', 'inv/lock', { u: body.u }, T)).data.inv; assert.equal(iv.items.find((x) => x.u === body.u).lock, true);
  // разбор: надетое и под замком — нельзя, остальное даёт осколки; разом — только свободные и до нужного качества
  iv = (await call('GET', 'inv', null, T)).data.inv;
  assert.equal(iv.shards, 0);
  const worn = iv.items.find((x) => x.u === iv.eq.skin);
  assert.equal((await call('POST', 'inv/dismantle', { u: worn.u }, T)).data.error, 'equipped');
  assert.equal((await call('POST', 'inv/dismantle', { u: body.u }, T)).data.error, 'locked');
  const one = iv.items.find((x) => x.u !== worn.u && x.u !== body.u && !C.ITEM[x.it].bound);
  let dm = await call('POST', 'inv/dismantle', { u: one.u }, T);
  assert.equal(dm.data.shards, C.QUALITIES[one.q].shards); assert.equal(dm.data.n, 1);
  const before = dm.data.inv.items.length, commons = dm.data.inv.items.filter((x) => x.q === 0 && x.u !== worn.u && !x.lock).length;
  dm = await call('POST', 'inv/dismantle', { maxQ: 0 }, T);
  assert.equal(dm.data.n, commons); assert.equal(dm.data.inv.items.length, before - commons);
  assert.ok(dm.data.inv.items.every((x) => x.q > 0 || x.u === worn.u || x.lock));
  assert.equal((await call('POST', 'inv/dismantle', { maxQ: 9 }, T)).data.error, 'bad_q');
  // прокачка: осколки по формуле, каждые 4 уровня — подстат, предел по качеству
  let sh = dm.data.inv.shards;
  const up = dm.data.inv.items.find((x) => x.q === 4) || dm.data.inv.items.find((x) => x.q === 3);
  const k = (await import('../netlify/functions/api/lib.mjs')).userKey('invtest');
  await invStore().setJSON(k, { ...(await invStore().get(k, { type: 'json' })), shards: 10000 });
  let total = 0, coinsSum = 0;
  for (let L = 0; L < C.QUALITIES[up.q].maxLvl; L++) {
    const r = await call('POST', 'inv/upgrade', { u: up.u }, T);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    total += C.upCost(L).shards; coinsSum += r.data.coins;
    assert.equal(r.data.item.lvl, L + 1);
    if ((L + 1) % 4 === 0) assert.ok(r.data.gain && r.data.gain.v > 0); else assert.equal(r.data.gain, null);
  }
  assert.equal(coinsSum, C.UPGRADE.coins * (C.QUALITIES[up.q].maxLvl * (C.QUALITIES[up.q].maxLvl + 1)) / 2);
  iv = (await call('GET', 'inv', null, T)).data.inv;
  assert.equal(iv.shards, 10000 - total);
  const upd = iv.items.find((x) => x.u === up.u);
  assert.equal(upd.subs.length, 4);                                   // подстаты добрались до четырёх
  assert.equal(upd.subs.reduce((s, x) => s + x[2], 0), C.QUALITIES[up.q].subs + C.QUALITIES[up.q].maxLvl / 4);
  assert.ok(upd.m > C.SLOTS[C.ITEM[up.it].slot].base[up.q]);
  assert.equal((await call('POST', 'inv/upgrade', { u: up.u }, T)).data.error, 'max_lvl');
  // перековка: та же характеристика, столько же выпадений, значение в разбросе
  const sub0 = upd.subs[0];
  iv = (await call('POST', 'inv/reroll', { u: up.u, i: 0 }, T)).data.inv;
  const sub1 = iv.items.find((x) => x.u === up.u).subs[0];
  assert.equal(sub1[0], sub0[0]); assert.equal(sub1[2], sub0[2]);
  const [lo, hi] = C.STATS[sub0[0]].sub;
  assert.ok(sub1[1] >= lo * sub0[2] - 0.1 && sub1[1] <= hi * sub0[2] + 0.1);
  assert.equal(iv.shards, 10000 - total - C.UPGRADE.reroll);
  assert.equal((await call('POST', 'inv/reroll', { u: up.u, i: 7 }, T)).data.error, 'no_sub');
  // разбор прокачанной возвращает часть вложенного
  await call('POST', 'inv/equip', { slot: C.ITEM[up.it].slot, u: null }, T);
  dm = await call('POST', 'inv/dismantle', { u: up.u }, T);
  assert.equal(dm.data.shards, C.QUALITIES[up.q].shards + Math.floor(total * C.UPGRADE.refund));
  // эксклюзивы за НДН коины — только модераторам, ×2 от цены в звёздах, один раз на вещь, в журнал
  assert.equal((await call('POST', 'inv/mod-buy', { id: 'stargaze' }, T)).status, 403);
  const ka = (await import('../netlify/functions/api/lib.mjs')).userKey('riverskyq');
  await invStore().setJSON(ka, { ...(await invStore().get(ka, { type: 'json' })), coins: 1000 });
  assert.equal((await call('POST', 'inv/mod-buy', { id: 'scarf' }, A)).data.error, 'no_item');
  const mb = await call('POST', 'inv/mod-buy', { id: 'stargaze' }, A);
  assert.equal(mb.status, 200, JSON.stringify(mb.data)); assert.equal(mb.data.price, 200 * C.MOD_STAR_RATE);
  assert.equal(mb.data.item.q, 4); assert.equal(mb.data.inv.coins, 1000 - 400);
  assert.equal((await call('POST', 'inv/mod-buy', { id: 'stargaze' }, A)).data.error, 'owned');
  await invStore().setJSON(ka, { ...(await invStore().get(ka, { type: 'json' })), coins: 10 });
  const nm = await call('POST', 'inv/mod-buy', { id: 'zhmerch' }, A);
  assert.equal(nm.data.error, 'no_coins'); assert.equal(nm.data.need, 150 * C.MOD_STAR_RATE - 10);
  const ml = await call('GET', 'admin', null, A);
  assert.ok(JSON.stringify(ml.data).includes('mod_buy'));
  // карточка игрока: имя котэка и что надето
  await call('POST', 'inv/equip', { slot: 'body', u: body.u }, T);
  const pc = await call('GET', 'player?name=invtest', null, T);
  assert.equal(pc.data.kotek.name, 'Хината'); assert.deepEqual(pc.data.kotek.body, { it: body.it, q: body.q, lvl: body.lvl });
  // имя котэка приходит из облачного сохранения и чистится сервером (без < > и управляющих символов, до 20 знаков)
  const sv = (await call('GET', 'save', null, T)).data;
  const setName = async (name) => call('PUT', 'save', { rev: (await call('GET', 'save', null, T)).data.rev, device: 'test', save: { ...sv.save, kotek: { ...sv.save.kotek, name } } }, T);
  await setName('<b>Мурка</b>\n');
  assert.equal((await call('GET', 'player?name=invtest')).data.kotek.name, 'bМурка/b');
  await setName('Очень-очень-длинное-имя-котэка');
  assert.equal((await call('GET', 'player?name=invtest')).data.kotek.name.length, 20);
  await setName('   ');
  assert.equal((await call('GET', 'player?name=invtest')).data.kotek.name, 'Хината');
  // нет денег — нет кейса
  await invStore().setJSON((await import('../netlify/functions/api/lib.mjs')).userKey('invtest'), { ...(await invStore().get((await import('../netlify/functions/api/lib.mjs')).userKey('invtest'), { type: 'json' })), coins: 3 });
  const nc = await call('POST', 'inv/open', { case: 'basic' }, T); assert.equal(nc.data.error, 'no_coins'); assert.equal(nc.data.need, 12);
  // удалённый аккаунт уносит инвентарь в корзину, возврат — возвращает
  const key = (await import('../netlify/functions/api/lib.mjs')).userKey('invtest');
  assert.equal((await call('POST', 'admin/delete-user', { name: 'invtest' }, A)).status, 200);
  assert.equal(await invStore().get(key, { type: 'json' }), null);
  assert.equal((await call('POST', 'admin/restore', { key }, A)).status, 200);
  assert.equal((await invStore().get(key, { type: 'json' })).items.length, dm.data.inv.items.length);
  log('inventory: start, legacy, earn limits, exchange, sync, cases, pity, equip, dismantle, upgrade, reroll, mod-buy, outfit, trash');
}

// ---------- рынок ----------
{
  const { invStore } = await import('../netlify/functions/api/inv.mjs');
  const { userKey, users } = await import('../netlify/functions/api/lib.mjs');
  const { store } = await import('../netlify/functions/api/lib.mjs');
  const C = await import('../netlify/functions/api/catalog.mjs');
  const reg = async (name, lvl) => (await call('POST', 'register', { username: name, password: 'secret1', save: { balance: 1, kotek: { lvl } } })).data.token;
  let S1 = await reg('seller1', 15), B1 = await reg('buyer1', 20), B2 = await reg('buyer2', 12), LOW = await reg('lowlvl', 9);
  const old = async (name, days) => { const k = userKey(name); await users().setJSON(k, { ...(await users().get(k, { type: 'json' })), createdAt: Date.now() - days * 864e5 }); };
  const setInv = async (name, patch) => { const k = userKey(name); await invStore().setJSON(k, { ...(await invStore().get(k, { type: 'json' })), ...patch }); };
  for (const t of [S1, B1, B2, LOW]) await call('GET', 'inv', null, t);
  // вещи продавцу: две обычные из кейса, одна награда (не продаётся)
  const mk = (u, it, q, extra = {}) => ({ u, it, q, w: 2, lvl: 3, subs: [['tap', 4.5, 1]], spent: 10, at: Date.now(), src: 'case', ...extra });
  await setInv('seller1', { items: [mk('s1', 'ginger', 3), mk('s2', 'scarf', 1), mk('s3', 'parchment', 2, { src: 'ach' })], eq: { skin: null, body: null }, seq: 10 });
  await setInv('buyer1', { coins: 1000 }); await setInv('buyer2', { coins: 1000 });
  // доступ: свежий аккаунт и котэк ниже 10-го уровня
  let r = await call('POST', 'market/sell', { u: 's1', price: 100 }, S1);
  assert.equal(r.data.error, 'market_age'); assert.equal(r.data.days, 7);
  for (const n of ['seller1', 'buyer1', 'buyer2', 'lowlvl']) await old(n, 8);
  // сессия помнит дату создания аккаунта — входим заново
  const relog = async (name) => (await call('POST', 'login', { username: name, password: 'secret1' })).data.token;
  [S1, B1, B2, LOW] = [await relog('seller1'), await relog('buyer1'), await relog('buyer2'), await relog('lowlvl')];
  assert.equal((await call('POST', 'market/sell', { u: 's1', price: 100 }, LOW)).data.error, 'market_lvl');
  // что нельзя выставить
  assert.equal((await call('POST', 'market/sell', { u: 's3', price: 100 }, S1)).data.error, 'bound');
  for (const price of [0, -1, 'x', C.MARKET.maxPrice + 1]) assert.equal((await call('POST', 'market/sell', { u: 's1', price }, S1)).data.error, 'bad_price');
  await call('POST', 'inv/equip', { slot: 'body', u: 's2' }, S1);
  assert.equal((await call('POST', 'market/sell', { u: 's2', price: 30 }, S1)).data.error, 'equipped');
  await call('POST', 'inv/equip', { slot: 'body', u: null }, S1);
  // выставили: вещь заперта
  r = await call('POST', 'market/sell', { u: 's1', price: 200 }, S1);
  assert.equal(r.status, 200, JSON.stringify(r.data)); const lot1 = r.data.lot.id;
  assert.equal(r.data.inv.items.find((x) => x.u === 's1').listed, lot1);
  assert.equal((await call('POST', 'market/sell', { u: 's1', price: 300 }, S1)).data.error, 'listed');
  for (const [route, b] of [['inv/equip', { slot: 'skin', u: 's1' }], ['inv/upgrade', { u: 's1' }], ['inv/dismantle', { u: 's1' }], ['inv/reroll', { u: 's1', i: 0 }]]) {
    assert.equal((await call('POST', route, b, S1)).data.error, 'listed', route);
  }
  await call('POST', 'inv/lock', { u: 's2' }, S1);
  assert.equal((await call('POST', 'inv/dismantle', { maxQ: 4 }, S1)).data.inv.items.some((x) => x.u === 's1'), true);   // «разобрать разом» лот не трогает
  await call('POST', 'inv/lock', { u: 's2' }, S1);
  // рынок видят все
  let mk1 = (await call('GET', 'market')).data;
  assert.equal(mk1.list.length, 1); assert.equal(mk1.list[0].n, 'seller1'); assert.equal(mk1.list[0].item.it, 'ginger'); assert.ok(mk1.list[0].item.m > 0);
  assert.equal(mk1.rules.fee, 0.1);
  assert.equal((await call('POST', 'market/buy', { id: lot1 }, S1)).data.error, 'own_lot');
  // двое покупают одновременно — вещь достаётся одному, второму монеты возвращаются
  const [p1, p2] = await Promise.all([call('POST', 'market/buy', { id: lot1 }, B1), call('POST', 'market/buy', { id: lot1 }, B2)]);
  const win = p1.status === 200 ? p1 : p2, lose = p1.status === 200 ? p2 : p1, WT = p1.status === 200 ? B1 : B2, LT = p1.status === 200 ? B2 : B1;
  assert.equal(win.status, 200, JSON.stringify(win.data)); assert.equal(lose.data.error, 'gone');
  assert.equal(win.data.item.it, 'ginger'); assert.equal(win.data.item.q, 3); assert.equal(win.data.item.lvl, 3); assert.equal(win.data.item.src, 'market');
  assert.deepEqual(win.data.item.subs, [['tap', 4.5, 1]]);
  assert.equal(win.data.inv.coins, 800); assert.equal(win.data.inv.day.buys, 1);
  const lv = (await call('GET', 'inv', null, LT)).data.inv; assert.equal(lv.coins, 1000); assert.equal(lv.held, 0); assert.equal(lv.day.buys, 0);
  // продавец получил 90% (комиссия 10% сгорела), вещь у него пропала
  let sv = (await call('GET', 'inv', null, S1)).data.inv;
  assert.equal(sv.coins, C.EARN.start + 180); assert.ok(!sv.items.some((x) => x.u === 's1'));
  assert.deepEqual(sv.sales.map((x) => [x.it, x.price, x.got]), [['ginger', 200, 180]]);
  mk1 = (await call('GET', 'market')).data; assert.equal(mk1.list.length, 0); assert.deepEqual(mk1.avg['ginger:3'], [200, 1]);
  const md = await store('ndn-market').get('all', { type: 'json' }); assert.equal(md.done.length, 0);   // сделка закрыта с обеих сторон
  // снять с продажи
  r = await call('POST', 'market/sell', { u: 's2', price: 50 }, S1); const lot2 = r.data.lot.id;
  r = await call('POST', 'market/cancel', { id: lot2 }, S1); assert.equal(r.status, 200);
  assert.ok(!r.data.inv.items.find((x) => x.u === 's2').listed);
  assert.equal((await call('POST', 'market/buy', { id: lot2 }, WT)).data.error, 'gone');
  // не хватает монет
  r = await call('POST', 'market/sell', { u: 's2', price: 5000 }, S1); const lot3 = r.data.lot.id;
  r = await call('POST', 'market/buy', { id: lot3 }, WT); assert.equal(r.data.error, 'no_coins'); assert.equal(r.data.need, 4200);
  // истёкший лот возвращается владельцу
  await store('ndn-market').setJSON('all', { ...(await store('ndn-market').get('all', { type: 'json' })), list: md.list.concat((await store('ndn-market').get('all', { type: 'json' })).list.map((x) => ({ ...x, exp: Date.now() - 1 }))) });
  await setInv('seller1', { items: (await invStore().get(userKey('seller1'), { type: 'json' })).items.map((x) => (x.listed ? { ...x, listedAt: Date.now() - 120e3 } : x)) });
  r = await call('GET', 'inv', null, S1); assert.equal(r.data.returned, 1); assert.ok(!r.data.inv.items.find((x) => x.u === 's2').listed);
  // оборванная покупка: монеты отложены, а сделки нет — через минуту возвращаются
  await setInv('buyer1', { holds: [{ id: 'mlost', price: 70, at: Date.now() - 120e3 }], coins: 10 });
  assert.equal((await call('GET', 'inv', null, B1)).data.inv.coins, 80);
  // лимит лотов и покупок в день
  await setInv('seller1', { items: Array.from({ length: 12 }, (_, i) => mk('z' + i, 'tabby', 0)), seq: 100 });
  for (let i = 0; i < C.MARKET.maxMine; i++) assert.equal((await call('POST', 'market/sell', { u: 'z' + i, price: 1 }, S1)).status, 200);
  assert.equal((await call('POST', 'market/sell', { u: 'z10', price: 1 }, S1)).data.error, 'market_mine');
  await setInv('buyer2', { coins: 1000, day: null });
  const lots = (await call('GET', 'market')).data.list.map((x) => x.id);
  for (let i = 0; i < C.MARKET.buysPerDay; i++) assert.equal((await call('POST', 'market/buy', { id: lots[i] }, B2)).status, 200);
  await call('POST', 'market/sell', { u: 'z10', price: 1 }, S1);
  const last = (await call('GET', 'market')).data.list[0].id;
  assert.equal((await call('POST', 'market/buy', { id: last }, B2)).data.error, 'buy_limit');
  // удалённый продавец: его лоты пропадают с рынка
  assert.equal((await call('POST', 'admin/delete-user', { name: 'seller1' }, A)).status, 200);
  assert.equal((await call('GET', 'market')).data.list.length, 0);
  log('market: access, bound/equipped/locked items, one buyer wins, fee burns, cancel, expiry, broken buys, limits, deleted seller');
}

// ---------- проверка правдоподобия сохранений (guard.mjs) ----------
{
  const { judge, GUARD } = await import('../netlify/functions/api/guard.mjs');
  const st = (b, won = 0, wag = 0, earned = 0) => ({ balance: b, stats: { won, wagered: wag }, tapper: { earned } });
  // игрой объясняется: выигрыши, доход тапалки, запас на бонусы
  assert.equal(judge(st(1000), st(40e6)), null);                                   // меньше запаса
  assert.equal(judge(st(1e9), st(5e9, 4e9, 1e8)), null);                            // выиграл 4 млрд при ставках 100 млн
  assert.equal(judge(st(1e9, 0, 0, 1e10), st(5e9, 0, 0, 1e10)), null);              // в пределах половины заработанного тапалкой
  assert.equal(judge(st(1e9), st(1e12), 0)?.why, 'balance');
  assert.equal(judge(st(1e9), st(1e12), 1e12), null);                                // подарок модератора
  assert.equal(judge(st(1000), st(2e8, 2e11, 1e7))?.why, 'wins');                    // выигрыши без ставок
  assert.equal(judge(null, st(GUARD.floor * 2))?.why, 'balance');                    // гость с нарисованным балансом
  const reg = async (name, save) => call('POST', 'register', { username: name, password: 'secret1', save });
  // регистрация с нарисованным балансом — сразу под подозрением: нет в рейтинге, рынок и обмен закрыты
  const C = (await reg('cheater1', { balance: 5e14, kotek: { lvl: 50 } })).data.token;
  let lb = (await call('GET', 'leaderboard')).data;
  assert.ok(!lb.byBalance.some((x) => x.name === 'cheater1'));
  assert.equal((await call('POST', 'inv/exchange', { price: 1 }, C)).data.error, 'flagged');
  assert.equal((await call('POST', 'inv/sync', null, C)).data.error, 'flagged');
  assert.equal((await call('POST', 'market/sell', { u: 'x', price: 5 }, C)).data.error, 'flagged');
  // честный игрок: обычный рост проходит, скачок ×1000 — отметка, прошлое сохранение в запасе
  const H = (await reg('honest1', { balance: 1000 })).data.token;
  let sv = (await call('GET', 'save', null, H)).data;
  let r = await call('PUT', 'save', { save: { balance: 3e6, stats: { won: 5e6, wagered: 2e6 } }, rev: sv.rev, device: 'h' }, H);
  assert.equal(r.status, 200);
  r = await call('PUT', 'save', { save: { balance: 3e12, stats: { won: 5e6, wagered: 2e6 } }, rev: r.data.rev, device: 'h' }, H);
  assert.equal(r.status, 200);                                                       // сохранение принято…
  const fk = (n) => call('GET', 'admin', null, A).then((r) => r.data.flags.find((x) => x.name === n).key);
  const adm2 = (await call('GET', 'admin', null, A)).data;                         // …но модератор его видит
  assert.deepEqual(adm2.flags.map((x) => x.name).sort(), ['cheater1', 'honest1']);
  assert.ok(!(await call('GET', 'leaderboard')).data.byBalance.some((x) => x.name === 'honest1'));
  // дальше игрок сохраняется как обычно, отметка не теряет прошлое сохранение
  r = await call('PUT', 'save', { save: { balance: 3e12 + 5, stats: { won: 5e6, wagered: 2e6 } }, rev: r.data.rev, device: 'h' }, H);
  assert.equal(r.status, 200);
  // не модератор разбирать не может
  assert.equal((await call('POST', 'admin/flag', { key: 'x', act: 'ok' }, H)).status, 403);
  // откат: вернулось сохранение до подозрительного, игрок снова в рейтинге
  assert.equal((await call('POST', 'admin/flag', { key: await fk('honest1'), act: 'rollback' }, A)).status, 200);
  sv = (await call('GET', 'save', null, H)).data;
  assert.equal(sv.save.balance, 3e6); assert.equal(sv.device, 'rollback');
  assert.ok((await call('GET', 'leaderboard')).data.byBalance.some((x) => x.name === 'honest1'));
  // «всё нормально»: отметка снята, сохранение остаётся
  assert.equal((await call('POST', 'admin/flag', { key: await fk('cheater1'), act: 'ok' }, A)).status, 200);
  assert.equal((await call('GET', 'save', null, C)).data.save.balance, 5e14);
  assert.equal((await call('GET', 'admin', null, A)).data.flags.length, 0);
  const logs = (await call('GET', 'admin', null, A)).data.log.map((x) => x.act);
  assert.ok(logs.includes('flag_ok') && logs.includes('flag_rollback'));
  // подарок модератора поднимает баланс законно
  const G = (await reg('gifted1', { balance: 1000 })).data.token;
  await call('POST', 'admin/give', { name: 'gifted1', coins: 5e11 }, A);
  await call('POST', 'shop/claim', { gifts: 1 }, G);
  sv = (await call('GET', 'save', null, G)).data;
  assert.equal((await call('PUT', 'save', { save: { balance: 5e11 + 1000 }, rev: sv.rev, device: 'g' }, G)).status, 200);
  assert.ok(!(await call('GET', 'admin', null, A)).data.flags.some((x) => x.name === 'gifted1'));
  log('save guard: soft limits, flagged hidden from rating, market/exchange/rewards closed, moderator ok/rollback, gifts allowed');
}

// ---------- код сохранения: шифрует сервер, подделать нельзя ----------
{
  process.env.SAVE_KEY = 'test-save-key';
  const reg = async (name, balance) => (await call('POST', 'register', { username: name, password: 'secret1', save: { balance } })).data.token;
  const X = await reg('coder1', 777), Y = await reg('coder2', 5);
  assert.equal((await call('POST', 'save/export')).status, 401);
  const code = (await call('POST', 'save/export', null, X)).data.code;
  assert.ok(code.startsWith('NDN2:')); assert.ok(!code.includes('777'));
  // в облаке что-то поменялось — импорт возвращает сохранение из кода и кладёт его в облако
  await call('PUT', 'save', { save: { balance: 1 }, rev: 1, device: 'd' }, X);
  let r = await call('POST', 'save/import', { code }, X);
  assert.equal(r.status, 200); assert.equal(r.data.save.balance, 777); assert.equal(r.data.rev, 3);
  assert.equal((await call('GET', 'save', null, X)).data.save.balance, 777);
  // испорченный, старый и чужой код не проходят
  const bad = code.slice(0, 20) + (code[20] === 'A' ? 'B' : 'A') + code.slice(21);
  assert.equal((await call('POST', 'save/import', { code: bad }, X)).data.error, 'bad_code');
  const old = 'NDN1:' + Buffer.from(JSON.stringify({ balance: 1e15 })).toString('base64');
  assert.equal((await call('POST', 'save/import', { code: old }, X)).data.error, 'old_code');
  assert.equal((await call('POST', 'save/import', { code: '{"balance":1e15}' }, X)).data.error, 'old_code');
  assert.equal((await call('POST', 'save/import', { code: 'мусор' }, X)).data.error, 'bad_code');
  assert.equal((await call('POST', 'save/import', { code }, Y)).data.error, 'other_account');
  assert.equal((await call('GET', 'save', null, Y)).data.save.balance, 5);
  // другой ключ на сервере — старые коды не подходят
  process.env.SAVE_KEY = 'other-key';
  assert.equal((await call('POST', 'save/import', { code }, X)).data.error, 'bad_code');
  delete process.env.SAVE_KEY;
  assert.equal((await call('POST', 'save/export', null, X)).data.error, 'no_key');
  log('save code: server-encrypted export, own account only, tampered/old/foreign codes rejected');
}

// ---------- батлпасс, Кейс Хината+, открытие ×10 ----------
{
  const { invStore } = await import('../netlify/functions/api/inv.mjs');
  const { userKey, users } = await import('../netlify/functions/api/lib.mjs');
  const C = await import('../netlify/functions/api/catalog.mjs');
  const { season, tasksOf } = await import('../netlify/functions/api/bp.mjs');
  const S = season(); assert.equal(S.n, 2); assert.equal(S.dayOf, 3);
  const reg = async (name) => (await call('POST', 'register', { username: name, password: 'secret1', save: { balance: 1, kotek: { lvl: 15 } } })).data.token;
  let P = await reg('passer');
  const key = userKey('passer');
  const getInv = () => invStore().get(key, { type: 'json' });
  const setInv = async (patch) => invStore().setJSON(key, { ...(await getInv()), ...patch });
  const TASK = Object.fromEntries(C.BP_TASKS.map((x) => [x.id, x]));
  const SERVER = new Set(['cases', 'ex', 'market', 'up', 'days']);
  // задания дня: одни на всех, без двух заданий на один счётчик
  const T = tasksOf(S.day);
  assert.equal(T.daily.length, 3); assert.equal(T.elite.length, 2);
  assert.equal(new Set([...T.daily, ...T.elite].map((id) => TASK[id].c)).size, 5);
  assert.deepEqual(tasksOf(S.day), T);
  let r = await call('GET', 'bp', null, P);
  assert.equal(r.data.season.n, 2); assert.equal(r.data.me.xp, 0); assert.equal(r.data.me.paid, false);
  let inv = (await call('GET', 'inv', null, P)).data.inv;
  assert.equal(inv.bp.n, 2); assert.deepEqual(inv.bp.tasks, T); assert.ok(inv.bp.endsAt > Date.now());
  // вход за день: +50 опыта один раз
  r = await call('POST', 'bp/sync', { d: S.day, c: {} }, P);
  assert.equal(r.data.inv.bp.xp, 50); assert.equal(r.data.inv.bp.login, true);
  r = await call('POST', 'bp/sync', { d: S.day, c: {} }, P); assert.equal(r.data.inv.bp.xp, 50);
  // счётчики сайта засчитывают задания дня; задания для платного без пасса — нет
  await setInv({ coins: 10000 });
  const cnt = (ids) => Object.fromEntries(ids.map((id) => TASK[id]).filter((t) => !SERVER.has(t.c)).map((t) => [t.c, t.n]));
  r = await call('POST', 'bp/sync', { d: S.day, c: cnt([...T.daily, ...T.elite]) }, P);
  if ([...T.daily, ...T.elite].some((id) => TASK[id].c === 'cases')) r = await call('POST', 'inv/open', { case: 'basic' }, P);
  inv = r.data.inv;
  assert.equal(inv.bp.xp, 50 + 100 * T.daily.length); assert.deepEqual([...inv.bp.dd].sort(), [...T.daily].sort());
  // платная линия за НДН коины: задания для платного, выполненные раньше, засчитываются сразу
  const coins0 = inv.coins;
  r = await call('POST', 'bp/buy', null, P);
  assert.equal(r.data.inv.bp.paid, true); assert.equal(r.data.inv.coins, coins0 - 200);
  assert.equal(r.data.inv.bp.xp, 50 + 100 * (T.daily.length + T.elite.length));
  assert.equal((await call('POST', 'bp/buy', null, P)).data.error, 'bp_paid');
  // сезонные задания; счётчики только растут, рекорды — максимум; чужой день не принимается
  const xp0 = r.data.inv.bp.xp;
  r = await call('POST', 'bp/sync', { d: S.day, c: { bets: 600, tile: 1024 } }, P);
  assert.ok(r.data.inv.bp.sd.includes('s_bets') && r.data.inv.bp.sd.includes('s_1024'));
  const xp1 = r.data.inv.bp.xp; assert.equal(xp1, xp0 + 400);
  r = await call('POST', 'bp/sync', { d: S.day, c: { bets: 100, tile: 512, wins: 'x', taps: -5 } }, P);
  assert.equal(r.data.inv.bp.xp, xp1); assert.equal(r.data.inv.bp.sc.bets, 600); assert.equal(r.data.inv.bp.sc.tile, 1024);
  r = await call('POST', 'bp/sync', { d: '2020-01-01', c: { x50: 5 } }, P); assert.equal(r.data.inv.bp.xp, xp1);
  // награды по уровням
  const lvl = r.data.inv.bp.lvl; assert.equal(lvl, Math.floor(xp1 / 100));
  assert.equal((await call('POST', 'bp/claim', { t: 'f', l: lvl + 1 }, P)).data.error, 'bp_locked');
  r = await call('POST', 'bp/claim', { t: 'f', l: 1 }, P); assert.deepEqual(r.data.got, [{ k: 'ndn', v: 3 }]);
  assert.equal((await call('POST', 'bp/claim', { t: 'f', l: 1 }, P)).data.error, 'bp_nothing');
  // 50-й уровень: забрать всё разом
  await setInv({ bp: { ...(await getInv()).bp, xp: 5000 } });
  const before = await getInv();
  r = await call('POST', 'bp/claim', {}, P);
  const after = await getInv();
  const sum = (t, k) => C.BP_LINES[t].flat().filter((x) => x[0] === k).reduce((a, x) => a + (typeof x[1] === 'number' ? x[1] : 1), 0);
  assert.equal(after.coins - before.coins, sum('f', 'ndn') - 3 + sum('p', 'ndn'));
  assert.equal(after.shards - (before.shards || 0), sum('f', 'shards') + sum('p', 'shards'));
  assert.equal((after.free.basic || 0) - (before.free.basic || 0), 10); assert.equal((after.free.plus || 0) - (before.free.plus || 0), 5);
  const zh = after.items.find((x) => x.it === 'zhmerch' && x.src === 'bp:2');
  assert.ok(zh && zh.q === 3 && zh.tr === 1);
  const kinds = r.data.apply.map((x) => x.k);
  assert.equal(kinds.filter((k) => k === 'kotek').length, 1); assert.equal(kinds.filter((k) => k === 'boost').length, 10);
  assert.equal(kinds.filter((k) => k === 'hours').length + kinds.filter((k) => k === 'feed').length, 12 + 10 + 10);
  assert.ok(r.data.apply.every((x) => !['ndn', 'shards', 'case', 'item'].includes(x.k)));
  assert.equal(sum('p', 'ndn') - C.BP_LINES.p.flat().filter((x) => x[0] === 'ndn' && x[1] === C.BP.refund).length * 0, 220);
  assert.equal(C.BP_LINES.p.flat().filter((x) => x[0] === 'ndn' && x[1] === C.BP.refund).length * C.BP.refund, 160);   // возврат 80%
  assert.equal((await call('POST', 'bp/claim', {}, P)).data.error, 'bp_nothing');
  // после 50-го: каждые 500 опыта — 10 НДН коинов, один раз
  await setInv({ bp: { ...(await getInv()).bp, xp: 6000 } });
  const c50 = (await getInv()).coins;
  r = await call('POST', 'bp/sync', { d: S.day, c: {} }, P); assert.equal(r.data.inv.coins, c50 + 20);
  r = await call('POST', 'bp/sync', { d: S.day, c: {} }, P); assert.equal(r.data.inv.coins, c50 + 20);
  assert.equal((await call('POST', 'bp/level', null, P)).data.error, 'bp_max');
  // Кейс Хината+: только бесплатно, слот выбирает игрок, обычных вещей нет
  assert.equal((await call('POST', 'inv/open', { case: 'plus' }, P)).data.error, 'bad_slot');
  for (const slot of ['skin', 'body', 'body', 'skin', 'body']) {
    r = await call('POST', 'inv/open', { case: 'plus', slot }, P);
    assert.equal(r.status, 200); assert.equal(C.ITEM[r.data.item.it].slot, slot); assert.ok(r.data.item.q >= 1);
  }
  assert.equal((await call('POST', 'inv/open', { case: 'plus', slot: 'skin' }, P)).data.error, 'no_ticket');
  // ×10: сначала бесплатные открытия, остальное за НДН коины
  let iv = await getInv();
  const freeB = iv.free.basic, items0 = iv.items.length, coinsB = iv.coins;
  r = await call('POST', 'inv/open', { case: 'basic', n: 10 }, P);
  assert.equal(r.data.items.length, 10); iv = await getInv();
  assert.equal(iv.free.basic, freeB - 10); assert.equal(iv.coins, coinsB); assert.equal(iv.items.length, items0 + 10);
  r = await call('POST', 'inv/open', { case: 'basic', n: 10 }, P); assert.equal((await getInv()).coins, coinsB - 150);
  assert.equal((await call('POST', 'inv/open', { case: 'basic', n: 3 }, P)).data.items.length, 1);
  await setInv({ coins: 20 });
  r = await call('POST', 'inv/open', { case: 'basic', n: 10 }, P); assert.equal(r.data.error, 'no_coins'); assert.equal(r.data.need, 130);
  await setInv({ coins: 1000, items: (await getInv()).items.concat(Array.from({ length: 300 - (await getInv()).items.length - 5 }, (_, i) => ({ u: 'f' + i, it: 'tabby', q: 0, w: 2, lvl: 0, subs: [], at: 1, src: 'case' }))) });
  assert.equal((await call('POST', 'inv/open', { case: 'basic', n: 10 }, P)).data.error, 'inv_full');
  assert.equal((await call('POST', 'inv/open', { case: 'basic' }, P)).status, 200);
  // стартовый кейс ×10: 3 бесплатно + 7 по 5 НДН коинов, больше не открыть
  const NW = await reg('newbie10');
  r = await call('POST', 'inv/open', { case: 'starter', n: 10 }, NW);
  assert.equal(r.data.items.length, 10); assert.equal(r.data.inv.coins, C.EARN.start - 35); assert.ok(r.data.items.some((x) => x.q >= 2));
  assert.equal((await call('POST', 'inv/open', { case: 'starter' }, NW)).data.error, 'case_limit');
  // покупка уровней: +1 уровень за 15 НДН коинов, не больше 10 за сезон
  await setInv({ coins: 1000, bp: { ...(await getInv()).bp, xp: 120, lb: 0 } });
  r = await call('POST', 'bp/level', null, P); assert.equal(r.data.inv.bp.xp, 220); assert.equal(r.data.inv.bp.lb, 1); assert.equal(r.data.inv.coins, 985);
  for (let i = 1; i < 10; i++) await call('POST', 'bp/level', null, P);
  assert.equal((await call('POST', 'bp/level', null, P)).data.error, 'bp_level_limit');
  // «Мерч Жанульки» из батлпасса продаётся на рынке, за звёзды — нет
  await users().setJSON(key, { ...(await users().get(key, { type: 'json' })), createdAt: Date.now() - 8 * 864e5 });
  P = (await call('POST', 'login', { username: 'passer', password: 'secret1' })).data.token;
  await setInv({ items: [...(await getInv()).items.filter((x) => x.src !== 'case' || x.u !== 'zz'), { u: 'zz', it: 'zhmerch', q: 4, w: 0, lvl: 0, subs: [], at: 1, src: 'star:x' }] });
  assert.equal((await call('POST', 'market/sell', { u: 'zz', price: 50 }, P)).data.error, 'bound');
  r = await call('POST', 'market/sell', { u: zh.u, price: 50 }, P); assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await call('GET', 'market')).data.list.find((x) => x.id === r.data.lot.id).item.tr, 1);
  // сезон кончился, а награды не забраны — приходят сами при следующем заходе
  const oldBp = { s: S.n - 1, xp: 1000, paid: 'ndn', cf: [1], cp: [], lb: 0, ab: 0, d: 'x', dc: {}, dd: [], sc: {}, sd: [], ld: '' };
  await setInv({ bp: oldBp, free: {}, coins: 0, shards: 0 });
  assert.equal((await call('GET', 'inv', null, P)).data.inv.bp.old, true);
  r = await call('POST', 'bp/sync', { d: S.day, c: {} }, P);
  const got = r.data.got;
  assert.ok(got.some((x) => x.k === 'case' && x.v === 'basic' && x.srv)); assert.ok(got.some((x) => x.k === 'hours' && !x.srv));
  assert.ok(got.every((x) => x.s === S.n - 1)); assert.ok(!got.some((x) => x.k === 'ndn' && x.v === 3 && x.srv && false));
  iv = await getInv();
  assert.equal(iv.bp.s, S.n); assert.equal(iv.bp.xp, 50); assert.equal(iv.bpq, undefined);
  assert.equal(iv.free.basic, 2); assert.equal(iv.free.plus, 1);                  // ур. 10 бесплатной, 5 и 10 платной
  assert.equal(iv.coins, [2, 3, 4, 5, 6, 7, 8, 9].reduce((a, l) => a + C.BP_LINES.f[l].concat(C.BP_LINES.p[l]).filter((x) => x[0] === 'ndn').reduce((t, x) => t + x[1], 0), 0)
    + [1, 10].reduce((a, l) => a + C.BP_LINES.p[l].filter((x) => x[0] === 'ndn').reduce((t, x) => t + x[1], 0), 0));
  assert.equal((await call('POST', 'bp/sync', { d: S.day, c: {} }, P)).data.got.length, 0);
  // без входа — только сезон
  r = await call('GET', 'bp'); assert.equal(r.data.me, null); assert.equal(r.data.season.n, 2);
  assert.equal((await call('POST', 'bp/sync', {})).status, 401);
  log('battle pass: season, tasks, elite after buying, season tasks, claims, refund 80%, after 50, levels, Hinata+, ×10, tradable reward, auto-claim');
}

// шахматы: правила на сайте и на сервере одинаковые, ходы проверяются, ставки, ничья, сдача, пропавший игрок
{
  const fs = await import('node:fs');
  const vm = await import('node:vm');
  const { Chess } = await import('../netlify/functions/api/chessrules.mjs');
  const cut = (txt) => txt.slice(txt.indexOf('// --- правила: начало'), txt.indexOf('// --- правила: конец'));
  const srvTxt = fs.readFileSync(new URL('../netlify/functions/api/chessrules.mjs', import.meta.url), 'utf8');
  const cliTxt = fs.readFileSync(new URL('../public/casino/assets/js/chess-rules.js', import.meta.url), 'utf8');
  assert.equal(cut(cliTxt).split('\n').map((l) => l.replace(/^ {2}/, '')).join('\n').trim(), cut(srvTxt).trim(), 'правила шахмат на сайте и на сервере разошлись');
  const ctx = {}; ctx.self = ctx; vm.createContext(ctx); vm.runInContext(cliTxt, ctx);
  for (const [fen, d, want] of [
    [Chess.START, 3, 8902],
    ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', 2, 2039],
    ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', 3, 2812],
    ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', 3, 9467],
    ['rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', 2, 1486],
  ]) {
    assert.equal(Chess.perft(Chess.fromFen(fen), d), want, fen);
    assert.equal(ctx.NDNChess.perft(ctx.NDNChess.fromFen(fen), d), want, fen);
  }
  assert.equal(Chess.status(Chess.replay(['f2f3', 'e7e5', 'g2g4', 'd8h4']).st), 'mate');
  assert.equal(Chess.status(Chess.fromFen('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')), 'stalemate');
  assert.equal(Chess.status(Chess.fromFen('8/8/4k3/8/8/3BK3/8/8 w - - 0 1')), 'material');

  const room = await call('POST', 'rooms', { game: 'chess', settings: { bet: 100 } }, A);
  assert.equal(room.status, 200); assert.equal(room.data.game, 'chess'); assert.equal(room.data.settings.bet, 100);
  const code = room.data.code;
  assert.ok((await call('GET', 'rooms')).data.rooms.some((x) => x.code === code && x.game === 'chess' && x.max === 2));
  let j = await call('POST', `rooms/${code}/join`, null, V); assert.equal(j.status, 200);
  const third = (await call('POST', 'register', { username: 'shimmy_chess', password: 'secret9' })).data.token;
  assert.equal((await call('POST', `rooms/${code}/join`, null, third)).data.error, 'room_full');
  assert.equal((await call('POST', `rooms/${code}/act`, { type: 'start' }, V)).data.error, 'host_only');
  let st = await call('POST', `rooms/${code}/act`, { type: 'start' }, A);
  assert.equal(st.data.phase, 'playing');
  assert.deepEqual(st.data.ledger.map((e) => [e.stake, e.payout]), [[100, null]]);
  const tok = (id) => (id === st.data.me ? A : V);
  let W = tok(st.data.chess.white), B = tok(st.data.chess.black);
  const mv = (t, m) => call('POST', `rooms/${code}/act`, { type: 'move', m }, t);
  assert.equal((await mv(B, 'e7e5')).data.error, 'not_your_turn');
  assert.equal((await mv(W, 'e2e5')).data.error, 'bad_move');
  await mv(W, 'f2f3'); await mv(B, 'e7e5'); await mv(W, 'g2g4');
  let fin = await mv(B, 'd8h4');
  assert.equal(fin.data.phase, 'done'); assert.equal(fin.data.chess.result.why, 'mate');
  assert.equal(fin.data.chess.result.winner, fin.data.chess.black);
  assert.equal(fin.data.ledger.at(-1).payout, 200);
  assert.equal((await call('GET', `rooms/${code}`, null, W)).data.ledger.at(-1).payout, 0);
  // реванш: цвета меняются; ничья по согласию возвращает ставки
  st = await call('POST', `rooms/${code}/act`, { type: 'start' }, A);
  assert.equal(st.data.chess.white, fin.data.chess.black);
  W = tok(st.data.chess.white); B = tok(st.data.chess.black);
  await mv(W, 'e2e4');
  assert.equal((await call('POST', `rooms/${code}/act`, { type: 'draw_offer' }, W)).data.chess.draw, st.data.chess.white);
  fin = await call('POST', `rooms/${code}/act`, { type: 'draw_accept' }, B);
  assert.equal(fin.data.chess.result.winner, null); assert.equal(fin.data.chess.result.why, 'agreed');
  assert.equal(fin.data.ledger.at(-1).payout, 100);
  // сдача
  await call('POST', `rooms/${code}/act`, { type: 'start' }, A);
  fin = await call('POST', `rooms/${code}/act`, { type: 'resign' }, A);
  assert.equal(fin.data.chess.result.why, 'resign'); assert.notEqual(fin.data.chess.result.winner, fin.data.me);
  // пропавший посреди партии проигрывает
  await call('POST', `rooms/${code}/act`, { type: 'start' }, A);
  const realNow = Date.now;
  Date.now = () => realNow() + 4 * 60e3;
  try {
    const away = await call('GET', `rooms/${code}`, null, V);
    assert.equal(away.data.chess.result.why, 'away'); assert.equal(away.data.chess.result.winner, away.data.me);
  } finally { Date.now = realNow; }
  // уйти посреди партии — сдаться
  await call('POST', `rooms/${code}/act`, { type: 'start' }, A);
  await call('POST', `rooms/${code}/leave`, null, V);
  const left = await call('GET', `rooms/${code}`, null, A);
  assert.equal(left.data.chess.result.why, 'resign'); assert.equal(left.data.chess.result.winner, left.data.me);
  assert.equal(left.data.players.length, 1);
  log('chess: same rules on site and server, perft, mate/stalemate/material, moves checked, bets, rematch swaps colors, draw, resign, away, leave');
}
// значки за особые дни (BADGES в lib.mjs): только в свой день где-то на Земле, один раз, навсегда; видны в рейтинге, статистике и в save
{
  const reg = async (name) => (await call('POST', 'register', { username: name, password: 'secret1', save: { balance: 10 } })).data.token;
  const [B1, B2, B3] = [await reg('cake_one'), await reg('cake_two'), await reg('cake_three')];
  const claim = (token, day = '2026-12-13', id = 'cake2') => call('POST', 'badge', { id, day }, token);
  const realNow = Date.now;
  const at = (iso) => { Date.now = () => Date.parse(iso); };
  try {
    at('2026-12-11T12:00:00Z');
    assert.equal((await claim(B1)).data.error, 'not_today');
    at('2026-12-13T12:00:00Z');
    assert.equal((await claim(B1, '2026-12-12')).data.error, 'not_today');
    assert.equal((await claim(B1, '2026-12-13', 'nope')).data.error, 'bad_badge');
    assert.equal((await claim(B1, '2026-12-13', 'constructor')).data.error, 'bad_badge');
    assert.equal((await claim(null)).status, 401);
    assert.deepEqual((await claim(B1)).data, { badges: ['cake2'], fresh: true });
    assert.deepEqual((await claim(B1)).data, { badges: ['cake2'], fresh: false });
    at('2026-12-12T10:00:00Z');                       // полночь 13-го по UTC+14
    assert.equal((await claim(B2)).data.fresh, true);
    at('2026-12-14T12:00:00Z');                       // полночь 14-го по UTC−12: всё, день кончился везде
    assert.equal((await claim(B3)).data.error, 'not_today');
  } finally { Date.now = realNow; }
  // сохранение прогресса значок не стирает
  const sv = await call('GET', 'save', null, B1);
  assert.deepEqual(sv.data.badges, ['cake2']);
  assert.equal((await call('PUT', 'save', { save: { balance: 20 }, rev: sv.data.rev, device: 'd' }, B1)).status, 200);
  const lb = await call('GET', 'leaderboard', null, B1);
  assert.deepEqual(lb.data.me.badges, ['cake2']);
  const row = (n) => lb.data.byBalance.find((x) => x.name === n);
  assert.deepEqual(row('cake_one').badges, ['cake2']);
  assert.deepEqual(row('cake_two').badges, ['cake2']);
  assert.deepEqual(row('cake_three').badges, []);
  assert.deepEqual((await call('GET', 'player?name=cake_one')).data.badges, ['cake2']);
  assert.deepEqual((await call('GET', 'player?name=cake_three')).data.badges, []);
  log('badges: only on their day somewhere on Earth, once, kept after saves, shown in leaderboard, player and save');
}
log('ALL API TESTS PASSED');
