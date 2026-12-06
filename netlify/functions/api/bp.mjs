/*
 * Батлпасс: сезоны по 10 дней, 50 уровней, бесплатная и платная линии. Настройки, награды и задания — BP, BP_LINES,
 * BP_TASKS, BP_SEASON в catalog.mjs. Всё считает сервер: опыт, задания, какие награды забраны.
 *
 *   GET  /api/bp                         → { season, me? }        — сезон и состояние игрока (без записи)
 *   POST /api/bp/sync  (auth) { d, c }   → { me, got, inv }       — заход за день (опыт за вход), счётчики сайта за день d,
 *                                                                   опыт за задания; got — награды прошлого сезона, пришедшие сами
 *   POST /api/bp/claim (auth) { t?, l? } → { got, apply, inv }    — забрать награду уровня l линии t ('f' | 'p'), без них — все;
 *                                                                   apply — то, что зачисляет сайт (монеты казино, корм, мультитап, уровень котэка)
 *   POST /api/bp/buy   (auth)            → { inv }                — платная линия за НДН коины
 *   POST /api/bp/level (auth)            → { inv }                — купить уровень за НДН коины
 * Платная линия за звёзды — товар bp_<сезон> в tg.mjs (выдача — grantStar в inv.mjs → bpPaidByStars).
 *
 * В документе инвентаря (ndn-inv):
 *   bp: { s — сезон, xp — опыт, paid — 0 | 'ndn' | 'stars', pid? — id покупки за звёзды,
 *         cf, cp — забранные уровни бесплатной и платной линий, lb — куплено уровней, ab — выдано бонусов после 50-го,
 *         d — день (по Киеву), dc — счётчики дня, dd — выполненные задания дня, sc — счётчики сезона, sd — выполненные сезонные,
 *         ld — день, за который уже дали опыт за вход }
 *   bpq: [{ k, v, s, srv? }] — награды закончившегося сезона, которые игрок не забрал: выдаются сами при смене сезона,
 *         сайт получает их в bp/sync (srv: 1 — уже выдал сервер, сайт только показывает).
 * Счётчики: cases, ex, market, up, days считает сервер (bpTrack); остальные присылает сайт (с потолками, только рост),
 * tile и blk — рекорды за игру (берётся максимум).
 */
import { json, fail, body, auth, ApiError, kyivDay, dayNum, dayStr, kyivMidnight } from './lib.mjs';
import { BP, BP_LINES, BP_TASKS, BP_SEASON } from './catalog.mjs';
import { change, loadDoc, view, makeItem } from './inv.mjs';

const TASK = Object.fromEntries(BP_TASKS.map((x) => [x.id, x]));
// что присылает сайт и сколько за день можно прислать (защита от мусора)
const CLIENT = { bets: 20000, wins: 20000, x10: 2000, x50: 2000, taps: 200000, feed: 100, roul: 5000, rr3: 100, mini: 1e8, wheel: 100, tile: 1 << 17, blk: 1e8 };
const RECORD = new Set(['tile', 'blk']);

