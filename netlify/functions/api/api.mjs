/*
 * API «Не для нью»: аккаунты, облачные сохранения, рейтинг, карточные столы, хаб.
 * Хранилище — Netlify Blobs (встроено в Netlify, настройка не нужна).
 *
 *   POST /api/register     { username, password, save }       → { token, name, rev }
 *   POST /api/login        { username, password }             → { token, name, rev, save, device, ava }
 *   POST /api/logout       (auth)                             → { ok }
 *   POST /api/logout-all   (auth)                             → { ok, sessions } — выход на всех устройствах
 *   POST /api/password     (auth) { old, password }           → { ok, sessions } — остальные сессии закрываются
 *   GET  /api/save         (auth)                             → { name, rev, save, device, savedAt, ava, social, mod, shop: { pending, tg } }
 *   PUT  /api/save         (auth) { save, rev, device }       → { rev } | 409 { rev, save, device }
 *   POST /api/save/export  (auth)                             → { code }       — зашифрованный сервером код сохранения из облака
 *   POST /api/save/import  (auth) { code }                    → { save, rev }  — расшифровать свой код и положить в облако
 *   GET  /api/leaderboard  (auth — необязательно)             → { at, byBalance, byLevel, me } (у игроков — badges)
 *   POST /api/badge        (auth) { id, day }                 → { badges, fresh } — значок за особый день (BADGES в lib.mjs)
 *   /api/rooms…            — см. rooms.mjs
 *   /api/inv…              — инвентарь Хинаты, кейсы, НДН коины — см. inv.mjs
 *   /api/comments…, /api/avatar…, /api/player, /api/admin/…, /api/suggestions — см. social.mjs
 */
import { scrypt, randomBytes, timingSafeEqual, createHash, createHmac, createCipheriv, createDecipheriv } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import {
  store, users, sessions, json, fail, ApiError, body, auth, sha, num, userKey, levelOf,
  putBoard, loadBoard, avatarUrl, byBalanceSort, byLevelSort, mutateJSON, killSessions, isModKey, newSession, dropBoardCache,
  BADGES, badgesOf, dayOnEarth,
} from './lib.mjs';
import { roomsHandler } from './rooms.mjs';
import { socialHandler, nameLock, clearNameLock, socialStats } from './social.mjs';
import { tgHandler, shopState } from './tg.mjs';
import { marketHandler } from './market.mjs';
import { bpHandler } from './bp.mjs';
import { check, flagText, indexFlag } from './guard.mjs';
import { notifyMods, maybeBroadcast } from './tg.mjs';
import { invHandler } from './inv.mjs';

const NAME_RE = /^[A-Za-zА-Яа-яЁё0-9_.-]{3,20}$/;

/* ---------- защита от подбора пароля: ndn-login → { f: [время неудачной попытки] } ---------- */
const LOGIN_WINDOW = 15 * 60e3;      // окно в 15 минут
const LOGIN_MAX_NAME = 5;            // неверных паролей на один ник
const LOGIN_MAX_IP = 20;             // на один адрес (в мобильных сетях адрес бывает общий)
const loginStore = () => store('ndn-login');
const clientIp = (req, context) => (context && context.ip) || req.headers.get('x-nf-client-connection-ip') || req.headers.get('x-forwarded-for') || 'unknown';
const loginIds = (key, req, context) => [['n_' + key, LOGIN_MAX_NAME], ['ip_' + sha('ndn-login:' + clientIp(req, context)).slice(0, 24), LOGIN_MAX_IP]];
const recent = (doc, t) => ((doc && doc.f) || []).filter((x) => t - x < LOGIN_WINDOW);

