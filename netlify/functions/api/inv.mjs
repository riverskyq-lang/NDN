/*
 * Инвентарь Хинаты и НДН коины. Всё считает только сервер: баланс НДН коинов, кейсы (случайность
 * бросается здесь), вещи и что надето. Сайт лишь показывает результат.
 *
 *   GET  /api/inv/catalog              → каталог (catalog.mjs): качества, вещи, кейсы, заработок
 *   GET  /api/inv            (auth)    → инвентарь (создаётся при первом заходе, со стартовыми бонусами и переходом старых вещей)
 *   POST /api/inv/open       (auth) { case, n?, slot? } → { item, items, inv } — открыть кейс; n: 10 — десять сразу (OPEN_MANY),
 *                                                     slot — окрас или одежда для кейса с pick; бесплатные открытия (free) идут первыми
 *   POST /api/inv/equip      (auth) { slot, u }     → { inv } — надеть вещь u в слот (u: null — снять)
 *   POST /api/inv/lock       (auth) { u }           → { inv } — замок от случайного разбора (переключатель)
 *   POST /api/inv/earn       (auth) { kind, n? }    → { got, inv } — login, feed, toy, tap (n — тапов с прошлого раза)
 *   POST /api/inv/exchange   (auth)                 → { got, price, inv } — обмен монет казино (монеты списывает сайт)
 *   POST /api/inv/sync       (auth)                 → { got, items, inv } — награды за уровни котэка и достижения
 *                                                     (по облачному сохранению; сайт сперва отправляет его)
 *   POST /api/inv/upgrade    (auth) { u }           → { coins, gain, inv } — прокачать на уровень (осколки; монеты казино списывает сайт)
 *   POST /api/inv/dismantle  (auth) { u } | { maxQ } → { shards, n, inv } — разобрать вещь или все до качества maxQ (кроме надетых,
 *                                                     под замком и непродаваемых)
 *   POST /api/inv/reroll     (auth) { u, i }        → { inv } — перековать i-й подстат (новое значение той же характеристики)
 *   POST /api/inv/mod-buy    (модератор) { id }     → { item, price, inv } — эксклюзив за НДН коины (цена в звёздах × MOD_STAR_RATE),
 *                                                     один раз на вещь; пишется в журнал модерации
 *
 * ndn-inv: ключ аккаунта → {
 *   v, coins, shards, seq, items: [{ u, it, q, w, lvl, subs: [[стат, значение, сколько раз выпадал]], spent?, at, src, lock? }], eq: { skin, body },
 *   free: { кейс: штук }, opened: { кейс: всего }, pity: { кейс: { качество: открыто без него } }, gtd: { кейс: true },
 *   day: { d, feed, toy, taps, tapGot, ex, buys }, login: { d, streak }, paid: { lvl, ach: [id] }, star: [id покупки],
 *   exUntil?: до какого времени курс обмена ×2, exBuys?: [{ id покупки, days }],
 *   holds?: [{ id лота, price, at }] — НДН коины, отложенные на покупку с рынка (market.mjs),
 *   bp?, bpq? — батлпасс (bp.mjs)
 * }
 * У вещи из батлпасса есть tr: 1 — её можно продать на рынке, даже если сама вещь в каталоге bound.
 * У вещи на рынке есть listed (id лота) и listedAt: её нельзя надеть, прокачать, перековать и разобрать.
 */
import { randomInt } from 'node:crypto';
import { store, json, fail, body, auth, mutateJSON, ApiError, isModKey, logMod, kyivDay } from './lib.mjs';
import {
  CATALOG, VERSION, QUALITIES, WEAR, STATS, SLOTS, ITEMS, ITEM, CASES, EARN, INV_MAX, MAX_SUBS, UPGRADE, MOD_STAR_RATE,
  EXRATE, OPEN_MANY, poolOf, mainValue, upCost,
} from './catalog.mjs';
import { settle } from './market.mjs';
import { bpView, bpTrack, bpPaidByStars, bpRevoke } from './bp.mjs';

