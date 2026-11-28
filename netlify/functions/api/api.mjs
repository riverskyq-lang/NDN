/*
 * API «Не для нью»: аккаунты, облачные сохранения, рейтинг, карточные столы, хаб.
 * Хранилище — Netlify Blobs (встроено в Netlify, настройка не нужна).
 *
 *   POST /api/register     { username, password, save }       → { token, name, rev }
 *   POST /api/login        { username, password }             → { token, name, rev, save, device, ava }
 *   POST /api/logout       (auth)                             → { ok }
 *   GET  /api/save         (auth)                             → { name, rev, save, device, savedAt, ava }
 *   PUT  /api/save         (auth) { save, rev, device }       → { rev } | 409 { rev, save, device }
 *   GET  /api/leaderboard  (auth — необязательно)             → { at, byBalance, byLevel, me }
 *   /api/rooms…            — см. rooms.mjs
 *   /api/comments…, /api/avatar…, /api/player, /api/admin/…, /api/suggestions — см. social.mjs
 */
import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  users, sessions, json, fail, ApiError, body, auth, sha, num, userKey, levelOf,
  putBoard, loadBoard, avatarUrl, byBalanceSort, byLevelSort,
} from './lib.mjs';
import { roomsHandler } from './rooms.mjs';
import { socialHandler, nameLock, clearNameLock } from './social.mjs';

const SESSION_TTL = 180 * 24 * 3600e3;
const NAME_RE = /^[A-Za-zА-Яа-яЁё0-9_.-]{3,20}$/;

function hashPassword(password, salt) {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize('NFKC'), salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => (err ? reject(err) : resolve(key)))
  );
}

function cleanSave(save) {
  if (!save || typeof save !== 'object' || Array.isArray(save)) return null;
  const s = { ...save };
  s.balance = num(s.balance);
  if (s.tapper && typeof s.tapper === 'object') s.tapper = { ...s.tapper, earned: num(s.tapper.earned) };
  return s;
}

async function newSession(key, name, createdAt) {
  const token = randomBytes(32).toString('base64url');
  // uc — дата создания аккаунта: если ник удалят и займут заново, старая сессия не подойдёт
  await sessions().setJSON(sha(token), { key, name, uc: createdAt, exp: Date.now() + SESSION_TTL });
  return token;
}

/* ---------- аккаунты ---------- */
async function register(req) {
  const b = await body(req);
  const name = String(b.username || '').trim();
  const password = String(b.password || '');
  if (!NAME_RE.test(name)) return fail('bad_name', 400);
  if (password.length < 6 || password.length > 128) return fail('bad_password', 400);
  const key = userKey(name);
  const lock = await nameLock(key);
  if (lock) return fail('name_locked', 409, { until: lock });
  const salt = randomBytes(16);
  const hash = await hashPassword(password, salt);
  const save = cleanSave(b.save) || {};
  save.name = name;
  const now = Date.now();
  const user = { name, salt: salt.toString('hex'), hash: hash.toString('hex'), createdAt: now, rev: 1, savedAt: now, device: String(b.device || '').slice(0, 64), save };
  const res = await users().setJSON(key, user, { onlyIfNew: true });
  if (!res.modified) return fail('taken', 409);
  await Promise.all([putBoard(key, user), clearNameLock(key)]);
  const token = await newSession(key, name, now);
  return json({ token, name, rev: 1 });
}

async function login(req) {
  const b = await body(req);
  const name = String(b.username || '').trim();
  const password = String(b.password || '');
  if (!name || !password || name.length > 40 || password.length > 128) return fail('bad_credentials', 401);
  const key = userKey(name);
  const user = await users().get(key, { type: 'json' });
  // считаем хеш даже для несуществующего ника, чтобы по времени ответа нельзя было угадать занятые ники
  const salt = user ? Buffer.from(user.salt, 'hex') : randomBytes(16);
  const hash = await hashPassword(password, salt);
  if (!user || !timingSafeEqual(hash, Buffer.from(user.hash, 'hex'))) return fail('bad_credentials', 401);
  const token = await newSession(key, user.name, user.createdAt);
  return json({ token, name: user.name, rev: user.rev, save: user.save, device: user.device || '', ava: avatarUrl(key, user.ava) });
}

