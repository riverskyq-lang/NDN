/*
 * Карточные игры на сервере: блэкджек и подкидной дурак.
 * Карта — строка «ранг+масть»: 'TS' = десятка пик, 'AH' = туз червей. Масти: S H D C.
 * Все функции меняют объект стола (room) на месте; ApiError — недопустимое действие.
 */
import { randomInt } from 'node:crypto';
import { ApiError } from './lib.mjs';

const SUITS = ['S', 'H', 'D', 'C'];
const ALL_RANKS = '23456789TJQKA';
const rv = (c) => ALL_RANKS.indexOf(c[0]);

export function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function deckOf(size) {
  const ranks = size === 24 ? '9TJQKA' : size === 36 ? '6789TJQKA' : ALL_RANKS;
  const d = [];
  for (const s of SUITS) for (const r of ranks) d.push(r + s);
  return d;
}

const now = () => Date.now();
const BOT_NAMES = ['Барсик', 'Мурка', 'Пушок', 'Котэк', 'Бильярдный кот', 'Черныш'];
export const isActiveHuman = (p, t = now()) => !p.bot && t - (p.seen || 0) < 30e3;

export function log(room, text) {
  room.log = (room.log || []).concat({ t: now(), text }).slice(-8);
}
export function ledger(room, pid, r, patch) {
  if (pid.startsWith('bot')) return;
  const list = (room.ledger[pid] = room.ledger[pid] || []);
  let e = list.find((x) => x.r === r);
  if (!e) { e = { r, stake: 0, payout: null, game: room.game }; list.push(e); }
  Object.assign(e, patch);
  if (list.length > 6) list.splice(0, list.length - 6);
}
const nameOf = (room, pid) => (room.players.find((p) => p.id === pid) || {}).name || 'Игрок';

/* =========================================================
   БЛЭКДЖЕК
   ========================================================= */
const BJ_TURN = 25e3, BJ_BETS = 12e3, BJ_PAUSE = 7e3;

export function bjTotal(cards) {
  let t = 0, aces = 0;
  for (const c of cards) {
    const r = c[0];
    if (r === 'A') { t += 11; aces++; } else if ('TJQK'.includes(r)) t += 10; else t += +r;
  }
  while (t > 21 && aces) { t -= 10; aces--; }
  return t;
}
const isBJ = (cards) => cards.length === 2 && bjTotal(cards) === 21;

function bjShoe(g, decks) {
  const shoe = [];
  for (let i = 0; i < decks; i++) shoe.push(...deckOf(52));
  g.shoe = shuffle(shoe);
  g.shoeSize = shoe.length;
}
const draw = (g) => g.shoe.pop();

export function bjInit(room) {
  room.phase = 'betting';
  room.round = 1;
  room.g = { shoe: [], shoeSize: 0, dealer: [], seats: {}, order: [], turn: -1, deadline: 0, betDeadline: 0, doneAt: 0 };
  bjShoe(room.g, room.settings.decks);
}

function bjDeal(room) {
  const g = room.g;
  if (g.shoe.length < Math.max(20, g.shoeSize * 0.25)) { bjShoe(g, room.settings.decks); log(room, 'Шуз перемешан'); }
  g.order = room.players.filter((p) => g.seats[p.id]).map((p) => p.id);
  for (const pid of g.order) g.seats[pid].hand = [draw(g), draw(g)];
  g.dealer = [draw(g), draw(g)];
  room.phase = 'playing';
  const peek = 'TJQKA'.includes(g.dealer[0][0]);
  if (peek && isBJ(g.dealer)) { log(room, 'У дилера блэкджек'); return bjResolve(room); }
  for (const pid of g.order) if (isBJ(g.seats[pid].hand)) g.seats[pid].st = 'bj';
  g.turn = -1;
  bjNext(room);
}
function bjNext(room) {
  const g = room.g;
  let i = g.turn + 1;
  while (i < g.order.length && g.seats[g.order[i]].st !== 'play') i++;
  if (i >= g.order.length) return bjResolve(room, true);
  g.turn = i;
  g.deadline = now() + BJ_TURN;
}
function bjResolve(room, dealerPlays) {
  const g = room.g;
  const anyAlive = g.order.some((pid) => ['stand', 'double'].includes(g.seats[pid].st));
  if (dealerPlays && anyAlive) while (bjTotal(g.dealer) < 17) g.dealer.push(draw(g));
  const d = bjTotal(g.dealer), dBJ = isBJ(g.dealer);
  for (const pid of g.order) {
    const s = g.seats[pid], p = bjTotal(s.hand);
    let res, pay;
    if (s.st === 'bust') { res = 'lose'; pay = 0; }
    else if (isBJ(s.hand)) { res = dBJ ? 'push' : 'bj'; pay = dBJ ? s.bet : Math.floor(s.bet * 2.5); }
    else if (dBJ) { res = 'lose'; pay = 0; }
    else if (d > 21 || p > d) { res = 'win'; pay = s.bet * 2; }
    else if (p === d) { res = 'push'; pay = s.bet; }
    else { res = 'lose'; pay = 0; }
    s.res = res; s.payout = pay; s.done = true;
    ledger(room, pid, room.round, { payout: pay });
  }
  g.turn = -1;
  room.phase = 'done';
  g.doneAt = now() + BJ_PAUSE;
}