export const invStore = () => store('ndn-inv');
const purchases = () => store('ndn-purchases');

/* ---------- случайность ---------- */
const rnd = () => randomInt(0, 2 ** 32) / 2 ** 32;
const pickIdx = (weights) => {
  const sum = weights.reduce((a, b) => a + b, 0);
  let r = rnd() * sum;
  for (let i = 0; i < weights.length; i++) { r -= weights[i]; if (r < 0) return i; }
  return weights.length - 1;
};
const pickOne = (list) => list[randomInt(0, list.length)];

/** Одно значение подстата из его разброса, до десятых. */
const rollStat = (st) => { const [a, b] = STATS[st].sub; return Math.round((a + rnd() * (b - a)) * 10) / 10; };
const r1 = (v) => Math.round(v * 10) / 10;
/** Подстат, которого у вещи ещё нет (и не основной стат её слота), или null. */
function freeStat(slot, subs) {
  const pool = Object.keys(STATS).filter((k) => k !== SLOTS[slot].main && !subs.some((x) => x[0] === k));
  return pool.length ? pool[randomInt(0, pool.length)] : null;
}
function rollSubs(slot, n) {
  const subs = [];
  for (let i = 0; i < Math.min(n, MAX_SUBS); i++) {
    const st = freeStat(slot, subs);
    if (!st) break;
    subs.push([st, rollStat(st), 1]);
  }
  return subs;
}
/** Новый экземпляр вещи. q, w — индексы качества и состояния (w по умолчанию — случайно). */
export function makeItem(doc, itemId, q, w = null, src = 'case') {
  const it = ITEM[itemId];
  doc.seq = (doc.seq || 0) + 1;
  return {
    u: doc.seq.toString(36), it: itemId, q, w: w == null ? pickIdx(WEAR.map((x) => x.chance)) : w, lvl: 0,
    subs: rollSubs(it.slot, QUALITIES[q].subs), at: Date.now(), src,
  };
}

/* ---------- день по Киеву ---------- */
const today = kyivDay;
const yesterday = () => today(Date.now() - 864e5);
export function freshDay(doc) {
  const d = today();
  if (!doc.day || doc.day.d !== d) doc.day = { d, feed: 0, toy: 0, taps: 0, tapGot: 0, ex: 0, buys: 0 };
  return doc.day;
}

/* ---------- новый инвентарь: старт и переход со старого гардероба ---------- */
async function createDoc(key, user) {
  const doc = {
    v: 1, coins: EARN.start, shards: 0, seq: 0, items: [], eq: { skin: null, body: null },
    free: Object.fromEntries(Object.entries(CASES).filter(([, c]) => c.free).map(([id, c]) => [id, c.free])),
    opened: {}, pity: {}, gtd: {}, day: null, login: { d: '', streak: 0 }, paid: { lvl: 1, ach: [] }, star: [],
    created: Date.now(),
  };
  const save = (user && user.save) || {};
  const K = save.kotek || {};
  const own = K.own && typeof K.own === 'object' ? K.own : {};
  // вещи, купленные за монеты в старом гардеробе, — Эпическими «Прямо с завода»
  for (const it of ITEMS) if (it.legacy && own[it.id]) doc.items.push(makeItem(doc, it.id, 3, 0, 'legacy'));
  // вещи за звёзды — по настоящим покупкам, Легендарными
  const p = await purchases().get(key, { type: 'json' }).catch(() => null);
  for (const x of (p && p.list) || []) addStar(doc, x);
  // что было надето
  const eq = K.eq || {};
  for (const slot of Object.keys(SLOTS)) {
    const inst = doc.items.find((x) => x.it === eq[slot]);
    if (inst) doc.eq[slot] = inst.u;
  }
  return doc;
}
/** Вещь за звёзды по записи о покупке (один раз на покупку). */
function addStar(doc, x) {
  const m = /^item_([a-z]+)$/.exec(x.p || '');
  if (!m || !ITEM[m[1]] || !ITEM[m[1]].star || x.r || !x.c) return null;
  if ((doc.star || []).includes(x.id)) return null;
  const inst = makeItem(doc, m[1], 4, 0, 'star:' + x.id);
  doc.items.push(inst);
  doc.star = [...(doc.star || []), x.id];
  return inst;
}