/* ---------- сезон ---------- */
/** Текущий сезон: n — номер (0 — ещё не начались), день по Киеву, когда кончается. */
export function season(t = Date.now()) {
  const day = kyivDay(t);
  const i = dayNum(day) - dayNum(BP.start);
  if (i < 0) return { n: 0, day, startsAt: kyivMidnight(BP.start) };
  const n = Math.floor(i / BP.days) + 1;
  const first = dayNum(BP.start) + (n - 1) * BP.days;
  const end = dayStr(first + BP.days);
  return { n, day, start: dayStr(first), end, endsAt: kyivMidnight(end), dayOf: (i % BP.days) + 1 };
}
/** Задания дня — одни на всех, меняются каждый день: первые BP.daily — всем, следующие BP.elite — платной линии. */
export function tasksOf(day) {
  let a = (dayNum(day) * 2654435761) >>> 0;
  const rnd = () => {                                   // mulberry32: одинаковый порядок на любом сервере
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const ids = BP_TASKS.map((x) => x.id);
  for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
  // два задания на один и тот же счётчик в один день — скучно: оставляем по одному
  const seen = new Set(), pick = [];
  for (const id of ids) if (!seen.has(TASK[id].c)) { seen.add(TASK[id].c); pick.push(id); }
  return { daily: pick.slice(0, BP.daily), elite: pick.slice(BP.daily, BP.daily + BP.elite) };
}

/* ---------- состояние ---------- */
const fresh = (s) => ({ s, xp: 0, paid: 0, cf: [], cp: [], lb: 0, ab: 0, d: '', dc: {}, dd: [], sc: {}, sd: [], ld: '' });
export const lvlOf = (bp) => Math.min(BP.levels, Math.floor((bp.xp || 0) / BP.xp));

/** Выдать одну награду: серверное — сразу в документ, остальное — в apply для сайта. Вещь возвращается. */
function give(d, [k, v, q], s, apply) {
  if (k === 'ndn') d.coins += v;
  else if (k === 'shards') d.shards = (d.shards || 0) + v;
  else if (k === 'case') { d.free = d.free || {}; d.free[v] = (d.free[v] || 0) + 1; }
  else if (k === 'item') {
    const x = makeItem(d, v, q, null, 'bp:' + s);
    x.tr = 1;                                           // из батлпасса — можно продать на рынке
    d.items.push(x);
    return x;
  } else apply.push({ k, v });
  return null;
}
/** Сезон закончился: всё, что игрок открыл, но не забрал, выдаётся само. */
function autoClaim(d, bp) {
  const lvl = lvlOf(bp), q = (d.bpq = d.bpq || []);
  for (let l = 1; l <= lvl; l++) {
    for (const t of bp.paid ? ['f', 'p'] : ['f']) {
      const list = t === 'f' ? bp.cf : bp.cp;
      if (list.includes(l)) continue;
      list.push(l);
      for (const r of BP_LINES[t][l]) {
        const apply = [];
        const x = give(d, r, bp.s, apply);
        if (apply.length) q.push({ ...apply[0], s: bp.s });
        else q.push({ k: r[0], v: x ? x.it : r[1], q: r[2], s: bp.s, srv: 1 });
      }
    }
  }
  d.bpq = q.slice(-200);
}
/** Привести батлпасс к текущему сезону и дню. Возвращает сезон или null, если сезоны ещё не начались. */
export function roll(d, t = Date.now()) {
  const S = season(t);
  if (!S.n) return null;
  if (!d.bp || d.bp.s !== S.n) {
    if (d.bp && typeof d.bp.s === 'number') autoClaim(d, d.bp);
    d.bp = fresh(S.n);
  }
  if (d.bp.d !== S.day) { d.bp.d = S.day; d.bp.dc = {}; d.bp.dd = []; }
  return S;
}
/** Опыт за выполненные задания и бонусы после последнего уровня. */
function evalTasks(d) {
  const bp = d.bp;
  const T = tasksOf(bp.d);
  for (const id of [...T.daily, ...(bp.paid ? T.elite : [])]) {
    const t = TASK[id];
    if (!bp.dd.includes(id) && (bp.dc[t.c] || 0) >= t.n) { bp.dd.push(id); bp.xp += BP.taskXp; }
  }
  for (const t of BP_SEASON) {
    if (!bp.sd.includes(t.id) && (bp.sc[t.c] || 0) >= t.n) { bp.sd.push(t.id); bp.xp += BP.seasonXp; }
  }
  const extra = Math.floor(Math.max(0, bp.xp - BP.levels * BP.xp) / BP.after.xp);
  if (extra > (bp.ab || 0)) { d.coins += (extra - (bp.ab || 0)) * BP.after.ndn; bp.ab = extra; }
}
/** Счётчик, который ведёт сервер (cases, ex, market, up): вызывается внутри изменения инвентаря. */
export function bpTrack(d, c, n = 1) {
  if (!roll(d)) return;
  const bp = d.bp;
  bp.dc[c] = (bp.dc[c] || 0) + n;
  bp.sc[c] = (bp.sc[c] || 0) + n;
  evalTasks(d);
}
/** Счётчики дня от сайта: только рост (или новый рекорд), с потолками. */
function applyClient(d, c) {
  const bp = d.bp;
  for (const [k, cap] of Object.entries(CLIENT)) {
    if (!(k in c)) continue;
    const v = Math.max(0, Math.min(cap, Math.floor(+c[k]) || 0));
    if (RECORD.has(k)) {
      if (v > (bp.dc[k] || 0)) bp.dc[k] = v;
      if (v > (bp.sc[k] || 0)) bp.sc[k] = v;
    } else if (v > (bp.dc[k] || 0)) {
      bp.sc[k] = (bp.sc[k] || 0) + v - (bp.dc[k] || 0);
      bp.dc[k] = v;
    }
  }
}
/** Платная линия за звёзды (покупка пришла через shop/claim). Уже куплена — НДН коинами по цене пасса. */
export function bpPaidByStars(d, pid) {
  if (!roll(d)) { d.coins += BP.ndn; return; }
  if (d.bp.paid) { d.coins += BP.ndn; return; }
  d.bp.paid = 'stars';
  d.bp.pid = pid;
  evalTasks(d);
}
/** Возврат звёзд за пасс: платная линия закрывается, уже забранное остаётся. */
export function bpRevoke(d, pid) {
  if (!d.bp || d.bp.pid !== pid || d.bp.paid !== 'stars') return false;
  d.bp.paid = 0;
  return true;
}

/** Что видит сайт (в каждом ответе с инвентарём). Документ не меняется: старый день или сезон показываются чистыми. */
export function bpView(d) {
  const S = season();
  if (!S.n) return { n: 0, startsAt: S.startsAt };
  const bp = d.bp && d.bp.s === S.n ? d.bp : fresh(S.n);
  const now = bp.d === S.day;
  return {
    n: S.n, day: S.day, endsAt: S.endsAt, dayOf: S.dayOf, xp: bp.xp, lvl: lvlOf(bp), paid: !!bp.paid,
    cf: bp.cf, cp: bp.cp, lb: bp.lb || 0, dc: now ? bp.dc : {}, dd: now ? bp.dd : [], sc: bp.sc, sd: bp.sd,
    tasks: tasksOf(S.day), login: bp.ld === S.day, old: !!(d.bp && d.bp.s !== S.n), q: (d.bpq || []).length,
  };
}

/* ---------- действия ---------- */
const need = (d) => { if (!roll(d)) throw new ApiError('bp_off', 400); return d.bp; };

async function sync(a, b) {
  const c = b && typeof b.c === 'object' && b.c ? b.c : {};
  const cd = String((b && b.d) || '');
  const [doc, got] = await change(a, (d) => {
    // счётчики за вчера (казино было открыто через полночь) засчитываем, пока день ещё не сменился
    if (d.bp && d.bp.s === season().n && d.bp.d && cd === d.bp.d && d.bp.d !== kyivDay()) { applyClient(d, c); evalTasks(d); }
    const bp = need(d);
    if (bp.ld !== bp.d) { bp.ld = bp.d; bp.xp += BP.login; bp.sc.days = (bp.sc.days || 0) + 1; }
    if (cd === bp.d) applyClient(d, c);
    evalTasks(d);
    const q = d.bpq || [];
    delete d.bpq;
    return q;
  });
  return json({ got, inv: view(doc) });
}

async function claim(a, b) {
  const t = b.t === 'p' || b.t === 'f' ? b.t : null;
  const l = Math.floor(+b.l) || 0;
  const [doc, res] = await change(a, (d) => {
    const bp = need(d), lvl = lvlOf(bp), got = [], apply = [];
    const take = (tr, L) => {
      const list = tr === 'f' ? bp.cf : bp.cp;
      if (L < 1 || L > lvl || list.includes(L) || (tr === 'p' && !bp.paid)) return;
      list.push(L);
      for (const r of BP_LINES[tr][L]) {
        const x = give(d, r, bp.s, apply);
        got.push(x ? { k: 'item', v: x.it, q: x.q, u: x.u } : { k: r[0], v: r[1] });
      }
    };
    if (t) {
      if (l > lvl) throw new ApiError('bp_locked', 400);
      if (t === 'p' && !bp.paid) throw new ApiError('bp_not_paid', 400);
      take(t, l);
    } else {
      for (let L = 1; L <= lvl; L++) { take('f', L); take('p', L); }
    }
    if (!got.length) throw new ApiError('bp_nothing', 400);
    return { got, apply };
  });
  return json({ got: res.got, apply: res.apply, inv: view(doc) });
}

async function buy(a) {
  const [doc] = await change(a, (d) => {
    const bp = need(d);
    if (bp.paid) throw new ApiError('bp_paid', 400);
    if (d.coins < BP.ndn) throw new ApiError('no_coins', 400, { need: BP.ndn - d.coins });
    d.coins -= BP.ndn;
    bp.paid = 'ndn';
    evalTasks(d);                                     // задания для платного, выполненные раньше, засчитываются сразу
  });
  return json({ inv: view(doc) });
}

async function buyLevel(a) {
  const [doc] = await change(a, (d) => {
    const bp = need(d);
    if ((bp.lb || 0) >= BP.buyLevel.max) throw new ApiError('bp_level_limit', 400, { max: BP.buyLevel.max });
    if (lvlOf(bp) >= BP.levels) throw new ApiError('bp_max', 400);
    if (d.coins < BP.buyLevel.ndn) throw new ApiError('no_coins', 400, { need: BP.buyLevel.ndn - d.coins });
    d.coins -= BP.buyLevel.ndn;
    bp.xp += BP.xp;
    bp.lb = (bp.lb || 0) + 1;
    evalTasks(d);
  });
  return json({ inv: view(doc) });
}

/* ---------- роутер ---------- */
export async function bpHandler(req, route) {
  const m = req.method;
  if (route === 'bp' && m === 'GET') {
    const a = await auth(req);
    const S = season();
    return json({ season: S, me: a ? bpView(await loadDoc(a)) : null });
  }
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  if (m !== 'POST') return fail('not_found', 404);
  const b = await body(req);
  if (route === 'bp/sync') return sync(a, b);
  if (route === 'bp/claim') return claim(a, b);
  if (route === 'bp/buy') return buy(a);
  if (route === 'bp/level') return buyLevel(a);
  return fail('not_found', 404);
}