export function bjAct(room, pid, a) {
  const g = room.g;
  if (a.type === 'bet') {
    if (room.phase !== 'betting') throw new ApiError('not_now');
    if (g.seats[pid]) throw new ApiError('already_bet');
    const amount = Math.floor(+a.amount);
    if (!(amount >= 10 && amount <= 1e12)) throw new ApiError('bad_bet');
    g.seats[pid] = { bet: amount, hand: [], st: 'play' };
    ledger(room, pid, room.round, { stake: amount });
    if (!g.betDeadline) g.betDeadline = now() + BJ_BETS;
    const waiting = room.players.filter((p) => isActiveHuman(p) && !g.seats[p.id]);
    if (!waiting.length) bjDeal(room);
    return;
  }
  if (room.phase !== 'playing' || g.order[g.turn] !== pid) throw new ApiError('not_your_turn');
  const s = g.seats[pid];
  if (a.type === 'hit') {
    s.hand.push(draw(g));
    const t = bjTotal(s.hand);
    if (t > 21) { s.st = 'bust'; bjNext(room); } else if (t === 21) { s.st = 'stand'; bjNext(room); } else g.deadline = now() + BJ_TURN;
  } else if (a.type === 'stand') {
    s.st = 'stand'; bjNext(room);
  } else if (a.type === 'double') {
    if (s.hand.length !== 2) throw new ApiError('not_now');
    s.bet *= 2;
    ledger(room, pid, room.round, { stake: s.bet });
    s.hand.push(draw(g));
    s.st = bjTotal(s.hand) > 21 ? 'bust' : 'double';
    bjNext(room);
  } else throw new ApiError('bad_action');
}

export function bjTick(room) {
  const g = room.g, t = now();
  if (room.phase === 'betting' && g.betDeadline && t >= g.betDeadline && Object.keys(g.seats).length) { bjDeal(room); return true; }
  if (room.phase === 'playing' && g.turn >= 0 && t >= g.deadline) {
    g.seats[g.order[g.turn]].st = 'stand';
    bjNext(room);
    return true;
  }
  if (room.phase === 'done' && t >= g.doneAt) {
    room.round++;
    room.phase = 'betting';
    g.seats = {}; g.order = []; g.dealer = []; g.turn = -1; g.betDeadline = 0; g.doneAt = 0;
    return true;
  }
  return false;
}

export function bjView(room, pid) {
  const g = room.g;
  const hide = room.phase === 'playing';
  const dealer = hide ? [g.dealer[0], '??'] : g.dealer;
  return {
    dealer,
    dealerTotal: g.dealer.length ? bjTotal(hide ? [g.dealer[0]] : g.dealer) : 0,
    seats: Object.fromEntries(Object.entries(g.seats).map(([id, s]) => [id, { bet: s.bet, hand: s.hand, total: s.hand.length ? bjTotal(s.hand) : 0, st: s.st, res: s.res || null, payout: s.payout ?? null }])),
    turn: g.turn >= 0 ? g.order[g.turn] : null,
    deadline: g.deadline, betDeadline: g.betDeadline, doneAt: g.doneAt,
    shoeLeft: g.shoe.length, shoeSize: g.shoeSize,
  };
}

/* =========================================================
   ДУРАК (подкидной)
   ========================================================= */
const D_TURN = 30e3, BOT_DELAY = 1100, AFK_AFTER = 45e3;

export const beats = (a, b, ts) => (a[1] === b[1] && rv(a) > rv(b)) || (a[1] === ts && b[1] !== ts);
const active = (g) => g.seats.filter((p) => g.hands[p].length > 0);
function nextActive(g, pid) {
  const n = g.seats.length;
  let i = g.seats.indexOf(pid);
  for (let k = 0; k < n; k++) {
    i = (i + 1) % n;
    if (g.hands[g.seats[i]].length > 0) return g.seats[i];
  }
  return null;
}
const undefended = (g) => g.table.filter((x) => !x.d).length;
const tableRanks = (g) => new Set(g.table.flatMap((x) => (x.d ? [x.a[0], x.d[0]] : [x.a[0]])));
function canAddMore(g) {
  return g.table.length < g.limit && undefended(g) < g.hands[g.def].length;
}
const attackers = (g) => g.seats.filter((p) => p !== g.def && g.hands[p].length > 0);