/** Документ инвентаря; создаётся при первом обращении. */
export async function loadDoc(a) {
  const st = invStore();
  let doc = await st.get(a.key, { type: 'json' });
  if (doc) return doc;
  const fresh = await createDoc(a.key, a.user);
  const res = await st.setJSON(a.key, fresh, { onlyIfNew: true });
  return res.modified ? fresh : await st.get(a.key, { type: 'json' });
}
/** Изменить инвентарь: fn(doc) меняет документ на месте и может вернуть данные для ответа. */
export async function change(a, fn) {
  await loadDoc(a);
  let out;
  const doc = await mutateJSON(invStore(), a.key, (cur) => {
    const d = structuredClone(cur);
    out = fn(d);
    return d;
  });
  return [doc, out];
}

/** Вещь для сайта: основной стат посчитан по каталогу, у подстатов всегда есть счётчик выпадений. */
export const out = (x) => ({ ...x, subs: (x.subs || []).map(([st, v, n]) => [st, v, n || 1]), m: mainValue(x) });
/** Что видит сайт: основной стат у каждой вещи посчитан здесь, по каталогу. */
export function view(doc) {
  const day = doc.day && doc.day.d === today() ? doc.day : { feed: 0, toy: 0, taps: 0, tapGot: 0, ex: 0, buys: 0 };
  return {
    cv: VERSION, coins: doc.coins, shards: doc.shards || 0, eq: doc.eq, free: doc.free || {}, opened: doc.opened || {}, pity: doc.pity || {},
    items: doc.items.map(out),
    day: { feed: day.feed, toy: day.toy, taps: day.taps, tapGot: day.tapGot, ex: day.ex, buys: day.buys || 0 },
    ex2: doc.exUntil && doc.exUntil > Date.now() ? doc.exUntil : 0,
    held: (doc.holds || []).reduce((t, h) => t + h.price, 0),
    sales: doc.sales || [],
    login: { today: doc.login && doc.login.d === today(), streak: (doc.login && doc.login.streak) || 0 },
    bp: bpView(doc),
  };
}

/* ---------- кейсы ---------- */
function rollQuality(doc, caseId) {
  const c = CASES[caseId];
  const opened = (doc.opened[caseId] || 0) + 1;
  let minQ = 0;
  // гарант «хотя бы одно такое качество за limit открытий» (стартовый кейс)
  if (c.guarantee && !doc.gtd[caseId] && opened >= c.guarantee.within) minQ = c.guarantee.q;
  // гарант по счётчику (обычный кейс): «это качество или лучше» через N открытий
  const pity = (doc.pity[caseId] = doc.pity[caseId] || {});
  for (const [q, n] of Object.entries(c.pity || {})) {
    pity[q] = (pity[q] || 0) + 1;
    if (pity[q] >= n) minQ = Math.max(minQ, +q);
  }
  const w = c.odds.map((p, i) => (i >= minQ ? p : 0));
  const q = pickIdx(w);
  for (const k of Object.keys(c.pity || {})) if (q >= +k) pity[k] = 0;
  if (c.guarantee && q >= c.guarantee.q) doc.gtd[caseId] = true;
  doc.opened[caseId] = opened;
  return q;
}

