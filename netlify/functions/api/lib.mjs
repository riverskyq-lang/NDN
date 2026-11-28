/* Общие хелперы API: хранилище, ответы, авторизация */
import { getStore } from '@netlify/blobs';
import { createHash } from 'node:crypto';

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

/* ---------- уровни (та же формула и названия, что в tapper.js) ---------- */
function nice(n) {
  if (n < 100) return Math.round(n);
  const m = Math.pow(10, Math.floor(Math.log10(n)) - 1);
  return Math.round(n / m) * m;
}
export const LEVEL_AT = Array.from({ length: 50 }, (_, i) => (i === 0 ? 0 : nice(3000 * Math.pow(1.42, i - 1))));
export const levelName = (i) =>
  i < 10 ? 'Нью' : i < 20 ? 'Чуть чуть нью' : i < 30 ? 'Почти не нью' : i < 40 ? 'Я котэк, ты котэк' : i < 45 ? 'Сильно скучаю' : 'фанат Виталии';
export function levelOf(earned) {
  let i = 0;
  for (let k = 0; k < LEVEL_AT.length; k++) if (earned >= LEVEL_AT[k]) i = k;
  return { level: i + 1, levelName: levelName(i) };
}

/* ---------- рейтинг: общий кеш списка игроков ---------- */
const BOARD_TTL = 30e3;

export async function putBoard(key, user) {
  const save = user.save || {};
  const earned = num(save.tapper && save.tapper.earned);
  await board().setJSON(key, { name: user.name, balance: num(save.balance), earned, ...levelOf(earned), ava: user.ava || 0, at: Date.now() });
}

/** Все игроки рейтинга (кеш на 30 секунд). */
export async function loadBoard() {
  const cached = await meta().get('board', { type: 'json' });
  if (cached && Date.now() - cached.at < BOARD_TTL) return cached;
  const st = board();
  const { blobs } = await st.list();
  const list = [];
  for (let i = 0; i < blobs.length; i += 50) {
    const chunk = await Promise.all(blobs.slice(i, i + 50).map((b) => st.get(b.key, { type: 'json' }).then((v) => (v ? { ...v, key: b.key } : null))));
    chunk.forEach((v) => v && list.push({ ...v, ...levelOf(v.earned || 0) }));
  }
  const fresh = { at: Date.now(), list };
  await meta().setJSON('board', fresh);
  return fresh;
}
export const dropBoardCache = () => meta().delete('board');

export const byBalanceSort = (x, y) => y.balance - x.balance || y.earned - x.earned;
export const byLevelSort = (x, y) => y.earned - x.earned || y.balance - x.balance;
