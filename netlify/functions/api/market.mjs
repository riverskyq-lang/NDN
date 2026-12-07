/*
 * Рынок: игроки продают друг другу вещи за НДН коины. Правила (комиссия, лимиты, доступ) — MARKET в catalog.mjs.
 *
 *   GET  /api/market                         → { list, avg, rules, me? } — лоты без истёкших, средние цены, мои лоты и доступ
 *   POST /api/market/sell   (auth) { u, price } → { lot, inv }        — выставить вещь (она остаётся у продавца с пометкой listed)
 *   POST /api/market/cancel (auth) { id }       → { inv }             — снять с продажи
 *   POST /api/market/buy    (auth) { id }       → { item, price, inv } — купить
 *
 * ndn-market/all → {
 *   list: [{ id, k, n, item, price, at, exp }]                — лоты (k — ключ продавца, n — ник, item — копия вещи)
 *   done: [{ id, k, n, b, bn, item, price, fee, at, sp, bp }] — сделки, по которым ещё не рассчитались до конца
 *                                                               (sp — продавец получил монеты, bp — покупатель получил вещь)
 *   hist: [{ it, q, w, lvl, price, at }]                       — последние продажи, для средней цены
 * }
 * Сделка — три шага, каждый можно повторить без вреда:
 *   1) у покупателя НДН коины откладываются (holds), 2) лот атомарно переезжает из list в done,
 *   3) покупатель получает копию вещи, продавец — монеты минус комиссия (сгорает), а его вещь с пометкой listed удаляется.
 * Если что-то оборвалось посередине, settle() при следующем заходе игрока доделывает сделку или возвращает отложенное.
 * Пока сделка не закрыта, вещь продавца заперта (listed), поэтому продать или разобрать её второй раз нельзя.
 */
import { randomBytes } from 'node:crypto';
import { store, json, fail, body, auth, mutateJSON, ApiError } from './lib.mjs';
import { ITEM, QUALITIES, INV_MAX, MARKET, SLOTS } from './catalog.mjs';
import { loadDoc, change, view, out, freshDay } from './inv.mjs';
import { bpTrack } from './bp.mjs';

const mstore = () => store('ndn-market');
const invStore = () => store('ndn-inv');
const EMPTY = { list: [], done: [], hist: [] };
const STALE = 60e3;               // через минуту незаконченный шаг считаем оборванным и доделываем
const newId = () => 'm' + Date.now().toString(36) + randomBytes(3).toString('hex');

async function readMarket() {
  return (await mstore().get('all', { type: 'json' })) || EMPTY;
}
/** Изменить рынок: fn(d) меняет копию на месте; вернула false — ничего не записываем. */
async function mutMarket(fn) {
  let res;
  const doc = await mutateJSON(mstore(), 'all', (cur) => {
    const d = structuredClone(cur || EMPTY);
    d.list = (d.list || []).filter((x) => x.exp > Date.now());   // истёкшие лоты просто пропадают — вещи вернёт settle()
    d.done = (d.done || []).filter((x) => !(x.sp && x.bp) && Date.now() - x.at < 30 * 864e5);
    d.hist = d.hist || [];
    res = fn(d);
    return res === false ? undefined : d;
  }, { create: true });
  return [doc, res];
}

/** Можно ли торговать: котэк от MARKET.minLvl и аккаунт старше MARKET.minAgeDays (на стенде возраст не проверяем). */
function access(a) {
  if (a.user.flag) return { ok: false, why: 'flag' };      // подозрительное сохранение (guard.mjs) — пока модератор не разберётся
  const lvl = Number(a.user.save && a.user.save.kotek && a.user.save.kotek.lvl) || 0;
  const minAge = process.env.NDN_STAND ? 0 : MARKET.minAgeDays * 864e5;
  const age = Date.now() - (a.user.createdAt || Date.now());
  if (lvl < MARKET.minLvl) return { ok: false, why: 'lvl', need: MARKET.minLvl, lvl };
  if (age < minAge) return { ok: false, why: 'age', days: Math.ceil((minAge - age) / 864e5) };
  return { ok: true };
}
function mustAccess(a) {
  const r = access(a);
  if (!r.ok) throw new ApiError(r.why === 'flag' ? 'flagged' : r.why === 'lvl' ? 'market_lvl' : 'market_age', 403, r);
}