async function openCase(a, b) {
  const caseId = String(b.case || '');
  const c = CASES[caseId];
  if (!c) return fail('no_case', 404);
  const n = +b.n === OPEN_MANY ? OPEN_MANY : 1;
  const slot = c.pick ? String(b.slot || '') : '';
  if (c.pick && !SLOTS[slot]) return fail('bad_slot', 400);
  const [doc, list] = await change(a, (d) => {
    if (c.limit && (d.opened[caseId] || 0) + n > c.limit) throw new ApiError('case_limit', 400);
    if (d.items.length + n > INV_MAX) throw new ApiError('inv_full', 400);
    // сначала тратятся бесплатные открытия (старт, батлпасс), за остальное — НДН коины
    const free = Math.min(n, (d.free && d.free[caseId]) || 0);
    if (c.pass && free < n) throw new ApiError('no_ticket', 400);
    const cost = (n - free) * c.price;
    if (d.coins < cost) throw new ApiError('no_coins', 400, { need: cost - d.coins });
    if (free) d.free[caseId] -= free;
    d.coins -= cost;
    const pool = ITEMS.filter((x) => poolOf(x).includes(c.pool) && (!slot || x.slot === slot));
    const res = [];
    for (let i = 0; i < n; i++) {
      const inst = makeItem(d, pickOne(pool).id, rollQuality(d, caseId));
      d.items.push(inst);
      res.push(inst);
    }
    bpTrack(d, 'cases', n);
    return res;
  });
  return json({ item: out(list[0]), items: list.map(out), inv: view(doc) });
}

/* ---------- надеть, замок ---------- */
async function equip(a, b) {
  const slot = String(b.slot || '');
  if (!SLOTS[slot]) return fail('bad_slot', 400);
  const u = b.u == null ? null : String(b.u);
  const [doc] = await change(a, (d) => {
    if (u) {
      const inst = d.items.find((x) => x.u === u);
      if (!inst || ITEM[inst.it].slot !== slot) throw new ApiError('no_item', 404);
      if (inst.listed) throw new ApiError('listed', 400);
    }
    d.eq[slot] = u;
  });
  return json({ inv: view(doc) });
}
async function lock(a, b) {
  const u = String(b.u || '');
  const [doc] = await change(a, (d) => {
    const inst = d.items.find((x) => x.u === u);
    if (!inst) throw new ApiError('no_item', 404);
    inst.lock = !inst.lock;
  });
  return json({ inv: view(doc) });
}

/* ---------- заработок ---------- */
async function earn(a, b) {
  const kind = String(b.kind || '');
  if (!['login', 'feed', 'toy', 'tap'].includes(kind)) return fail('bad_kind', 400);
  const [doc, got] = await change(a, (d) => {
    const day = freshDay(d);
    let g = 0;
    if (kind === 'login') {
      const t = today();
      if (d.login && d.login.d === t) return 0;
      const streak = d.login && d.login.d === yesterday() ? (d.login.streak || 0) + 1 : 1;
      d.login = { d: t, streak };
      g = Math.min(EARN.login.max, EARN.login.base + EARN.login.step * (streak - 1));
    } else if (kind === 'feed' || kind === 'toy') {
      const e = EARN[kind];
      if (day[kind] >= e.perDay) return 0;
      day[kind]++;
      g = e.each;
    } else if (kind === 'tap') {
      const n = Math.max(0, Math.min(20000, Math.floor(+b.n) || 0));
      day.taps += n;
      const due = Math.min(EARN.tap.perDay, Math.floor(day.taps / EARN.tap.per)) - day.tapGot;
      if (due > 0) { day.tapGot += due; g = due; }
    }
    d.coins += g;
    return g;
  });
  return json({ got, inv: view(doc) });
}

/** Обмен монет казино: сервер считает лимит и цену, монеты казино списывает сайт (они хранятся в его сохранении). */
async function exchange(a) {
  if (a.user && a.user.flag) return fail('flagged', 403);   // монеты под подозрением (guard.mjs)
  const e = EARN.exchange;
  const [doc, res] = await change(a, (d) => {
    const day = freshDay(d);
    if (day.ex >= e.perDay) throw new ApiError('exchange_limit', 400);
    const p = e.base * e.mult ** day.ex;
    day.ex++;
    // курс ×2 за звёзды: НДН коинов вдвое больше, цена и лимит те же
    const got = e.each * ((d.exUntil || 0) > Date.now() ? EXRATE.mult : 1);
    d.coins += got;
    bpTrack(d, 'ex');
    return { price: p, got };
  });
  return json({ got: res.got, price: res.price, inv: view(doc) });
}