export function durakStart(room) {
  const g = {};
  const seats = room.players.map((p) => p.id);
  if (seats.length < 2) throw new ApiError('need_players');
  g.seats = seats;
  g.deck = shuffle(deckOf(room.settings.deck));
  g.trump = g.deck[0];
  g.ts = g.trump[1];
  g.hands = {};
  for (const p of seats) g.hands[p] = g.deck.splice(-6, 6);
  // первым ходит тот, у кого младший козырь
  let first = seats[0], low = 99;
  for (const p of seats) for (const c of g.hands[p]) if (c[1] === g.ts && rv(c) < low) { low = rv(c); first = p; }
  g.att = first;
  g.def = nextActive(g, first);
  g.table = []; g.passed = []; g.taking = false; g.out = []; g.loser = null; g.draw = false;
  g.limit = Math.min(6, g.hands[g.def].length);
  g.deadline = now() + D_TURN;
  g.lastAct = now();
  room.round++;
  room.phase = 'playing';
  room.g = g;
  const bet = room.settings.bet;
  for (const p of seats) ledger(room, p, room.round, { stake: bet });
  log(room, `Раздача. Козырь ${'♠♥♦♣'[SUITS.indexOf(g.ts)]}`);
}

function durakEndBout(room, taken) {
  const g = room.g;
  const cards = g.table.flatMap((x) => (x.d ? [x.a, x.d] : [x.a]));
  if (taken) { g.hands[g.def].push(...cards); log(room, `${nameOf(room, g.def)} берёт`); }
  else log(room, 'Бито');
  g.table = []; g.passed = []; g.taking = false;
  // добор: атакующий, остальные по кругу, защитник последним
  const order = [];
  let i = g.seats.indexOf(g.att);
  for (let k = 0; k < g.seats.length; k++) {
    const p = g.seats[(i + k) % g.seats.length];
    if (p !== g.def) order.push(p);
  }
  order.push(g.def);
  for (const p of order) while (g.hands[p].length < 6 && g.deck.length) g.hands[p].push(g.deck.pop());
  if (!g.deck.length) for (const p of g.seats) if (!g.hands[p].length && !g.out.includes(p)) g.out.push(p);
  const act = active(g);
  if (!g.deck.length && act.length <= 1) return durakFinish(room, act[0] || null);
  const prevDef = g.def;
  g.att = taken ? nextActive(g, prevDef) : g.hands[prevDef].length ? prevDef : nextActive(g, prevDef);
  g.def = nextActive(g, g.att);
  g.limit = Math.min(6, g.hands[g.def].length);
  g.deadline = now() + D_TURN;
}

function durakFinish(room, loser) {
  const g = room.g;
  g.loser = loser;
  g.draw = !loser;
  room.phase = 'done';
  const bet = room.settings.bet;
  const n = g.seats.length;
  for (const p of g.seats) {
    let pay;
    if (!loser) pay = bet;
    else pay = p === loser ? 0 : Math.floor((bet * n) / (n - 1));
    ledger(room, p, room.round, { payout: pay });
  }
  log(room, loser ? `Дурак: ${nameOf(room, loser)}` : 'Ничья: все вышли одновременно');
}

function durakCheck(room) {
  const g = room.g;
  if (room.phase !== 'playing' || !g.table.length) return;
  const att = attackers(g);
  const allPassed = att.every((p) => g.passed.includes(p)) || !canAddMore(g);
  if (g.taking && allPassed) return durakEndBout(room, true);
  if (!g.taking && undefended(g) === 0 && allPassed) return durakEndBout(room, false);
}

export function durakAct(room, pid, a) {
  const g = room.g;
  if (room.phase !== 'playing') throw new ApiError('not_now');
  const hand = g.hands[pid];
  if (!hand) throw new ApiError('not_in_game');
  const take = (card) => {
    const i = hand.indexOf(card);
    if (i < 0) throw new ApiError('no_card');
    hand.splice(i, 1);
  };
  if (a.type === 'play') {
    if (pid === g.def) throw new ApiError('you_defend');
    const card = String(a.card || '');
    if (!g.table.length) {
      if (pid !== g.att) throw new ApiError('not_your_turn');
    } else {
      if (!tableRanks(g).has(card[0])) throw new ApiError('bad_card');
      if (!canAddMore(g)) throw new ApiError('table_full');
    }
    take(card);
    g.table.push({ a: card, d: null });
    g.passed = [];
  } else if (a.type === 'beat') {
    if (pid !== g.def || g.taking) throw new ApiError('not_now');
    const slot = g.table[+a.i];
    const card = String(a.card || '');
    if (!slot || slot.d) throw new ApiError('bad_target');
    if (!hand.includes(card) || !beats(card, slot.a, g.ts)) throw new ApiError('cant_beat');
    take(card);
    slot.d = card;
  } else if (a.type === 'take') {
    if (pid !== g.def || g.taking || !undefended(g)) throw new ApiError('not_now');
    g.taking = true;
    g.passed = [];
  } else if (a.type === 'pass') {
    if (pid === g.def || !g.table.length) throw new ApiError('not_now');
    if (!g.passed.includes(pid)) g.passed.push(pid);
  } else throw new ApiError('bad_action');
  g.lastAct = now();
  g.deadline = now() + D_TURN;
  durakCheck(room);
}

