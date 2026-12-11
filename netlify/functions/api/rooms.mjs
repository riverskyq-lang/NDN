/*
 * Столы для карточных игр и шахмат (game: 'bj' | 'durak' | 'chess', шахматы — chess.mjs).
 *   GET  /api/rooms                 → { rooms: [...] }  открытые столы
 *   POST /api/rooms                 { game, settings } → view
 *   GET  /api/rooms/CODE?v=N        → view | { same: true, v }
 *   POST /api/rooms/CODE/join       → view
 *   POST /api/rooms/CODE/leave      → { ok }
 *   POST /api/rooms/CODE/act        { type, ... } → view
 * Состояние стола хранится одним документом; запись — с проверкой ETag, чтобы ходы не терялись.
 */
import { randomInt } from 'node:crypto';
import { store, json, ApiError, body, authLite } from './lib.mjs';
import { bjInit, bjAct, bjTick, bjView, durakStart, durakAct, durakTick, durakView, addBot } from './games.mjs';
import { chessStart, chessAct, chessTick, chessView } from './chess.mjs';

const rooms = () => store('ndn-rooms');
const meta = () => store('ndn-meta');
const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_BJ = 5;
const SEEN_EVERY = 10e3;     // как часто обновлять «был в сети» (экономим записи)
const DROP_AFTER = 90e3;     // в лобби/блэкджеке отключившийся игрок освобождает место
const now = () => Date.now();

const maxPlayers = (room) => (room.game === 'bj' ? MAX_BJ : room.game === 'chess' ? 2 : room.settings.max);

async function mutate(code, fn) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const r = await rooms().getWithMetadata(code, { type: 'json' });
    if (!r || !r.data) throw new ApiError('no_room', 404);
    const room = r.data;
    const changed = fn(room);
    if (!changed) return room;
    room.v++;
    room.updatedAt = now();
    const w = await rooms().setJSON(code, room, { onlyIfMatch: r.etag });
    if (w.modified) return room;
  }
  throw new ApiError('busy', 503);
}

function tick(room) {
  const t = now();
  let changed = false;
  // убираем пропавших игроков (кроме тех, кто сейчас в партии дурака — за них сыграет кот)
  // (и кроме шахматистов посреди партии — пропавшему засчитают поражение, chessTick)
  const inDurakGame = room.game === 'durak' && room.phase === 'playing';
  const inChessGame = room.game === 'chess' && room.phase === 'playing';
  const before = room.players.length;
  room.players = room.players.filter((p) => p.bot || inDurakGame || inChessGame || t - (p.seen || 0) < DROP_AFTER);
  if (room.game === 'durak' && !inDurakGame && room.players.every((p) => p.bot)) room.players = [];
  if (room.players.length !== before) { changed = true; fixHost(room); }
  if (room.game === 'bj') changed = bjTick(room) || changed;
  else if (room.game === 'chess') changed = chessTick(room) || changed;
  else changed = durakTick(room) || changed;
  return changed;
}
function fixHost(room) {
  if (!room.players.some((p) => p.id === room.host && !p.bot)) {
    const h = room.players.find((p) => !p.bot);
    room.host = h ? h.id : null;
  }
}
function touch(room, me) {
  const p = room.players.find((x) => x.id === me.key);
  if (!p) return false;
  let changed = false;
  if (now() - (p.seen || 0) > SEEN_EVERY) { p.seen = now(); changed = true; }
  if (p.afk) { p.bot = false; p.afk = false; p.seen = now(); changed = true; }
  return changed;
}

function view(room, pid) {
  const t = now();
  const v = {
    code: room.code, game: room.game, v: room.v, now: t,
    host: room.host, me: pid, phase: room.phase, round: room.round, settings: room.settings,
    players: room.players.map((p) => ({ id: p.id, name: p.name, bot: !!p.bot, afk: !!p.afk, online: !!p.bot || t - (p.seen || 0) < 25e3 })),
    seated: room.players.some((p) => p.id === pid),
    ledger: room.ledger[pid] || [],
    log: room.log || [],
  };
  if (room.game === 'bj') v.bj = bjView(room, pid);
  else if (room.game === 'chess') v.chess = chessView(room);
  else v.durak = room.g && room.g.seats ? durakView(room, pid) : null;
  return v;
}

async function indexRoom(room) {
  for (let i = 0; i < 3; i++) {
    const r = await meta().getWithMetadata('rooms', { type: 'json' });
    const list = ((r && r.data && r.data.list) || []).filter((x) => x.code !== room.code && now() - x.at < 15 * 60e3);
    const humans = room.players.filter((p) => !p.bot).length;
    const joinable = room.game === 'bj' ? room.players.length < MAX_BJ : room.phase !== 'playing' && room.players.length < maxPlayers(room);
    if (humans > 0 && joinable) {
      const host = room.players.find((p) => p.id === room.host);
      list.push({ code: room.code, game: room.game, host: host ? host.name : '', n: room.players.length, max: maxPlayers(room), settings: room.settings, at: now() });
    }
    const opts = r ? { onlyIfMatch: r.etag } : { onlyIfNew: true };
    const w = await meta().setJSON('rooms', { list: list.slice(-50) }, opts);
    if (w.modified) return;
  }
}

function cleanSettings(game, s = {}) {
  if (game === 'bj') return { decks: [1, 2, 6].includes(+s.decks) ? +s.decks : 2 };
  if (game === 'chess') return { bet: Math.max(0, Math.min(1e12, Math.floor(+s.bet) || 0)) };
  const deck = [24, 36, 52].includes(+s.deck) ? +s.deck : 36;
  const cap = deck === 24 ? 4 : 6;
  const max = Math.min(cap, Math.max(2, Math.floor(+s.max) || 4));
  const bet = Math.max(0, Math.min(1e9, Math.floor(+s.bet) || 0));
  return { deck, max, bet };
}