/** Награды по облачному сохранению: НДН коины за уровни котэка и достижения, вещи за достижения. */
async function sync(a) {
  if (a.user && a.user.flag) return fail('flagged', 403);   // уровни и достижения из подозрительного сохранения не награждаем
  const save = (a.user && a.user.save) || {};
  const lvl = Math.max(1, Math.min(100, Math.floor(+(save.kotek && save.kotek.lvl)) || 1));
  const achIds = Object.keys((save.ach && typeof save.ach === 'object') ? save.ach : {}).filter((id) => /^[a-z0-9_]{1,24}$/.test(id)).slice(0, 200);
  const [doc, res] = await change(a, (d) => {
    const paid = (d.paid = d.paid || { lvl: 1, ach: [] });
    let g = 0;
    const items = [];
    if (lvl > paid.lvl) { g += EARN.lvl * (lvl - paid.lvl); paid.lvl = lvl; }
    const have = new Set(paid.ach);
    for (const id of achIds) {
      if (have.has(id)) continue;
      have.add(id);
      g += EARN.ach;
      for (const it of ITEMS) {
        if (it.ach === id && !d.items.some((x) => x.it === it.id)) {
          const inst = makeItem(d, it.id, 3, null, 'ach');
          d.items.push(inst);
          if (!d.eq[it.slot]) d.eq[it.slot] = inst.u;
          items.push(inst);
        }
      }
    }
    paid.ach = [...have];
    d.coins += g;
    return { got: g, items };
  });
  return json({ got: res.got, items: res.items.map(out), inv: view(doc) });
}