/** Средняя цена последних продаж по вещи и качеству: { 'вещь:качество': [средняя, сколько продаж] }. */
function averages(hist) {
  const acc = {};
  for (const h of hist) {
    const k = h.it + ':' + h.q;
    (acc[k] = acc[k] || [0, 0]);
    acc[k][0] += h.price; acc[k][1]++;
  }
  return Object.fromEntries(Object.entries(acc).map(([k, [s, n]]) => [k, [Math.round(s / n), n]]));
}
const lotOut = (x) => ({ id: x.id, n: x.n, price: x.price, at: x.at, exp: x.exp, item: out(x.item) });

/* ---------- расчёты: доделать сделки игрока ---------- */
/** Копия купленной вещи для покупателя: новый u, источник — рынок. */
function copyFor(d, item) {
  d.seq = (d.seq || 0) + 1;
  const { listed, listedAt, lock, u, src, ...rest } = item;
  return { ...rest, u: d.seq.toString(36), at: Date.now(), src: 'market' };
}
/**
 * Довести до конца всё, что касается этого игрока. doc — его инвентарь (уже загружен).
 * Возвращает { doc?, sold: [{ it, q, price, got }], returned: n, got: [вещь] } — что произошло сейчас.
 */
export async function settle(a, doc) {
  const res = { sold: [], returned: 0, got: [] };
  const now = Date.now();
  const listed = doc.items.filter((x) => x.listed);
  const holds = doc.holds || [];
  if (!listed.length && !holds.length) return res;
  const m = await readMarket();
  const inList = new Set(m.list.filter((x) => x.exp > now).map((x) => x.id));
  const dealOf = new Map((m.done || []).map((x) => [x.id, x]));
  // есть ли что доделывать — иначе ничего не пишем
  const todo = listed.some((x) => dealOf.has(x.listed) || (!inList.has(x.listed) && now - (x.listedAt || 0) > STALE))
    || holds.some((h) => dealOf.has(h.id) || now - h.at > STALE);
  if (!todo) return res;
  const paidOut = new Set(), delivered = new Set();
  const next = await mutateJSON(invStore(), a.key, (cur) => {
    const d = structuredClone(cur);
    res.sold = []; res.returned = 0; res.got = [];
    paidOut.clear(); delivered.clear();
    let dirty = false;
    // продавец: проданное — монеты минус комиссия, снятое или истёкшее — назад в инвентарь
    for (const inst of d.items.filter((x) => x.listed)) {
      const deal = dealOf.get(inst.listed);
      if (deal && deal.k === a.key) {
        if (!deal.sp) {
          const got = deal.price - deal.fee;
          d.coins += got;
          bpTrack(d, 'market');
          res.sold.push({ it: inst.it, q: inst.q, price: deal.price, got });
          d.sales = [{ it: inst.it, q: inst.q, price: deal.price, got, at: deal.at }, ...(d.sales || [])].slice(0, 20);
        }
        d.items = d.items.filter((x) => x.u !== inst.u);
        paidOut.add(deal.id);
        dirty = true;
      } else if (!inList.has(inst.listed) && now - (inst.listedAt || 0) > STALE) {
        delete inst.listed; delete inst.listedAt;
        res.returned++;
        dirty = true;
      }
    }
    // покупатель: оплаченное — вещь, оборванная покупка (дольше минуты без сделки) — монеты назад
    for (const h of [...(d.holds || [])]) {
      const deal = dealOf.get(h.id);
      if (deal && deal.b === a.key) {
        if (!deal.bp) { const x = copyFor(d, deal.item); d.items.push(x); res.got.push(x); bpTrack(d, 'market'); }
        d.holds = d.holds.filter((x) => x.id !== h.id);
        delivered.add(deal.id);
        dirty = true;
      } else if (now - h.at > STALE) {
        d.coins += h.price;
        d.holds = d.holds.filter((x) => x.id !== h.id);
        dirty = true;
      }
    }
    return dirty ? d : undefined;
  });
  if (paidOut.size || delivered.size) {
    await mutMarket((md) => {
      let changed = false;
      for (const x of md.done) {
        if (paidOut.has(x.id) && x.k === a.key && !x.sp) { x.sp = true; changed = true; }
        if (delivered.has(x.id) && x.b === a.key && !x.bp) { x.bp = true; changed = true; }
      }
      if (!changed) return false;
      md.done = md.done.filter((x) => !(x.sp && x.bp));
    }).catch((e) => console.error('market mark', e));
  }
  res.doc = next;
  return res;
}