async function loginBlocked(ids) {
  const t = Date.now();
  let until = 0;
  for (const [id, max] of ids) {
    const f = recent(await loginStore().get(id, { type: 'json' }), t);
    if (f.length >= max) until = Math.max(until, f[f.length - max] + LOGIN_WINDOW);
  }
  return until;
}
async function loginFailed(ids) {
  const t = Date.now();
  await Promise.all(ids.map(([id]) =>
    mutateJSON(loginStore(), id, (cur) => ({ f: [...recent(cur, t), t].slice(-40) }), { create: true }).catch(() => {})));
}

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
  const v = await check(key, null, 0, save);           // гость принёс сохранение, которое игрой не объяснить
  if (v) user.flag = { ...v, at: now, prev: null, rev: 0 };
  const res = await users().setJSON(key, user, { onlyIfNew: true });
  if (!res.modified) return fail('taken', 409);
  await Promise.all([putBoard(key, user), clearNameLock(key)]);
  if (user.flag) await reportFlag(key, name, user.flag);
  const token = await newSession(key, name, now);
  return json({ token, name, rev: 1 });
}

async function login(req, context) {
  const b = await body(req);
  const name = String(b.username || '').trim();
  const password = String(b.password || '');
  if (!name || !password || name.length > 40 || password.length > 128) return fail('bad_credentials', 401);
  const key = userKey(name);
  const ids = loginIds(key, req, context);
  const blocked = await loginBlocked(ids);
  if (blocked) return fail('login_limit', 429, { next: blocked });
  const user = await users().get(key, { type: 'json' });
  // считаем хеш даже для несуществующего ника, чтобы по времени ответа нельзя было угадать занятые ники
  const salt = user ? Buffer.from(user.salt, 'hex') : randomBytes(16);
  const hash = await hashPassword(password, salt);
  if (!user || !timingSafeEqual(hash, Buffer.from(user.hash, 'hex'))) {
    await loginFailed(ids);
    return fail('bad_credentials', 401);
  }
  await loginStore().delete(ids[0][0]).catch(() => {});
  const token = await newSession(key, user.name, user.createdAt);
  return json({ token, name: user.name, rev: user.rev, save: user.save, device: user.device || '', ava: avatarUrl(key, user.ava) });
}

async function logout(req) {
  const a = await auth(req);
  if (a) await sessions().delete(a.sid);
  return json({ ok: true });
}

async function logoutAll(req) {
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  const n = await killSessions(a.key);
  return json({ ok: true, sessions: n });
}

async function changePassword(req, context) {
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  const b = await body(req);
  const old = String(b.old || ''), password = String(b.password || '');
  if (password.length < 6 || password.length > 128) return fail('bad_password', 400);
  const ids = loginIds(a.key, req, context);
  const blocked = await loginBlocked(ids);
  if (blocked) return fail('login_limit', 429, { next: blocked });
  const cur = await hashPassword(old.slice(0, 128), Buffer.from(a.user.salt, 'hex'));
  if (!timingSafeEqual(cur, Buffer.from(a.user.hash, 'hex'))) {
    await loginFailed(ids);
    return fail('bad_old_password', 400);
  }
  const salt = randomBytes(16);
  const hash = await hashPassword(password, salt);
  await mutateJSON(users(), a.key, (u) => ({ ...u, salt: salt.toString('hex'), hash: hash.toString('hex') }));
  const n = await killSessions(a.key, a.sid);
  return json({ ok: true, sessions: n });
}

async function getSave(req) {
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  const u = a.user;
  const [social, mod, shop] = await Promise.all([
    socialStats(a.key).catch(() => null), isModKey(a.key).catch(() => false), shopState(a.key, u).catch(() => null),
  ]);
  return json({ name: u.name, rev: u.rev, save: u.save, device: u.device || '', savedAt: u.savedAt, ava: avatarUrl(a.key, u.ava), social, mod, shop, badges: badgesOf(u) });
}