/* ---------- прокачка, разбор, перековка ---------- */
const findItem = (d, u, listedOk = false) => {
  const inst = d.items.find((x) => x.u === String(u || ''));
  if (!inst) throw new ApiError('no_item', 404);
  if (inst.listed && !listedOk) throw new ApiError('listed', 400);   // лот на рынке: сначала снять с продажи
  return inst;
};
async function upgrade(a, b) {
  const [doc, res] = await change(a, (d) => {
    const inst = findItem(d, b.u);
    if (inst.lvl >= QUALITIES[inst.q].maxLvl) throw new ApiError('max_lvl', 400);
    const cost = upCost(inst.lvl);
    if ((d.shards || 0) < cost.shards) throw new ApiError('no_shards', 400, { need: cost.shards - (d.shards || 0) });
    d.shards -= cost.shards;
    inst.spent = (inst.spent || 0) + cost.shards;
    inst.lvl++;
    bpTrack(d, 'up');
    let gain = null;
    if (inst.lvl % UPGRADE.subEvery === 0) {
      const subs = (inst.subs = inst.subs || []);
      const st = subs.length < MAX_SUBS ? freeStat(ITEM[inst.it].slot, subs) : null;
      if (st) { const v = rollStat(st); subs.push([st, v, 1]); gain = { st, v, isNew: true }; }
      else if (subs.length) {
        const sub = subs[randomInt(0, subs.length)];
        const v = rollStat(sub[0]);
        sub[1] = r1(sub[1] + v); sub[2] = (sub[2] || 1) + 1;
        gain = { st: sub[0], v, isNew: false };
      }
    }
    return { coins: cost.coins, gain, u: inst.u };
  });
  return json({ coins: res.coins, gain: res.gain, item: out(doc.items.find((x) => x.u === res.u)), inv: view(doc) });
}
/** Сколько осколков даст разбор вещи. */
const dismantleValue = (x) => QUALITIES[x.q].shards + Math.floor((x.spent || 0) * UPGRADE.refund);
async function dismantle(a, b) {
  const [doc, res] = await change(a, (d) => {
    const worn = new Set(Object.values(d.eq || {}).filter(Boolean));
    let list;
    if (b.u != null) {
      const inst = findItem(d, b.u);
      if (worn.has(inst.u)) throw new ApiError('equipped', 400);
      if (inst.lock) throw new ApiError('locked', 400);
      list = [inst];
    } else {
      const maxQ = Math.floor(+b.maxQ);
      if (!(maxQ >= 0 && maxQ < QUALITIES.length)) throw new ApiError('bad_q', 400);
      // разом — только свободные: не надетые, без замка и не те, что не продаются (эксклюзивы и награды)
      list = d.items.filter((x) => x.q <= maxQ && !x.lock && !x.listed && !worn.has(x.u) && !(ITEM[x.it] && ITEM[x.it].bound));
    }
    const ids = new Set(list.map((x) => x.u));
    const shards = list.reduce((s, x) => s + dismantleValue(x), 0);
    d.items = d.items.filter((x) => !ids.has(x.u));
    d.shards = (d.shards || 0) + shards;
    return { shards, n: list.length };
  });
  return json({ shards: res.shards, n: res.n, inv: view(doc) });
}
async function reroll(a, b) {
  const [doc] = await change(a, (d) => {
    const inst = findItem(d, b.u);
    const sub = (inst.subs || [])[Math.floor(+b.i)];
    if (!sub) throw new ApiError('no_sub', 404);
    if ((d.shards || 0) < UPGRADE.reroll) throw new ApiError('no_shards', 400, { need: UPGRADE.reroll - (d.shards || 0) });
    d.shards -= UPGRADE.reroll;
    let v = 0;
    for (let i = 0; i < (sub[2] || 1); i++) v += rollStat(sub[0]);
    sub[1] = r1(v);
  });
  return json({ inv: view(doc) });
}

/* ---------- эксклюзивы для модераторов за НДН коины ---------- */
async function modBuy(a, b) {
  if (!(await isModKey(a.key))) return fail('forbidden', 403);
  const it = ITEM[String(b.id || '')];
  if (!it || !it.star || !it.stars) return fail('no_item', 404);
  const price = it.stars * MOD_STAR_RATE;
  const [doc, inst] = await change(a, (d) => {
    if (d.items.some((x) => x.it === it.id && /^(star|mod):/.test(x.src || ''))) throw new ApiError('owned', 400);
    if (d.items.length >= INV_MAX) throw new ApiError('inv_full', 400);
    if (d.coins < price) throw new ApiError('no_coins', 400, { need: price - d.coins });
    d.coins -= price;
    const x = makeItem(d, it.id, 4, 0, 'mod:' + Date.now());
    d.items.push(x);
    return x;
  });
  await logMod(a.user.name, 'mod_buy', it.name, `${price} НДН коинов`);
  return json({ item: out(inst), price, inv: view(doc) });
}

/** Имя котэка из сохранения: до 20 символов, без переносов; по умолчанию «Хината». */
export const kotekName = (v) => String(v || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 20) || 'Хината';

/** Что надето у игрока: { skin: { it, q, lvl } | null, body: … } — для его карточки в рейтинге (social.mjs → player). */
export function outfitOf(doc) {
  const res = {};
  for (const slot of Object.keys(SLOTS)) {
    const x = doc && doc.eq && doc.eq[slot] && doc.items.find((i) => i.u === doc.eq[slot]);
    res[slot] = x && ITEM[x.it] ? { it: x.it, q: x.q, lvl: x.lvl || 0 } : null;
  }
  return res;
}