async function logout(req) {
  const a = await auth(req);
  if (a) await sessions().delete(a.sid);
  return json({ ok: true });
}

async function getSave(req) {
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  const u = a.user;
  return json({ name: u.name, rev: u.rev, save: u.save, device: u.device || '', savedAt: u.savedAt, ava: avatarUrl(a.key, u.ava) });
}

async function putSave(req) {
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  const b = await body(req);
  const save = cleanSave(b.save);
  if (!save) return fail('bad_save', 400);
  const device = String(b.device || '').slice(0, 64);
  let u = a.user, etag = a.etag;
  // документ аккаунта могут менять и без сохранения (аватарка), поэтому при гонке перечитываем
  // и даём конфликт, только если прогресс правда записали с другого устройства
  for (let i = 0; i < 4; i++) {
    if (+b.rev !== u.rev && u.device !== device) return fail('conflict', 409, { rev: u.rev, save: u.save, device: u.device || '' });
    save.name = u.name;
    const next = { ...u, save, rev: u.rev + 1, savedAt: Date.now(), device };
    const res = await users().setJSON(a.key, next, { onlyIfMatch: etag });
    if (res.modified) {
      await putBoard(a.key, next);
      return json({ rev: next.rev });
    }
    const fresh = await users().getWithMetadata(a.key, { type: 'json' });
    if (!fresh || !fresh.data) return fail('unauthorized', 401);
    u = fresh.data;
    etag = fresh.etag;
  }
  return fail('conflict', 409, { rev: u.rev, save: u.save, device: u.device || '' });
}

/* ---------- рейтинг ---------- */
async function leaderboard(req) {
  const [data, a] = await Promise.all([loadBoard(), auth(req).catch(() => null)]);
  let list = data.list;
  if (a) {
    const save = a.user.save || {};
    const earned = num(save.tapper && save.tapper.earned);
    const mine = { name: a.user.name, balance: num(save.balance), earned, ...levelOf(earned), ava: a.user.ava || 0, key: a.key };
    list = list.filter((x) => x.key !== a.key).concat(mine);
  }
  const strip = (x) => ({ name: x.name, balance: x.balance, level: x.level, levelName: x.levelName, ava: avatarUrl(x.key, x.ava), me: !!(a && x.key === a.key) });
  const byBalance = [...list].sort(byBalanceSort);
  const byLevel = [...list].sort(byLevelSort);
  let me = null;
  if (a) {
    const rb = byBalance.findIndex((x) => x.key === a.key);
    const rl = byLevel.findIndex((x) => x.key === a.key);
    me = { ...strip(byBalance[rb]), rankBalance: rb + 1, rankLevel: rl + 1 };
  }
  return json({ at: data.at, total: list.length, byBalance: byBalance.slice(0, 100).map(strip), byLevel: byLevel.slice(0, 100).map(strip), me });
}

/* ---------- router ---------- */
export default async (req, context) => {
  const route = new URL(req.url).pathname.replace(/^\/api\/?/, '').replace(/\/+$/, '');
  const m = req.method;
  try {
    if (route === 'rooms' || route.startsWith('rooms/')) return await roomsHandler(req, route);
    if (route === 'register' && m === 'POST') return await register(req);
    if (route === 'login' && m === 'POST') return await login(req);
    if (route === 'logout' && m === 'POST') return await logout(req);
    if (route === 'save' && m === 'GET') return await getSave(req);
    if (route === 'save' && m === 'PUT') return await putSave(req);
    if (route === 'leaderboard' && m === 'GET') return await leaderboard(req);
    if (route === 'health') return json({ ok: true });
    const social = await socialHandler(req, route, context);
    if (social) return social;
    return fail('not_found', 404);
  } catch (e) {
    if (e instanceof ApiError) return fail(e.code, e.status, e.extra);
    console.error(e);
    return fail('server', 500);
  }
};

export const config = { path: '/api/*' };