async function putSave(req) {
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  const b = await body(req);
  const save = cleanSave(b.save);
  if (!save) return fail('bad_save', 400);
  const device = String(b.device || '').slice(0, 64);
  let u = a.user, etag = a.etag;
  let v = u.flag ? null : await check(a.key, u.save, u.savedAt, save);
  // документ аккаунта могут менять и без сохранения (аватарка), поэтому при гонке перечитываем
  // и даём конфликт, только если прогресс правда записали с другого устройства
  for (let i = 0; i < 4; i++) {
    if (+b.rev !== u.rev && u.device !== device) return fail('conflict', 409, { rev: u.rev, save: u.save, device: u.device || '' });
    save.name = u.name;
    const next = { ...u, save, rev: u.rev + 1, savedAt: Date.now(), device };
    // подозрительно: сохранение принимаем, но прошлое держим в запасе и зовём модераторов (guard.mjs)
    const isNew = v && !u.flag;
    if (isNew) next.flag = { ...v, at: Date.now(), prev: u.save || null, rev: u.rev };
    const res = await users().setJSON(a.key, next, { onlyIfMatch: etag });
    if (res.modified) {
      await putBoard(a.key, next);
      if (isNew) await reportFlag(a.key, u.name, next.flag);
      return json({ rev: next.rev });
    }
    const fresh = await users().getWithMetadata(a.key, { type: 'json' });
    if (!fresh || !fresh.data) return fail('unauthorized', 401);
    u = fresh.data;
    etag = fresh.etag;
    if (!u.flag && !v) v = await check(a.key, u.save, u.savedAt, save);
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
    const mine = { name: a.user.name, balance: num(save.balance), earned, ...levelOf(earned), ava: a.user.ava || 0, badges: badgesOf(a.user), key: a.key };
    list = list.filter((x) => x.key !== a.key).concat(mine);
  }
  const strip = (x) => ({ name: x.name, balance: x.balance, level: x.level, levelName: x.levelName, ava: avatarUrl(x.key, x.ava), badges: x.badges || [], me: !!(a && x.key === a.key) });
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

/* ---------- значки за особые дни ----------
   Клиент сообщает свою дату (по часам устройства), сервер проверяет, что этот день где-то на Земле правда идёт.
   Значок даётся один раз и остаётся навсегда. */
async function badge(req) {
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  const b = await body(req);
  const id = String(b.id || ''), def = Object.hasOwn(BADGES, id) ? BADGES[id] : null;
  if (!def) return fail('bad_badge', 400);
  if (String(b.day || '') !== def.day || !dayOnEarth(def.day)) return fail('not_today', 400);
  if (a.user.badges && a.user.badges[id]) return json({ badges: badgesOf(a.user), fresh: false });
  const t = Date.now();
  const next = await mutateJSON(users(), a.key, (u) => ({ ...u, badges: { ...(u.badges || {}), [id]: (u.badges && u.badges[id]) || t } }));
  await Promise.all([putBoard(a.key, next), dropBoardCache().catch(() => {})]);
  return json({ badges: badgesOf(next), fresh: true });
}

/* ---------- код сохранения (экспорт / импорт) ----------
   Код шифрует и проверяет только сервер (AES-256-GCM): подправить его руками нельзя — испорченный код не расшифруется.
   Ключ — переменная окружения SAVE_KEY, а если её нет — выводится из TG_BOT_TOKEN (сменили токен — старые коды не подойдут).
   Экспорт берёт сохранение из облака аккаунта, импорт кладёт его обратно туда же и только в тот же аккаунт.
   Формат: NDN2:<base64url( iv 12 байт | tag 16 байт | зашифрованный deflate(JSON { k, at, save }) )>. */
function codeKey() {
  if (process.env.SAVE_KEY) return createHash('sha256').update(process.env.SAVE_KEY).digest();
  if (process.env.TG_BOT_TOKEN) return createHmac('sha256', 'ndn-save-code').update(process.env.TG_BOT_TOKEN).digest();
  if (process.env.NDN_STAND) return createHash('sha256').update('ndn-stand-save-key').digest();
  return null;
}
async function exportCode(req) {
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  if (a.user.flag) return fail('flagged', 403);        // пока модератор не разобрался — иначе подкрученное переживёт откат
  const key = codeKey();
  if (!key) return fail('no_key', 503);
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const data = deflateRawSync(JSON.stringify({ k: a.key, at: Date.now(), save: a.user.save || {} }));
  const ct = Buffer.concat([c.update(data), c.final()]);
  return json({ code: 'NDN2:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url') });
}
async function importCode(req) {
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  const key = codeKey();
  if (!key) return fail('no_key', 503);
  const b = await body(req);
  const raw = String(b.code || '').trim().replace(/\s+/g, '');
  if (!raw.startsWith('NDN2:')) return fail(raw.startsWith('NDN1:') || raw.startsWith('{') ? 'old_code' : 'bad_code', 400);
  let p;
  try {
    const buf = Buffer.from(raw.slice(5), 'base64url');
    const d = createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    p = JSON.parse(inflateRawSync(Buffer.concat([d.update(buf.subarray(28)), d.final()]), { maxOutputLength: MAX_SAVE_CODE }).toString());
  } catch {
    return fail('bad_code', 400);
  }
  if (p.k !== a.key) return fail('other_account', 400);
  const save = cleanSave(p.save);
  if (!save) return fail('bad_code', 400);
  const next = await mutateJSON(users(), a.key, (u) => ({ ...u, save, rev: u.rev + 1, savedAt: Date.now() }));
  await putBoard(a.key, next);
  return json({ save, rev: next.rev, at: p.at });
}
const MAX_SAVE_CODE = 2_000_000;

