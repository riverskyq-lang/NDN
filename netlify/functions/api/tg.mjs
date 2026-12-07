/* Telegram: мини-приложение (бот @kiskis_ndn_bot), вход через Telegram и магазин за звёзды (валюта XTR).
 *
 * Токен бота — только в переменной окружения Netlify TG_BOT_TOKEN (репозиторий публичный!).
 *
 *   GET  /api/shop                       → { ok, bot, items, boosts, kotek }      — цены в звёздах
 *   POST /api/shop/invoice  (auth) { product } → { url, stars }                   — ссылка на счёт Telegram
 *                                         (product: 'bp' — платная линия батлпасса текущего сезона, товар bp_<сезон>)
 *   POST /api/shop/claim    (auth) { gifts? } → { items: [{ id, p, stars, at, n?, by?, note? }] } — забрать оплаченное
 *                                         и монеты от модераторов (ровно один раз; монеты — только если gifts: 1)
 *   POST /api/tg/login      { initData }  → как /api/login | { linked: false }    — вход, если Telegram привязан
 *   POST /api/tg/link       (auth) { initData } → { ok, tgName }                  — привязать Telegram к аккаунту
 *   POST /api/tg/unlink     (auth)        → { ok }
 *   POST /api/tg/webhook    (от Telegram, заголовок с секретом)                  — оплаты и команды бота
 *   POST /api/tg/setup      (riverskyq, vitaincc) → { ok, steps }                 — подключить бота к сайту
 *   GET  /api/tg/purchases  (модератор)   → { total, list }                       — все покупки за звёзды
 *   POST /api/tg/refund     (riverskyq, vitaincc) { id } → { ok }                 — вернуть звёзды
 *
 * Хранилища:
 *   ndn-purchases  ключ аккаунта → { list: [{ id, p, stars, at, tg, c?, r? }] } — c: когда забрано, r: когда возвращено
 *                  и монеты от модераторов: { id, p: 'coins', n, by, note?, stars: 0, at, c? } (queueGift)
 *   ndn-tg         t_<id Telegram> → { key, at }   (в документе аккаунта поле tg — тот же id)
 *                  s_<id чата> → { at } — писал боту (подписан на новости), x_<id чата> → { at } — отписался (/stop)
 * Рассылки: notifyMods(text) — модераторам с привязанным Telegram (подозрительные сохранения, guard.mjs);
 * новости обновления — CHANGELOG в changelog.mjs, уходят один раз после деплоя (maybeBroadcast в роутере api.mjs).
 *   ndn-meta/stars → { total, list: [{ id, at, key, name, p, stars, tg, r? }] } — последние 300 покупок для модераторов
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { grantStar, revokeStar, invStore } from './inv.mjs';
import { ITEMS as CATALOG_ITEMS, EXRATE, BP } from './catalog.mjs';
import { season } from './bp.mjs';
import { CHANGELOG } from './changelog.mjs';
import {
  store, users, meta, json, fail, body, auth, sha, userKey, mutateJSON, newSession, avatarUrl, isModKey, ROOT_MODS, logMod,
  loadMods, modKeys,
} from './lib.mjs';

const SITE = 'https://ndn-hub.netlify.app';
const BOT = 'kiskis_ndn_bot';
const token = () => process.env.TG_BOT_TOKEN || '';
const purchases = () => store('ndn-purchases');
const links = () => store('ndn-tg');
const hookSecret = () => sha('ndn-tg-hook:' + token()).slice(0, 48);

/* ---------- каталог: цены в звёздах ---------- */
// мультитап: [множитель, минуты, звёзды]
export const BOOSTS = [
  [5, 5, 23], [5, 10, 29], [5, 20, 38],
  [10, 5, 30], [10, 10, 41], [10, 20, 60],
  [15, 5, 38], [15, 10, 53], [15, 20, 83],
  [20, 5, 45], [20, 10, 68], [20, 20, 105],
];
// эксклюзивные вещи котэка: цены в звёздах — поле stars у вещей с star: true в catalog.mjs
export const STAR_ITEMS = Object.fromEntries(CATALOG_ITEMS.filter((x) => x.star && x.stars).map((x) => [x.id, x.stars]));
/** Цена следующего уровня котэка: до 30-го — 10, до 70-го — 20, до 100-го — 35. */
export const kotekPrice = (lvl) => (lvl >= 100 ? 0 : lvl + 1 <= 30 ? 10 : lvl + 1 <= 70 ? 20 : 35);

