/* Общие хелперы API: хранилище, ответы, авторизация */
import { getStore } from '@netlify/blobs';
import { createHash, randomBytes } from 'node:crypto';
import { DAY_TZ } from './catalog.mjs';

/* ---------- день по Киеву (дневные лимиты, сезоны батлпасса) ---------- */
// Старые базы часовых поясов знают только Europe/Kiev — ошибка здесь уронила бы весь API, поэтому с запасными вариантами.
const dayFmt = (() => {
  for (const timeZone of [DAY_TZ, 'Europe/Kiev', 'UTC']) {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }); } catch { /* следующий */ }
  }
  return null;
})();
/** Дата по Киеву: ГГГГ-ММ-ДД (собираем из частей — так не зависит от того, как локаль форматирует дату). */
export const kyivDay = (t = Date.now()) => {
  const p = Object.fromEntries(dayFmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
};
/** Номер дня от 1970-01-01 для даты ГГГГ-ММ-ДД и обратно. */
export const dayNum = (d) => Math.round(Date.parse(d + 'T00:00:00Z') / 864e5);
export const dayStr = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
/** Момент (мс), когда в Киеве начинается день d: полночь там — это 22:00 или 21:00 по UTC накануне. */
export function kyivMidnight(d) {
  const base = Date.parse(d + 'T00:00:00Z');
  for (const h of [2, 3, 1, 0, 4]) {
    const t = base - h * 3600e3;
    if (kyivDay(t) === d && kyivDay(t - 1) !== d) return t;
  }
  return base;
}

export const MAX_BODY = 300_000;
export const MAX_BALANCE = 1e15;

export const store = (name) => getStore({ name, consistency: 'strong' });
export const users = () => store('ndn-users');
export const sessions = () => store('ndn-sessions');
export const board = () => store('ndn-board');
export const meta = () => store('ndn-meta');

/*
 * Модераторы: удаляют комментарии и аккаунты, читают предложку, назначают новых модераторов.
 * ROOT_MODS — постоянные (их нельзя снять или удалить), остальные хранятся в ndn-meta/mods.
 */
export const ROOT_MODS = ['riverskyq', 'vitaincc'];
export const MOD_PROMOTE_EVERY = 24 * 3600e3;    // один модератор может назначить нового раз в сутки

export async function loadMods() {
  const d = await meta().get('mods', { type: 'json' });
  return { list: (d && d.list) || [], last: (d && d.last) || {} };
}
/** Множество ключей аккаунтов-модераторов. */
export function modKeys(doc) {
  const set = new Set(ROOT_MODS.map((n) => userKey(n)));
  for (const m of doc.list) set.add(m.key);
  return set;
}
export async function isModKey(key) {
  return modKeys(await loadMods()).has(key);
}

/** Ссылка на аватарку; v — версия, чтобы картинку можно было кешировать навсегда. */
export const avatarUrl = (key, ver) => (ver ? `/api/avatar/${key}?v=${ver}` : null);

/** Читает документ, меняет его функцией fn и пишет с проверкой ETag (повторяет при гонке). */
export async function mutateJSON(st, key, fn, { tries = 6, create = false } = {}) {
  for (let i = 0; i < tries; i++) {
    const cur = await st.getWithMetadata(key, { type: 'json' });
    const exists = !!(cur && cur.data);
    if (!exists && !create) return null;
    const next = fn(exists ? cur.data : null);
    if (next === undefined) return exists ? cur.data : null; // менять нечего
    const res = await st.setJSON(key, next, exists ? { onlyIfMatch: cur.etag } : { onlyIfNew: true });
    if (res.modified) return next;
  }
  throw new ApiError('busy', 503);
}

export class ApiError extends Error {
  constructor(code, status = 400, extra = {}) {
    super(code);
    this.code = code;
    this.status = status;
    this.extra = extra;
  }
}

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
export const fail = (error, status, extra = {}) => json({ error, ...extra }, status);

export const sha = (s) => createHash('sha256').update(s).digest('hex');
export const num = (v, max = MAX_BALANCE) => (Number.isFinite(+v) ? Math.max(0, Math.min(max, Math.floor(+v))) : 0);
export const userKey = (name) => 'u_' + Buffer.from(name.toLowerCase().replace(/ё/g, 'е'), 'utf8').toString('base64url');

export async function body(req) {
  const text = await req.text();
  if (text.length > MAX_BODY) throw new ApiError('too_big', 413);
  try { return JSON.parse(text || '{}'); } catch { throw new ApiError('bad_json', 400); }
}

function tokenOf(req) {
  const h = req.headers.get('authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  return token && token.length <= 100 ? token : '';
}

/** Полная авторизация: сессия + документ пользователя (с сохранением). */
export async function auth(req) {
  const token = tokenOf(req);
  if (!token) return null;
  const sid = sha(token);
  const s = await sessions().get(sid, { type: 'json' });
  if (!s || s.exp < Date.now()) return null;
  const u = await users().getWithMetadata(s.key, { type: 'json' });
  if (!u || !u.data) return null;
  // сессия от удалённого аккаунта с тем же ником не должна подходить к новому
  if (s.uc && s.uc !== u.data.createdAt) return null;
  return { sid, key: s.key, user: u.data, etag: u.etag };
}

/** Лёгкая авторизация для частых запросов (столы): только ключ и ник. */
export async function authLite(req) {
  const token = tokenOf(req);
  if (!token) return null;
  const sid = sha(token);
  const s = await sessions().get(sid, { type: 'json' });
  if (!s || s.exp < Date.now()) return null;
  if (s.name) return { sid, key: s.key, name: s.name };
  const u = await users().get(s.key, { type: 'json' });
  if (!u) return null;
  // дописываем ник в сессию, чтобы дальше не читать весь документ
  await sessions().setJSON(sid, { ...s, name: u.name });
  return { sid, key: s.key, name: u.name };
}

/* ---------- уровни (та же формула и названия, что в public/casino/assets/js/levels.js) ---------- */
function nice(n) {
  if (n < 100) return Math.round(n);
  const m = Math.pow(10, Math.floor(Math.log10(n)) - 1);
  return Math.round(n / m) * m;
}
export const LEVEL_AT = Array.from({ length: 50 }, (_, i) => (i === 0 ? 0 : nice(3000 * Math.pow(1.42, i - 1))));
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
// [с какого уровня, по какой, название]; внутри группы номер римскими цифрами
const LEVEL_GROUPS = [
  [1, 4, 'Нью'], [5, 14, 'Зелёные записки'], [15, 19, 'Синяя гитара'], [20, 24, 'Хината'], [25, 29, 'Серые вансы'],
  [30, 34, 'Почти лето'], [35, 39, 'Сильно скучаю'], [40, 44, 'Я котэк, ты котэк'], [45, 45, 'Не тру фан'],
  [46, 49, 'Почти не нью'], [50, 50, 'Олд'],
];
export function levelName(i) {
  const n = i + 1;
  const g = LEVEL_GROUPS.find((x) => n >= x[0] && n <= x[1]) || LEVEL_GROUPS[LEVEL_GROUPS.length - 1];
  return g[0] === g[1] ? g[2] : g[2] + ' ' + ROMAN[n - g[0]];
}
// пасхалка: на полпути от 32-го уровня к 33-му в рейтинге вместо названия показывается «Стрыкало»
export const STRYK_AT = nice((LEVEL_AT[31] + LEVEL_AT[32]) / 2);
export function levelOf(earned) {
  let i = 0;
  for (let k = 0; k < LEVEL_AT.length; k++) if (earned >= LEVEL_AT[k]) i = k;
  const stryk = i === 31 && earned >= STRYK_AT;
  return { level: i + 1, levelName: stryk ? 'Стрыкало' : levelName(i) };
}

/* ---------- сессии ---------- */
export const SESSION_TTL = 180 * 24 * 3600e3;
/** Новая сессия на 180 дней. uc — дата создания аккаунта: если ник удалят и займут заново, старая сессия не подойдёт. */
export async function newSession(key, name, createdAt) {
  const token = randomBytes(32).toString('base64url');
  await sessions().setJSON(sha(token), { key, name, uc: createdAt, exp: Date.now() + SESSION_TTL });
  return token;
}
/** Удаляет все сессии аккаунта (кроме exceptSid) и заодно протухшие. Возвращает, сколько сессий аккаунта закрыто. */
export async function killSessions(key, exceptSid = null) {
  const st = sessions();
  const { blobs } = await st.list();
  const now = Date.now();
  let n = 0;
  for (let i = 0; i < blobs.length; i += 50) {
    await Promise.all(blobs.slice(i, i + 50).map(async (b) => {
      if (b.key === exceptSid) return;
      const s = await st.get(b.key, { type: 'json' }).catch(() => null);
      if (!s || s.key === key || s.exp < now) { await st.delete(b.key); if (s && s.key === key) n++; }
    }));
  }
  return n;
}

/* ---------- журнал модерации: ndn-meta/modlog → { list: [{ at, by, act, target, note }] }, новые сверху ---------- */
export async function logMod(by, act, target, note = '') {
  const entry = { at: Date.now(), by, act, target, note: String(note || '').slice(0, 140) };
  await mutateJSON(meta(), 'modlog', (cur) => ({ list: [entry, ...((cur && cur.list) || [])].slice(0, 300) }), { create: true }).catch(() => {});
}

/* ---------- значки в профиле ----------
 * Даются навсегда за то, что человек зашёл на сайт в особый день (POST /api/badge, public/assets/anniv.js).
 * Хранятся в документе аккаунта: badges → { id: когда получен }. Видны в рейтинге и статистике игрока.
 *   cake2 — «Сегодня мне 2»: годовщина чата, 13 декабря 2026 (картинка /assets/img/cake2-s.png).
 */
export const BADGES = { cake2: { day: '2026-12-13' } };
/** Идёт ли день d (ГГГГ-ММ-ДД) хоть где-то на Земле: от полуночи по UTC+14 до полуночи по UTC−12 (50 часов). */
export function dayOnEarth(d, t = Date.now()) {
  const start = Date.parse(d + 'T00:00:00+14:00');
  return t >= start && t < start + 50 * 3600e3;
}
export const badgesOf = (u) => Object.keys((u && u.badges) || {}).filter((id) => BADGES[id]);

/* ---------- рейтинг: общий кеш списка игроков ---------- */
const BOARD_TTL = 30e3;

export async function putBoard(key, user) {
  if (user.flag) { await board().delete(key); return; }  // подозрительное сохранение (guard.mjs) — в рейтинге не видно
  const save = user.save || {};
  const earned = num(save.tapper && save.tapper.earned);
  const badges = badgesOf(user);
  await board().setJSON(key, { name: user.name, balance: num(save.balance), earned, ...levelOf(earned), ava: user.ava || 0, ...(badges.length ? { badges } : {}), at: Date.now() });
}

/** Все игроки рейтинга (кеш на 30 секунд; fresh — прочитать заново). */
export async function loadBoard(fresh = false) {
  const cached = fresh ? null : await meta().get('board', { type: 'json' });
  if (cached && Date.now() - cached.at < BOARD_TTL) return cached;
  const st = board();
  const { blobs } = await st.list();
  const list = [];
  for (let i = 0; i < blobs.length; i += 50) {
    const chunk = await Promise.all(blobs.slice(i, i + 50).map((b) => st.get(b.key, { type: 'json' }).then((v) => (v ? { ...v, key: b.key } : null))));
    chunk.forEach((v) => v && list.push({ ...v, ...levelOf(v.earned || 0) }));
  }
  const out = { at: Date.now(), list };
  await meta().setJSON('board', out);
  return out;
}
export const dropBoardCache = () => meta().delete('board');

export const byBalanceSort = (x, y) => y.balance - x.balance || y.earned - x.earned;
export const byLevelSort = (x, y) => y.earned - x.earned || y.balance - x.balance;