/** Подозрительное сохранение: в список для меню модератора и сообщение модераторам в бота. */
async function reportFlag(key, name, f) {
  await Promise.all([
    dropBoardCache().catch(() => {}),                    // сразу пропасть из рейтинга, а не через 30 с
    indexFlag(key, name, f).catch((e) => console.error('indexFlag', e)),
    notifyMods(flagText(name, f)).catch((e) => console.error('notifyMods', e)),
  ]);
}

/* ---------- router ---------- */
export default async (req, context) => {
  const route = new URL(req.url).pathname.replace(/^\/api\/?/, '').replace(/\/+$/, '');
  const m = req.method;
  // новости обновления в бота — один раз после деплоя (changelog.mjs), не задерживая ответ, если можно
  const news = maybeBroadcast().catch((e) => console.error('broadcast', e));
  if (context && typeof context.waitUntil === 'function') context.waitUntil(news); else await news;
  try {
    if (route === 'rooms' || route.startsWith('rooms/')) return await roomsHandler(req, route);
    if (route === 'register' && m === 'POST') return await register(req);
    if (route === 'login' && m === 'POST') return await login(req, context);
    if (route === 'logout' && m === 'POST') return await logout(req);
    if (route === 'logout-all' && m === 'POST') return await logoutAll(req);
    if (route === 'password' && m === 'POST') return await changePassword(req, context);
    if (route === 'save' && m === 'GET') return await getSave(req);
    if (route === 'save' && m === 'PUT') return await putSave(req);
    if (route === 'save/export' && m === 'POST') return await exportCode(req);
    if (route === 'save/import' && m === 'POST') return await importCode(req);
    if (route === 'leaderboard' && m === 'GET') return await leaderboard(req);
    if (route === 'badge' && m === 'POST') return await badge(req);
    if (route === 'health') return json({ ok: true });
    if (route === 'shop' || route.startsWith('shop/') || route.startsWith('tg/')) return await tgHandler(req, route);
    if (route === 'inv' || route.startsWith('inv/')) return await invHandler(req, route);
    if (route === 'market' || route.startsWith('market/')) return await marketHandler(req, route);
    if (route === 'bp' || route.startsWith('bp/')) return await bpHandler(req, route);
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