const boostId = ([m, min]) => `boost_${m}_${min}`;
function product(id, lvl) {
  const b = BOOSTS.find((x) => boostId(x) === id);
  if (b) return { id, stars: b[2], title: `Мультитап ×${b[0]} на ${b[1]} мин`, desc: `Каждый тап в тапалке ×${b[0]} в течение ${b[1]} минут` };
  const m = /^item_([a-z]{1,20})$/.exec(id);
  if (m && STAR_ITEMS[m[1]]) return { id, stars: STAR_ITEMS[m[1]], title: 'Эксклюзив для котэка', desc: 'Эксклюзивная вещь для котэка Хинаты в казино НДН' };
  const ex = EXRATE.offers.find((o) => o.id === id);
  if (ex) return { id, stars: ex.stars, title: `Курс обмена ×${EXRATE.mult} на ${ex.days} дней`, desc: `Каждый обмен монет казино даёт вдвое больше НДН коинов, ${ex.days} дней` };
  const bp = /^bp_(\d+)$/.exec(id);
  if (bp) {
    const n = season().n;
    return n && +bp[1] === n ? { id, stars: BP.stars, title: `Батлпасс · сезон ${n}`, desc: `Платная линия батлпасса сезона ${n} в казино НДН: кейсы, Кейс Хината+, возврат 80% в НДН коинах` } : null;
  }
  if (id === 'kotek_lvl') {
    const stars = kotekPrice(lvl);
    return stars ? { id, stars, title: `Уровень котэка ${lvl + 1}`, desc: 'Хината сразу получает следующий уровень' } : null;
  }
  return null;
}