/* ---------- для других модулей ---------- */
/** Выдать вещи за звёзды по только что забранным покупкам (tg.mjs → claim). */
export async function grantStar(a, list) {
  if (!list.some((x) => /^(item_|ex2_|bp_)/.test(x.p || ''))) return [];
  const doc0 = await loadDoc(a);
  if (!doc0) return [];
  const [, got] = await change(a, (d) => {
    const res = [];
    for (const x of list) {
      if (/^bp_\d+$/.test(x.p || '')) {              // батлпасс: платная линия текущего сезона, один раз на покупку
        if ((d.star || []).includes(x.id)) continue;
        d.star = [...(d.star || []), x.id];
        bpPaidByStars(d, x.id);
        continue;
      }
      const offer = EXRATE.offers.find((o) => o.id === x.p);
      if (offer) {                                   // курс ×2: продлеваем срок, один раз на покупку
        if ((d.star || []).includes(x.id)) continue;
        d.exUntil = Math.max(Date.now(), d.exUntil || 0) + offer.days * 864e5;
        d.exBuys = [...(d.exBuys || []), { id: x.id, days: offer.days }];
        d.star = [...(d.star || []), x.id];
        continue;
      }
      if (!/^item_/.test(x.p || '')) continue;
      // вещь могла уже появиться при создании инвентаря — тогда только надеваем
      const inst = addStar(d, { ...x, c: x.c || Date.now() }) || d.items.find((i) => i.src === 'star:' + x.id);
      if (inst) { res.push(inst); d.eq[ITEM[inst.it].slot] = inst.u; }   // купленное за звёзды сразу надеваем
    }
    return res;
  });
  return got;
}
/** Возврат звёзд: вещь из этой покупки забирается, курс ×2 укорачивается на купленный срок. */
export async function revokeStar(key, purchaseId) {
  await mutateJSON(invStore(), key, (d) => {
    if (d.bp && d.bp.pid === purchaseId) {          // батлпасс: платная линия закрывается, забранное остаётся
      const next = structuredClone(d);
      return bpRevoke(next, purchaseId) ? next : undefined;
    }
    const ex = (d.exBuys || []).find((x) => x.id === purchaseId);
    if (ex) {
      const next = structuredClone(d);
      next.exUntil = Math.max(Date.now(), (next.exUntil || 0) - ex.days * 864e5);
      next.exBuys = next.exBuys.filter((x) => x.id !== purchaseId);
      return next;
    }
    const inst = d.items.find((x) => x.src === 'star:' + purchaseId);
    if (!inst) return undefined;
    const next = structuredClone(d);
    next.items = next.items.filter((x) => x.u !== inst.u);
    for (const s of Object.keys(next.eq)) if (next.eq[s] === inst.u) next.eq[s] = null;
    return next;
  }).catch(() => {});
}

/* ---------- роутер ---------- */
export async function invHandler(req, route) {
  const m = req.method;
  if (route === 'inv/catalog' && m === 'GET') {
    return new Response(JSON.stringify(CATALOG), {
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300' },
    });
  }
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  if (route === 'inv' && m === 'GET') {
    // заодно рассчитываемся по рынку: проданное — монеты, купленное — вещи, истёкшие лоты — назад в инвентарь
    const doc = await loadDoc(a);
    const s = await settle(a, doc);
    return json({ inv: view(s.doc || doc), sold: s.sold, returned: s.returned, got: s.got });
  }
  if (m !== 'POST') return fail('not_found', 404);
  const b = await body(req);
  if (route === 'inv/open') return openCase(a, b);
  if (route === 'inv/equip') return equip(a, b);
  if (route === 'inv/lock') return lock(a, b);
  if (route === 'inv/earn') return earn(a, b);
  if (route === 'inv/exchange') return exchange(a);
  if (route === 'inv/sync') return sync(a);
  if (route === 'inv/upgrade') return upgrade(a, b);
  if (route === 'inv/dismantle') return dismantle(a, b);
  if (route === 'inv/reroll') return reroll(a, b);
  if (route === 'inv/mod-buy') return modBuy(a, b);
  return fail('not_found', 404);
}