async function create(req, me) {
  const b = await body(req);
  const game = ['bj', 'durak', 'chess'].includes(b.game) ? b.game : null;
  if (!game) throw new ApiError('bad_game');
  const t = now();
  const room = {
    code: '', game, v: 1, createdAt: t, updatedAt: t,
    host: me.key, settings: cleanSettings(game, b.settings),
    players: [{ id: me.key, name: me.name, seen: t }],
    phase: 'lobby', round: 0, g: null, ledger: {}, log: [],
  };
  if (game === 'bj') bjInit(room);
  for (let i = 0; i < 8; i++) {
    room.code = Array.from({ length: 4 }, () => CODE_ABC[randomInt(CODE_ABC.length)]).join('');
    const w = await rooms().setJSON(room.code, room, { onlyIfNew: true });
    if (w.modified) {
      await indexRoom(room).catch(() => {});
      return json(view(room, me.key));
    }
  }
  throw new ApiError('busy', 503);
}

async function list() {
  const r = await meta().get('rooms', { type: 'json' });
  const rows = ((r && r.list) || []).filter((x) => now() - x.at < 10 * 60e3).reverse();
  return json({ rooms: rows });
}

export async function roomsHandler(req, route) {
  const parts = route.split('/').slice(1); // ['CODE', 'join']
  const m = req.method;
  if (!parts.length && m === 'GET') return list();
  const me = await authLite(req);
  if (!me) throw new ApiError('unauthorized', 401);
  if (!parts.length && m === 'POST') return create(req, me);

  const code = String(parts[0] || '').toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(code)) throw new ApiError('no_room', 404);
  const sub = parts[1] || '';

  if (!sub && m === 'GET') {
    const since = +new URL(req.url).searchParams.get('v') || 0;
    let phaseChanged = false;
    const room = await mutate(code, (r) => {
      const before = r.phase;
      const a = touch(r, me), b = tick(r);
      phaseChanged = r.phase !== before;
      return a || b;
    });
    if (phaseChanged) await indexRoom(room).catch(() => {});
    if (since && room.v === since) return json({ same: true, v: room.v });
    return json(view(room, me.key));
  }
  if (sub === 'join' && m === 'POST') {
    let wasNew = false;
    const room = await mutate(code, (r) => {
      tick(r);
      const p = r.players.find((x) => x.id === me.key);
      if (p) { p.seen = now(); if (p.afk) { p.bot = false; p.afk = false; } return true; }
      if (r.players.length >= maxPlayers(r)) throw new ApiError('room_full', 409);
      if ((r.game === 'durak' || r.game === 'chess') && r.phase === 'playing') throw new ApiError('in_progress', 409);
      r.players.push({ id: me.key, name: me.name, seen: now() });
      fixHost(r);
      wasNew = true;
      return true;
    });
    if (wasNew) await indexRoom(room).catch(() => {});
    return json(view(room, me.key));
  }
  if (sub === 'leave' && m === 'POST') {
    const room = await mutate(code, (r) => {
      const p = r.players.find((x) => x.id === me.key);
      if (!p) return false;
      // ушёл посреди шахматной партии — сдался
      if (r.game === 'chess' && r.phase === 'playing' && r.g && (r.g.white === me.key || r.g.black === me.key)) chessAct(r, me.key, { type: 'resign' });
      if (r.game === 'durak' && r.phase === 'playing') { p.bot = true; p.afk = true; p.seen = 0; }
      else r.players = r.players.filter((x) => x.id !== me.key);
      if (r.players.every((x) => x.bot) && !(r.game === 'durak' && r.phase === 'playing')) r.players = [];
      fixHost(r);
      return true;
    });
    await indexRoom(room).catch(() => {});
    return json({ ok: true });
  }
  if (sub === 'act' && m === 'POST') {
    const a = await body(req);
    let reindex = false;
    const room = await mutate(code, (r) => {
      touch(r, me);
      tick(r);
      if (!r.players.some((p) => p.id === me.key)) throw new ApiError('not_seated', 403);
      const isHost = r.host === me.key;
      if (r.game === 'chess' && a.type === 'start') {
        if (!isHost) throw new ApiError('host_only', 403);
        if (r.phase === 'playing') throw new ApiError('not_now');
        chessStart(r);
        reindex = true;
        return true;
      }
      if (a.type === 'bot_add' || a.type === 'bot_remove' || a.type === 'start') {
        if (r.game !== 'durak') throw new ApiError('bad_action');
        if (!isHost) throw new ApiError('host_only', 403);
        if (r.phase === 'playing') throw new ApiError('not_now');
        if (a.type === 'bot_add') {
          if (r.players.length >= r.settings.max) throw new ApiError('room_full', 409);
          addBot(r);
        } else if (a.type === 'bot_remove') {
          r.players = r.players.filter((p) => !(p.bot && p.id === a.id));
        } else {
          // ушедшие посреди прошлой партии (за них играл кот) не попадают в новую
          r.players = r.players.filter((p) => !p.afk);
          fixHost(r);
          durakStart(r);
        }
        reindex = true;
        return true;
      }
      if (r.game === 'bj') bjAct(r, me.key, a);
      else if (r.game === 'chess') chessAct(r, me.key, a);
      else durakAct(r, me.key, a);
      if (r.phase === 'done') reindex = true;
      return true;
    });
    if (reindex) await indexRoom(room).catch(() => {});
    return json(view(room, me.key));
  }
  throw new ApiError('not_found', 404);
}