/** Расчёт с продавцом сразу после покупки (без его захода): по ключу, без сессии. */
async function settleSeller(key, dealId) {
  const st = invStore();
  const cur = await st.get(key, { type: 'json' });
  if (!cur) return;                                  // продавца нет (удалён) — монеты сгорят вместе со сделкой
  const m = await readMarket();
  const deal = (m.done || []).find((x) => x.id === dealId);
  if (!deal || deal.sp) return;
  await mutateJSON(st, key, (d) => {
    const inst = d.items.find((x) => x.listed === dealId);
    if (!inst) return undefined;                     // уже рассчитались
    const n = structuredClone(d);
    n.items = n.items.filter((x) => x.u !== inst.u);
    n.coins += deal.price - deal.fee;
    bpTrack(n, 'market');
    n.sales = [{ it: inst.it, q: inst.q, price: deal.price, got: deal.price - deal.fee, at: Date.now() }, ...(n.sales || [])].slice(0, 20);
    return n;
  });
  await mutMarket((md) => {
    const x = md.done.find((y) => y.id === dealId);
    if (!x) return false;
    x.sp = true;
    md.done = md.done.filter((y) => !(y.sp && y.bp));
  });
}

/** Удалённый аккаунт: его лоты снимаем с рынка (вещи останутся в инвентаре в корзине, settle() их вернёт при восстановлении). */
export async function dropListings(key) {
  await mutMarket((d) => {
    const before = d.list.length;
    d.list = d.list.filter((x) => x.k !== key);
    return d.list.length === before ? false : undefined;
  }).catch(() => {});
}

/* ---------- действия ---------- */
async function sell(a, b) {
  mustAccess(a);
  const price = Math.floor(Number(b.price));
  if (!Number.isFinite(price) || price < 1 || price > MARKET.maxPrice) return fail('bad_price', 400, { max: MARKET.maxPrice });
  const id = newId();
  const now = Date.now();
  const [, snap] = await change(a, (d) => {
    const inst = d.items.find((x) => x.u === String(b.u || ''));
    if (!inst) throw new ApiError('no_item', 404);
    const it = ITEM[inst.it];
    if (!it || (it.bound && !inst.tr)) throw new ApiError('bound', 400);      // эксклюзивы и награды не продаются (кроме вещей из батлпасса)
    if (inst.listed) throw new ApiError('listed', 400);
    if (Object.values(d.eq || {}).includes(inst.u)) throw new ApiError('equipped', 400);
    if (d.items.filter((x) => x.listed).length >= MARKET.maxMine) throw new ApiError('market_mine', 400, { max: MARKET.maxMine });
    inst.listed = id; inst.listedAt = now;
    const { listed, listedAt, lock, ...item } = inst;
    return item;
  });
  try {
    await mutMarket((d) => {
      if (d.list.length >= MARKET.maxTotal) throw new ApiError('market_full', 400);
      d.list.unshift({ id, k: a.key, n: a.user.name, item: snap, price, at: now, exp: now + MARKET.days * 864e5 });
    });
  } catch (e) {
    // лот не встал — снимаем пометку, вещь снова свободна
    await change(a, (d) => { const x = d.items.find((y) => y.listed === id); if (x) { delete x.listed; delete x.listedAt; } });
    throw e;
  }
  const doc = await loadDoc(a);
  return json({ lot: { id, price, exp: now + MARKET.days * 864e5 }, inv: view(doc) });
}

