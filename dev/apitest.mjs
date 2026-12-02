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
assert.deepEqual(ov.data.log.slice(0, 3).map((x) => x.act), ['user_restore', 'user_delete', 'demote']);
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
  // вещи за звёзды есть в котэке
  const kt = fs.readFileSync(new URL('../public/casino/assets/js/kotek.js', import.meta.url), 'utf8');
  const { STAR_ITEMS } = await import('../netlify/functions/api/tg.mjs');
  for (const id of Object.keys(STAR_ITEMS)) assert.ok(new RegExp(`id: '${id}'[^}]*star: true`).test(kt), 'нет вещи ' + id);
  globalThis.fetch = realFetch;
  delete process.env.TG_BOT_TOKEN;
  log('telegram: initData, link/login, invoices, webhook, claim once, refund');
}

log('ALL API TESTS PASSED');