/* ---------- боты ---------- */
const cheapest = (cards, ts) => [...cards].sort((x, y) => (x[1] === ts) - (y[1] === ts) || rv(x) - rv(y))[0];
function botMove(room, pid) {
  const g = room.g, hand = g.hands[pid];
  if (!hand || !hand.length) return null;
  if (pid === g.def) {
    if (g.taking) return null;
    const i = g.table.findIndex((x) => !x.d);
    if (i < 0) return null;
    const ok = hand.filter((c) => beats(c, g.table[i].a, g.ts));
    if (!ok.length) return { type: 'take' };
    const c = cheapest(ok, g.ts);
    // не тратим старшие козыри на мелочь, пока колода большая
    if (c[1] === g.ts && rv(c) >= rv('Q') && g.deck.length > 6 && g.table[i].a[1] !== g.ts) return { type: 'take' };
    return { type: 'beat', card: c, i };
  }
  if (!g.table.length) return pid === g.att ? { type: 'play', card: cheapest(hand, g.ts) } : null;
  if (g.passed.includes(pid)) return null;
  if (canAddMore(g)) {
    const ranks = tableRanks(g);
    const ok = hand.filter((c) => ranks.has(c[0]) && (c[1] !== g.ts || !g.deck.length) && (rv(c) <= rv('J') || !g.deck.length));
    if (ok.length) return { type: 'play', card: cheapest(ok, g.ts) };
  }
  return { type: 'pass' };
}

export function durakTick(room) {
  if (room.phase !== 'playing') return false;
  const g = room.g, t = now();
  let changed = false;
  // АФК-игрок становится ботом, вернулся — снова человек
  for (const p of room.players) {
    if (!p.bot && t - (p.seen || 0) > AFK_AFTER && g.hands[p.id]) { p.bot = true; p.afk = true; changed = true; log(room, `${p.name} отошёл, играет кот`); }
  }
  if (t >= g.deadline) {
    if (!g.table.length) durakAct(room, g.att, { type: 'play', card: cheapest(g.hands[g.att], g.ts) });
    else if (undefended(g) && !g.taking) durakAct(room, g.def, { type: 'take' });
    else {
      for (const p of attackers(g)) {
        if (room.phase !== 'playing' || !room.g.table.length) break;
        if (p !== room.g.def && !room.g.passed.includes(p)) durakAct(room, p, { type: 'pass' });
      }
    }
    return true;
  }
  if (t - g.lastAct < BOT_DELAY) return changed;
  const bots = new Set(room.players.filter((p) => p.bot).map((p) => p.id));
  // порядок: защитник, затем главный атакующий, затем остальные
  const queue = [g.def, g.att, ...g.seats.filter((p) => p !== g.def && p !== g.att)];
  for (const pid of queue) {
    if (!bots.has(pid)) continue;
    const mv = botMove(room, pid);
    if (mv) { durakAct(room, pid, mv); return true; }
  }
  return changed;
}

export function durakView(room, pid) {
  const g = room.g;
  if (!g || !g.seats) return null;
  return {
    trump: g.trump, ts: g.ts, deck: g.deck.length,
    hand: g.hands[pid] || null,
    counts: Object.fromEntries(g.seats.map((p) => [p, g.hands[p].length])),
    seats: g.seats, att: g.att, def: g.def, table: g.table, passed: g.passed, taking: g.taking,
    out: g.out, loser: g.loser, draw: g.draw, deadline: g.deadline, limit: g.limit,
  };
}

export function addBot(room) {
  const used = new Set(room.players.map((p) => p.name));
  const name = BOT_NAMES.find((n) => !used.has(n)) || 'Кот';
  let i = 1;
  while (room.players.some((p) => p.id === 'bot' + i)) i++;
  room.players.push({ id: 'bot' + i, name, bot: true, seen: now() });
}