/* ---------- Telegram Bot API ---------- */
async function tgCall(method, payload) {
  const t = token();
  if (!t) throw Object.assign(new Error('no_bot'), { code: 'no_bot' });
  const r = await fetch(`https://api.telegram.org/bot${t}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
  });
  const d = await r.json().catch(() => ({}));
  if (!d.ok) throw Object.assign(new Error(d.description || 'telegram'), { code: 'telegram', description: d.description });
  return d.result;
}

/** Проверка initData мини-приложения: подпись HMAC токеном бота и свежесть (сутки). */
export function checkInitData(initData, maxAge = 86400) {
  const t = token();
  if (!t || typeof initData !== 'string' || initData.length > 4096) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash') || '';
  params.delete('hash');
  const dcs = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(t).digest();
  const calc = createHmac('sha256', secret).update(dcs).digest('hex');
  if (hash.length !== calc.length || !timingSafeEqual(Buffer.from(hash), Buffer.from(calc))) return null;
  const at = +params.get('auth_date') * 1000;
  if (!at || Date.now() - at > maxAge * 1000) return null;
  let user = null;
  try { user = JSON.parse(params.get('user') || 'null'); } catch (e) { return null; }
  if (!user || !Number.isSafeInteger(user.id)) return null;
  return { id: user.id, name: [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || 'Telegram' };
}

/* ---------- состояние магазина для GET /api/save ---------- */
export async function shopState(key, user) {
  const doc = await purchases().get(key, { type: 'json' });
  const open = ((doc && doc.list) || []).filter((x) => !x.c && !x.r);
  // pending — покупки за звёзды, gifts — монеты от модераторов (их видит и забирает только новая версия сайта)
  const gifts = open.filter(isGift).length;
  return { pending: open.length - gifts, gifts, tg: !!(user && user.tg), bot: !!token() };
}

/* ---------- монеты от модераторов ----------
 * Лежат в том же списке ndn-purchases: { id, p: 'coins', n, by, note?, stars: 0, at, c? } и приходят в казино,
 * как покупки, ровно один раз (shop/claim). Монеты казино живут в сохранении на телефоне игрока, поэтому сервер
 * не правит их сам: иначе сохранение с телефона и облачное разошлись бы. */
const isGift = (x) => x.p === 'coins';
export async function queueGift(key, gift) {
  const g = { id: 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), p: 'coins', stars: 0, at: Date.now(), ...gift };
  await mutateJSON(purchases(), key, (cur) => ({ list: [...((cur && cur.list) || []), g] }), { create: true });
  return g;
}

/* ---------- магазин ---------- */
async function invoice(req) {
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  if (!token()) return fail('no_bot', 503);
  const b = await body(req);
  const id = b.product === 'bp' ? 'bp_' + season().n : String(b.product || '');
  if (/^bp_/.test(id)) {
    const inv = await invStore().get(a.key, { type: 'json' });
    if (inv && inv.bp && inv.bp.s === season().n && inv.bp.paid) return fail('bp_paid', 400);
  }
  // уровень котэка: из облачного сохранения плюс ещё не забранные покупки уровней
  const doc = await purchases().get(a.key, { type: 'json' });
  const queued = ((doc && doc.list) || []).filter((x) => x.p === 'kotek_lvl' && !x.c && !x.r).length;
  const lvl = Math.min(100, Math.max(1, Math.floor(+(a.user.save && a.user.save.kotek && a.user.save.kotek.lvl) || 1)) + queued);
  const pr = product(id, lvl);
  if (!pr) return fail(id === 'kotek_lvl' ? 'kotek_max' : 'no_product', 400);
  const url = await tgCall('createInvoiceLink', {
    title: pr.title, description: pr.desc,
    payload: `${id}|${a.key}`.slice(0, 128),
    currency: 'XTR', prices: [{ label: pr.title, amount: pr.stars }],
  });
  return json({ url, stars: pr.stars, title: pr.title });
}

async function claim(req) {
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  // монеты от модераторов отдаём только сайту, который умеет их зачислять (старая версия из кеша их бы потеряла)
  const b = await body(req).catch(() => ({}));
  const take = (x) => !x.c && !x.r && (!isGift(x) || !!(b && b.gifts));
  let got = [];
  // забираем атомарно: одна и та же покупка не выдастся дважды даже с двух устройств
  await mutateJSON(purchases(), a.key, (cur) => {
    const list = (cur && cur.list) || [];
    got = list.filter(take);
    if (!got.length) return undefined;
    const t = Date.now();
    return { list: list.map((x) => (take(x) ? { ...x, c: t } : x)) };
  }, { create: true });
  // вещи за звёзды сразу кладём в инвентарь (inv.mjs)
  if (got.some((x) => !isGift(x))) await grantStar(a, got).catch((e) => console.error('grantStar', e));
  return json({ items: got.map(({ id, p, stars, at, n, by, note }) => (isGift({ p }) ? { id, p, stars, at, n, by, note: note || '' } : { id, p, stars, at })) });
}

/* ---------- привязка Telegram ---------- */
async function tgLogin(req) {
  const b = await body(req);
  const tg = checkInitData(b.initData);
  if (!tg) return fail('bad_init', 401);
  const l = await links().get('t_' + tg.id, { type: 'json' });
  const user = l && (await users().get(l.key, { type: 'json' }));
  if (!user || user.tg !== tg.id) return json({ linked: false, tgName: tg.name });
  const t = await newSession(l.key, user.name, user.createdAt);
  return json({ token: t, name: user.name, rev: user.rev, save: user.save, device: user.device || '', ava: avatarUrl(l.key, user.ava) });
}

async function tgLink(req) {
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  const b = await body(req);
  const tg = checkInitData(b.initData);
  if (!tg) return fail('bad_init', 401);
  // этот Telegram был привязан к другому аккаунту — отвязываем там
  const old = await links().get('t_' + tg.id, { type: 'json' });
  if (old && old.key !== a.key) await mutateJSON(users(), old.key, (u) => (u && u.tg === tg.id ? { ...u, tg: undefined } : undefined)).catch(() => {});
  // у этого аккаунта был другой Telegram — убираем старую связь
  if (a.user.tg && a.user.tg !== tg.id) await links().delete('t_' + a.user.tg);
  await mutateJSON(users(), a.key, (u) => ({ ...u, tg: tg.id }));
  await links().setJSON('t_' + tg.id, { key: a.key, at: Date.now() });
  return json({ ok: true, tgName: tg.name });
}

async function tgUnlink(req) {
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  if (a.user.tg) {
    await links().delete('t_' + a.user.tg);
    await mutateJSON(users(), a.key, (u) => ({ ...u, tg: undefined }));
  }
  return json({ ok: true });
}

/* ---------- webhook: оплаты и команды бота ---------- */
const TEXTS = {
  start: 'Привет! Это бот чата «Не для нью».\n\nЗдесь хаб, лор и казино НДН. Жми «Открыть НДН» ниже.',
  terms: 'Условия покупок за звёзды\n\n• За звёзды покупаются бонусы для шуточного казино НДН: мультитап в тапалке на время, уровни и эксклюзивные вещи котэка Хинаты, курс обмена ×2 и батлпасс.\n• Монеты казино ненастоящие: их нельзя вывести или обменять на деньги.\n• Покупка зачисляется на аккаунт сайта, с которого её сделали.\n• Если покупка не пришла — звёзды вернём (см. /paysupport).',
  paysupport: 'Помощь с оплатой\n\nОплатил, а покупка не пришла? Открой казино заново — оплаченное подтягивается при входе в аккаунт.\n\nНе помогло — напиши модераторам в чате НДН (riverskyq или vitaincc): время оплаты и что покупал. Проверим и вернём звёзды.\n\nВажно: поддержка Telegram и поддержка бота не помогают с покупками в этом боте — только мы.',
  support: 'Поддержка\n\nВопросы по сайту, казино и покупкам — модераторам в чате НДН: riverskyq или vitaincc.\nС оплатой — /paysupport, условия — /terms.',
  stop: 'Готово: новости об обновлениях больше не придут.\nВернуть — /news',
  news: 'Готово: новости об обновлениях сайта будут приходить сюда.\nОтписаться — /stop',
};
const openBtn = { inline_keyboard: [[{ text: 'Открыть НДН', web_app: { url: SITE + '/' } }]] };

async function checkOrder(q) {
  if (q.currency !== 'XTR') return 'Оплата только звёздами';
  const [id, key] = String(q.invoice_payload || '').split('|');
  const user = key && (await users().get(key, { type: 'json' }));
  if (!user) return 'Аккаунт не найден. Войди на сайте и попробуй снова';
  if (id === 'kotek_lvl') {
    const doc = await purchases().get(key, { type: 'json' });
    const queued = ((doc && doc.list) || []).filter((x) => x.p === 'kotek_lvl' && !x.c && !x.r).length;
    const lvl = Math.floor(+(user.save && user.save.kotek && user.save.kotek.lvl) || 1) + queued;
    if (lvl >= 100) return 'Хината уже на максимальном уровне';
    return null;
  }
  if (/^bp_\d+$/.test(id)) {
    if (!product(id, 1)) return 'Этот сезон батлпасса уже закончился';
    const inv = await invStore().get(key, { type: 'json' });
    if (inv && inv.bp && inv.bp.s === season().n && inv.bp.paid) return 'Батлпасс этого сезона уже куплен';
    return null;
  }
  return product(id, 1) ? null : 'Такого товара больше нет';
}

async function recordPayment(msg) {
  const sp = msg.successful_payment;
  const [p, key] = String(sp.invoice_payload || '').split('|');
  if (!/^u_[A-Za-z0-9_-]{1,200}$/.test(key || '')) return null;
  const id = String(sp.telegram_payment_charge_id || '').slice(0, 200);
  if (!id || !key) return null;
  const entry = { id, p, stars: sp.total_amount, at: Date.now(), tg: msg.from && msg.from.id };
  let fresh = false;
  await mutateJSON(purchases(), key, (cur) => {
    const list = (cur && cur.list) || [];
    if (list.some((x) => x.id === id)) return undefined;   // Telegram может прислать то же событие ещё раз
    fresh = true;
    return { list: [...list, entry].slice(-500) };
  }, { create: true });
  if (fresh) {
    const user = await users().get(key, { type: 'json' }).catch(() => null);
    await mutateJSON(meta(), 'stars', (cur) => ({
      total: ((cur && cur.total) || 0) + entry.stars,
      list: [{ ...entry, key, name: (user && user.name) || '?' }, ...((cur && cur.list) || [])].slice(0, 300),
    }), { create: true });
  }
  return fresh;
}

async function webhook(req) {
  if (!token()) return fail('no_bot', 503);
  const got = req.headers.get('x-telegram-bot-api-secret-token') || '';
  if (got.length !== hookSecret().length || !timingSafeEqual(Buffer.from(got), Buffer.from(hookSecret()))) return fail('forbidden', 403);
  const u = await req.json().catch(() => null);
  if (!u) return json({ ok: true });
  // ответ на pre_checkout_query нужен в течение 10 секунд — отвечаем прямо в ответе на webhook
  if (u.pre_checkout_query) {
    const q = u.pre_checkout_query;
    const err = await checkOrder(q).catch(() => 'Сервер занят, попробуй ещё раз');
    return json({ method: 'answerPreCheckoutQuery', pre_checkout_query_id: q.id, ok: !err, ...(err ? { error_message: err } : {}) });
  }
  const msg = u.message;
  if (msg && msg.successful_payment) {
    await recordPayment(msg);
    return json({ method: 'sendMessage', chat_id: msg.chat.id, text: 'Спасибо за поддержку! ⭐ Покупка придёт в казино, как только ты его откроешь.', reply_markup: openBtn });
  }
  if (msg && typeof msg.text === 'string' && msg.chat && msg.chat.type === 'private') {
    const cmd = (/^\/([a-z]+)/.exec(msg.text) || [])[1];
    await subscribe(msg.chat.id, cmd).catch((e) => console.error('subscribe', e));
    const text = TEXTS[cmd] || TEXTS.start;
    return json({ method: 'sendMessage', chat_id: msg.chat.id, text, ...(cmd === 'start' || !TEXTS[cmd] ? { reply_markup: openBtn } : {}) });
  }
  return json({ ok: true });
}

/* ---------- рассылки ---------- */
/** Кто писал боту — подписан на новости; /stop — отписка, /start и /news — снова подписка. */
async function subscribe(chatId, cmd) {
  const id = String(chatId).replace(/\D/g, '');
  if (!id) return;
  const st = links();
  if (cmd === 'stop') { await Promise.all([st.delete('s_' + id), st.setJSON('x_' + id, { at: Date.now() })]); return; }
  if (cmd === 'start' || cmd === 'news') await st.delete('x_' + id);
  else if (await st.get('x_' + id)) return;              // отписался — обычные сообщения подписку не возвращают
  await st.setJSON('s_' + id, { at: Date.now() }, { onlyIfNew: true });
}
/** Все, кому можно писать: писавшие боту и привязавшие Telegram, кроме отписавшихся. */
async function audience() {
  const st = links();
  const ids = async (prefix) => (await st.list({ prefix })).blobs.map((b) => b.key.slice(prefix.length));
  const [s, t, x] = await Promise.all([ids('s_'), ids('t_'), ids('x_')]);
  const off = new Set(x);
  return [...new Set([...s, ...t])].filter((id) => /^\d+$/.test(id) && !off.has(id));
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
/** Сообщение модераторам, у которых к аккаунту привязан Telegram. Ошибки не мешают делу. */
export async function notifyMods(text) {
  if (!token()) return 0;
  const keys = [...modKeys(await loadMods())];
  const docs = await Promise.all(keys.map((k) => users().get(k, { type: 'json' }).catch(() => null)));
  let n = 0;
  for (const u of docs) {
    if (!u || !u.tg) continue;
    try { await tgCall('sendMessage', { chat_id: u.tg, text, reply_markup: openBtn }); n++; } catch (e) { /* бот заблокирован — пропускаем */ }
  }
  return n;
}
let changelogDone = '';
const NEWS_LEASE = 30e3, NEWS_BUDGET = 6e3, NEWS_STEP = 10;
/** Новости обновления (changelog.mjs): один раз на id. Рассылка идёт кусками по ~6 с, пока очередь не опустеет:
 *  ndn-meta/changelog → { id, left: [id чатов], sent, lease, done? }. Кто взял lease, тот и шлёт; оборвалось — через 30 с подхватит другой запрос. */
export async function maybeBroadcast() {
  const c = CHANGELOG;
  if (!c.id || !c.text || changelogDone === c.id || !token()) return 0;
  const now = Date.now();
  let mine = false, fresh = false;
  const doc = await mutateJSON(meta(), 'changelog', (cur) => {
    mine = false; fresh = false;
    if (cur && cur.id === c.id) {
      if (cur.done || !(cur.left || []).length || now - (cur.lease || 0) < NEWS_LEASE) return undefined;
      mine = true;
      return { ...cur, lease: now };
    }
    mine = fresh = true;
    return { id: c.id, at: now, left: null, sent: 0, lease: now };
  }, { create: true });
  if (doc && doc.id === c.id && (doc.done || (doc.left && !doc.left.length))) changelogDone = c.id;   // этот экземпляр функции больше не проверяет
  if (!mine) return 0;
  let left = doc.left;
  if (fresh || !left) {
    left = await audience();
    await mutateJSON(meta(), 'changelog', (cur) => ({ ...cur, left, ...(left.length ? {} : { done: Date.now() }) }));
  }
  const text = `🆕 Обновление НДН\n\n${c.text}\n\nНе хочешь получать новости — /stop`;
  let n = 0;
  while (left.length && Date.now() - now < NEWS_BUDGET) {
    const part = left.slice(0, NEWS_STEP);
    for (const id of part) {
      try { await tgCall('sendMessage', { chat_id: id, text, reply_markup: openBtn }); n++; } catch (e) { /* заблокировал бота */ }
      await pause(40);                                     // не больше ~25 сообщений в секунду
    }
    left = left.slice(part.length);
    const k = part.length, got = n;
    await mutateJSON(meta(), 'changelog', (cur) => ({
      ...cur, left: (cur.left || []).slice(k), sent: (cur.sent || 0) + got, lease: Date.now(),
      ...((cur.left || []).length <= k ? { done: Date.now(), left: [] } : {}),
    }));
    n = 0;
  }
  if (!left.length) changelogDone = c.id;
  return 1;
}

/* ---------- модераторам ---------- */
const rootKeys = () => new Set(ROOT_MODS.map((n) => userKey(n)));

async function setup(req) {
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  if (!rootKeys().has(a.key)) return fail('root_only', 403);
  if (!token()) return fail('no_bot', 503);
  const steps = [];
  const run = async (name, method, payload) => {
    try { await tgCall(method, payload); steps.push({ name, ok: true }); }
    catch (e) { steps.push({ name, ok: false, error: e.description || e.message }); }
  };
  await run('Оплаты и команды (webhook)', 'setWebhook', {
    url: SITE + '/api/tg/webhook', secret_token: hookSecret(), allowed_updates: ['message', 'pre_checkout_query'],
  });
  await run('Список команд', 'setMyCommands', { commands: [
    { command: 'start', description: 'Открыть НДН' },
    { command: 'paysupport', description: 'Помощь с оплатой' },
    { command: 'terms', description: 'Условия покупок' },
    { command: 'support', description: 'Поддержка' },
    { command: 'stop', description: 'Не присылать новости' },
  ] });
  await run('Кнопка «НДН» в чате с ботом', 'setChatMenuButton', { menu_button: { type: 'web_app', text: 'НДН', web_app: { url: SITE + '/' } } });
  await run('Описание', 'setMyShortDescription', { short_description: 'Хаб, лор и казино чата «Не для нью»' });
  await logMod(a.user.name, 'bot_setup', '@' + BOT, steps.every((s) => s.ok) ? 'всё подключено' : 'есть ошибки');
  return json({ ok: steps.every((s) => s.ok), steps });
}

async function purchasesList(req) {
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  if (!(await isModKey(a.key))) return fail('forbidden', 403);
  const d = await meta().get('stars', { type: 'json' });
  return json({ total: (d && d.total) || 0, list: ((d && d.list) || []).slice(0, 100), root: rootKeys().has(a.key), bot: !!token() });
}

async function refund(req) {
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  if (!rootKeys().has(a.key)) return fail('root_only', 403);
  const b = await body(req);
  const id = String(b.id || '');
  const d = await meta().get('stars', { type: 'json' });
  const e = d && d.list.find((x) => x.id === id);
  if (!e || e.r) return fail('no_purchase', 404);
  await tgCall('refundStarPayment', { user_id: e.tg, telegram_payment_charge_id: id });
  const t = Date.now();
  // не забранная покупка после возврата уже не выдастся
  await mutateJSON(purchases(), e.key, (cur) => cur && { list: cur.list.map((x) => (x.id === id ? { ...x, r: t } : x)) });
  await mutateJSON(meta(), 'stars', (cur) => ({ ...cur, total: Math.max(0, cur.total - e.stars), list: cur.list.map((x) => (x.id === id ? { ...x, r: t } : x)) }));
  await revokeStar(e.key, id);   // вещь из этой покупки забираем из инвентаря
  await logMod(a.user.name, 'stars_refund', e.name, `${e.stars}⭐ · ${e.p}`);
  return json({ ok: true });
}

export async function tgHandler(req, route) {
  const m = req.method;
  try {
    if (route === 'shop' && m === 'GET') {
      return json({
        ok: true, bot: !!token(), name: BOT,
        items: STAR_ITEMS,
        boosts: BOOSTS.map(([mult, min, stars]) => ({ id: boostId([mult, min]), mult, min, stars })),
        kotek: [[30, 10], [70, 20], [100, 35]],
        ex: EXRATE.offers,
      });
    }
    if (route === 'shop/invoice' && m === 'POST') return await invoice(req);
    if (route === 'shop/claim' && m === 'POST') return await claim(req);
    if (route === 'tg/login' && m === 'POST') return await tgLogin(req);
    if (route === 'tg/link' && m === 'POST') return await tgLink(req);
    if (route === 'tg/unlink' && m === 'POST') return await tgUnlink(req);
    if (route === 'tg/webhook' && m === 'POST') return await webhook(req);
    if (route === 'tg/setup' && m === 'POST') return await setup(req);
    if (route === 'tg/purchases' && m === 'GET') return await purchasesList(req);
    if (route === 'tg/refund' && m === 'POST') return await refund(req);
  } catch (e) {
    if (e.code === 'no_bot') return fail('no_bot', 503);
    if (e.code === 'telegram') return fail('telegram', 502, { description: e.description });
    throw e;
  }
  return fail('not_found', 404);
}