async function cancel(a, b) {
  const id = String(b.id || '');
  const m = await readMarket();
  if ((m.done || []).some((x) => x.id === id && x.k === a.key)) {
    const doc = await loadDoc(a);
    const s = await settle(a, doc);
    return fail('sold', 409, { inv: view(s.doc || doc), sold: s.sold });
  }
  await mutMarket((d) => {
    const before = d.list.length;
    d.list = d.list.filter((x) => !(x.id === id && x.k === a.key));
    return d.list.length === before ? false : undefined;
  });
  // лот снят (или его уже не было) — освобождаем вещь
  const [doc] = await change(a, (d) => {
    const x = d.items.find((y) => y.listed === id);
    if (!x) return undefined;
    delete x.listed; delete x.listedAt;
  });
  return json({ inv: view(doc) });
}

async function buy(a, b) {
  mustAccess(a);
  const id = String(b.id || '');
  const m = await readMarket();
  const lot = m.list.find((x) => x.id === id && x.exp > Date.now());
  if (!lot) return fail('gone', 404);
  if (lot.k === a.key) return fail('own_lot', 400);
  // 1) откладываем монеты
  await change(a, (d) => {
    const day = freshDay(d);
    if ((day.buys || 0) >= MARKET.buysPerDay) throw new ApiError('buy_limit', 400, { max: MARKET.buysPerDay });
    if (d.items.length >= INV_MAX) throw new ApiError('inv_full', 400);
    if (d.coins < lot.price) throw new ApiError('no_coins', 400, { need: lot.price - d.coins });
    d.coins -= lot.price;
    d.holds = [...(d.holds || []), { id, price: lot.price, at: Date.now() }];
    day.buys = (day.buys || 0) + 1;
  });
  // 2) лот атомарно переезжает в сделки — кто первый, того и вещь
  const fee = Math.floor(lot.price * MARKET.fee);
  let won = false;
  try {
    await mutMarket((d) => {
      const i = d.list.findIndex((x) => x.id === id);
      if (i < 0) { won = false; return false; }
      const L = d.list[i];
      d.list.splice(i, 1);
      d.done.push({ id, k: L.k, n: L.n, b: a.key, bn: a.user.name, item: L.item, price: L.price, fee, at: Date.now(), sp: false, bp: false });
      d.hist = [{ it: L.item.it, q: L.item.q, w: L.item.w, lvl: L.item.lvl || 0, price: L.price, at: Date.now() }, ...d.hist].slice(0, MARKET.hist);
      won = true;
    });
  } catch (e) {
    won = false;
  }
  if (!won) {
    // не успели: возвращаем отложенное
    await change(a, (d) => {
      const h = (d.holds || []).find((x) => x.id === id);
      if (!h) return undefined;
      d.coins += h.price;
      d.holds = d.holds.filter((x) => x.id !== id);
      const day = freshDay(d);
      if (day.buys > 0) day.buys--;
    });
    return fail('gone', 404);
  }
  // 3) вещь покупателю, монеты продавцу
  const doc0 = await loadDoc(a);
  const s = await settle(a, doc0);
  await settleSeller(lot.k, id).catch((e) => console.error('settleSeller', e));
  const doc = s.doc || (await loadDoc(a));
  return json({ item: s.got[0] ? out(s.got[0]) : null, price: lot.price, inv: view(doc) });
}

/* ---------- роутер ---------- */
export async function marketHandler(req, route) {
  const m = req.method;
  if (route === 'market' && m === 'GET') {
    const a = await auth(req);
    const md = await readMarket();
    const now = Date.now();
    const live = md.list.filter((x) => x.exp > now);
    const res = {
      list: live.map(lotOut),
      avg: averages(md.hist || []),
      rules: { ...MARKET, slots: Object.keys(SLOTS), qualities: QUALITIES.length },
    };
    if (a) {
      const doc = await loadDoc(a);
      const s = await settle(a, doc);
      const d = s.doc || doc;
      const day = d.day && d.day.d === freshDay(structuredClone(d)).d ? d.day : { buys: 0 };
      res.me = {
        key: a.key, access: access(a), buys: day.buys || 0,
        lots: live.filter((x) => x.k === a.key).map((x) => x.id),
        sold: s.sold, returned: s.returned, got: s.got.map(out), inv: view(d),
      };
    }
    return json(res);
  }
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  if (m !== 'POST') return fail('not_found', 404);
  const b = await body(req);
  if (route === 'market/sell') return sell(a, b);
  if (route === 'market/cancel') return cancel(a, b);
  if (route === 'market/buy') return buy(a, b);
  return fail('not_found', 404);
}
