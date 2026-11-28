/*
 * Хаб и общие штуки для аккаунтов: комментарии, аватарки, публичные профили, модерация.
 *
 *   GET    /api/comments?before=AT&limit=N   (auth — необязательно) → { list, more, total, me }
 *   POST   /api/comments        (auth) { text }        → { comment, next }   | 429 { next }
 *   DELETE /api/comments/ID     (модератор)            → { ok }
 *   PUT    /api/avatar          (auth) { image }       → { ava }             image — data:URL до 1 МБ
 *   DELETE /api/avatar          (auth)                 → { ava: null }
 *   GET    /api/avatar/KEY[?v=] → картинка
 *   GET    /api/player?name=N   → публичная статистика игрока (+ viewer — права смотрящего модератора)
 *   POST   /api/admin/delete-user (модератор) { name } → { ok, removedComments }
 *   POST   /api/admin/promote     (модератор) { name } → { ok, next }   | 429 { next } — раз в сутки
 *   GET    /api/suggestions       (модератор)          → { list }        — предложка за 7 дней
 *   POST   /api/suggestions       (кто угодно) { text } → { ok }         | 429 { next }
 */
import { randomBytes } from 'node:crypto';
import {
  store, users, sessions, board, meta, json, fail, body, auth, authLite, num, sha, userKey, levelOf,
  loadMods, modKeys, MOD_PROMOTE_EVERY, avatarUrl, mutateJSON, putBoard, loadBoard, dropBoardCache, byBalanceSort, byLevelSort,
} from './lib.mjs';

const DAY = 24 * 3600e3;
export const COMMENT_COOLDOWN = 30 * DAY;   // один комментарий в 30 дней
export const NAME_LOCK = 14 * DAY;          // ник удалённого аккаунта свободен через 14 дней
export const COMMENT_MAX = 500;             // символов
const COMMENTS_KEEP = 5000;
const AVATAR_MAX = 1024 * 1024;             // 1 МБ
export const SUGGEST_TTL = 7 * DAY;         // предложения хранятся 7 дней
const SUGGEST_MAX = 1000;                   // символов
const SUGGEST_PER_DAY = 3;                  // с одного аккаунта или адреса — не больше трёх в сутки

const comments = () => store('ndn-comments');     // один документ 'all' со списком (новые сверху)
const cmeta = () => store('ndn-comment-meta');    // ключ аккаунта → { last } — когда писал в последний раз
const avatars = () => store('ndn-avatars');       // ключ аккаунта → картинка
const deleted = () => store('ndn-deleted');       // ключ аккаунта → { name, at } — удалённые ники
const suggest = () => store('ndn-suggest');       // один документ 'all' со списком предложений

/* ---------- блокировка ника после удаления ---------- */
export async function nameLock(key) {
  const d = await deleted().get(key, { type: 'json' });
  return d && Date.now() - d.at < NAME_LOCK ? d.at + NAME_LOCK : 0;
}
export const clearNameLock = (key) => deleted().delete(key);

/* ---------- комментарии ---------- */
function cleanText(t) {
  return String(t || '')
    .replace(/\r\n?/g, '\n')
    // управляющие символы и «невидимки», которыми ломают вёрстку (ZWJ для эмодзи оставляем)
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F​‎‏‪-‮⁦-⁩﻿]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
const commentView = (c, avaMap, a, mods) => ({
  id: c.id, name: c.n, text: c.t, at: c.at,
  ava: avatarUrl(c.k, avaMap.get(c.k)),
  mine: !!(a && a.key === c.k),
  mod: mods.has(c.k),
});
const promoteNext = (doc, key) => {
  const t = (doc.last[key] || 0) + MOD_PROMOTE_EVERY;
  return t > Date.now() ? t : 0;
};

async function cooldownOf(key) {
  const cm = await cmeta().get(key, { type: 'json' });
  const next = cm && cm.last ? cm.last + COMMENT_COOLDOWN : 0;
  return next > Date.now() ? next : 0;
}

async function listComments(req) {
  const url = new URL(req.url);
  const before = +url.searchParams.get('before') || Infinity;
  const limit = Math.max(1, Math.min(50, +url.searchParams.get('limit') || 30));
  const [doc, boardData, a, modDoc] = await Promise.all([
    comments().get('all', { type: 'json' }),
    loadBoard(),
    authLite(req).catch(() => null),
    loadMods(),
  ]);
  const mods = modKeys(modDoc);
  const all = (doc && doc.list) || [];
  const avaMap = new Map(boardData.list.map((x) => [x.key, x.ava || 0]));
  const older = all.filter((c) => c.at < before);
  let me = null;
  if (a) {
    const admin = mods.has(a.key);
    me = { name: a.name, admin, next: await cooldownOf(a.key), ava: avatarUrl(a.key, avaMap.get(a.key)), ...(admin ? { promoteNext: promoteNext(modDoc, a.key) } : {}) };
  }
  return json({ list: older.slice(0, limit).map((c) => commentView(c, avaMap, a, mods)), more: older.length > limit, total: all.length, me, now: Date.now() });
}

async function postComment(req) {
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  const b = await body(req);
  const text = cleanText(b.text);
  if (!text) return fail('empty', 400);
  if ([...text].length > COMMENT_MAX) return fail('too_long', 400);
  const now = Date.now();

  // проверка «раз в 30 дней» — атомарно, чтобы два одновременных запроса не прошли оба
  const cm = await cmeta().getWithMetadata(a.key, { type: 'json' });
  const last = (cm && cm.data && cm.data.last) || 0;
  if (last && now - last < COMMENT_COOLDOWN) return fail('too_soon', 429, { next: last + COMMENT_COOLDOWN });
  const w = await cmeta().setJSON(a.key, { last: now }, cm && cm.data ? { onlyIfMatch: cm.etag } : { onlyIfNew: true });
  if (!w.modified) return fail('too_soon', 429, { next: now + COMMENT_COOLDOWN });

  const c = { id: randomBytes(6).toString('base64url'), k: a.key, n: a.user.name, t: text, at: now };
  try {
    await mutateJSON(comments(), 'all', (doc) => ({ list: [c, ...((doc && doc.list) || [])].slice(0, COMMENTS_KEEP) }), { create: true });
  } catch (e) {
    // комментарий не записался — возвращаем право написать
    if (last) await cmeta().setJSON(a.key, { last }).catch(() => {});
    else await cmeta().delete(a.key).catch(() => {});
    throw e;
  }
  const avaMap = new Map([[a.key, a.user.ava || 0]]);
  const mods = modKeys(await loadMods());
  return json({ comment: commentView(c, avaMap, a, mods), next: now + COMMENT_COOLDOWN });
}

async function requireMod(req) {
  const a = await auth(req);
  if (!a) return [null, fail('unauthorized', 401)];
  const modDoc = await loadMods();
  const mods = modKeys(modDoc);
  if (!mods.has(a.key)) return [null, fail('forbidden', 403)];
  return [{ ...a, mods, modDoc }, null];
}

async function deleteComment(req, id) {
  const [, err] = await requireMod(req);
  if (err) return err;
  let found = false;
  await mutateJSON(comments(), 'all', (doc) => {
    const list = doc.list.filter((c) => c.id !== id);
    found = list.length !== doc.list.length;
    return found ? { list } : undefined;
  });
  return found ? json({ ok: true }) : fail('no_comment', 404);
}

/* ---------- аватарки ---------- */
function sniff(buf) {
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.toString('hex', 0, 8) === '89504e470d0a1a0a') return 'image/png';
  return null;
}

async function setUserAva(key, ver) {
  const u = await mutateJSON(users(), key, (cur) => ({ ...cur, ava: ver }));
  if (u) await putBoard(key, u);
  await dropBoardCache();
  return u;
}

async function putAvatar(req) {
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  const b = await body(req);
  const m = /^data:image\/[a-z+.-]+;base64,([A-Za-z0-9+/=]+)$/.exec(String(b.image || ''));
  if (!m) return fail('bad_image', 400);
  const buf = Buffer.from(m[1], 'base64');
  if (!buf.length) return fail('bad_image', 400);
  if (buf.length > AVATAR_MAX) return fail('image_too_big', 413);
  const type = sniff(buf);
  if (!type) return fail('bad_image', 400);
  const ver = Date.now();
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  await avatars().set(a.key, ab, { metadata: { type, ver } });
  await setUserAva(a.key, ver);
  return json({ ava: avatarUrl(a.key, ver) });
}

async function deleteAvatar(req) {
  const a = await auth(req);
  if (!a) return fail('unauthorized', 401);
  await avatars().delete(a.key);
  await setUserAva(a.key, 0);
  return json({ ava: null });
}

async function getAvatar(req, key) {
  const r = await avatars().getWithMetadata(key, { type: 'arrayBuffer' });
  if (!r || !r.data) return new Response(null, { status: 404, headers: { 'cache-control': 'public, max-age=120' } });
  const versioned = new URL(req.url).searchParams.has('v');
  return new Response(r.data, {
    headers: {
      'content-type': (r.metadata && r.metadata.type) || 'image/webp',
      'cache-control': versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
    },
  });
}

/* ---------- публичный профиль ---------- */
const finite = (v) => (Number.isFinite(+v) && +v > 0 ? Math.min(+v, 1e9) : 0);
const stamp = (v) => (Number.isFinite(+v) && +v > 1e12 && +v < Date.now() + 864e5 ? +v : 0); // метка времени в мс

async function player(req) {
  const name = String(new URL(req.url).searchParams.get('name') || '').trim();
  if (!name || name.length > 40) return fail('no_player', 404);
  const key = userKey(name);
  const [u, data, a, modDoc] = await Promise.all([users().get(key, { type: 'json' }), loadBoard(), authLite(req).catch(() => null), loadMods()]);
  if (!u) return fail('no_player', 404);
  const mods = modKeys(modDoc);
  // что может сделать смотрящий, если он модератор
  const viewer = a && mods.has(a.key) ? { mod: true, promoteNext: promoteNext(modDoc, a.key) } : null;
  const save = u.save || {};
  const st = save.stats || {};
  const T = save.tapper || {};
  const earned = num(T.earned);
  const balance = num(save.balance);

  const byGame = {};
  if (st.byGame && typeof st.byGame === 'object') {
    for (const [g, v] of Object.entries(st.byGame)) {
      if (/^[a-z]{1,12}$/.test(g) && v && typeof v === 'object') byGame[g] = { n: num(v.n), w: num(v.w), p: num(v.p) };
    }
  }
  const cards = {};
  if (T.cards && typeof T.cards === 'object') {
    for (const [id, lvl] of Object.entries(T.cards)) if (/^[A-Za-z0-9_-]{1,32}$/.test(id)) cards[id] = num(lvl, 1000);
  }

  // места в рейтинге — по свежим данным этого игрока
  const list = data.list.filter((x) => x.key !== key).concat({ key, balance, earned });
  const rankBalance = [...list].sort(byBalanceSort).findIndex((x) => x.key === key) + 1;
  const rankLevel = [...list].sort(byLevelSort).findIndex((x) => x.key === key) + 1;

  return json({
    name: u.name,
    ava: avatarUrl(key, u.ava),
    joinedAt: u.createdAt,
    playingSince: Math.min(stamp(save.createdAt) || u.createdAt, u.createdAt),
    seenAt: u.savedAt || 0,
    balance, earned, ...levelOf(earned),
    rankBalance, rankLevel, total: list.length,
    stats: { bets: num(st.bets), wagered: num(st.wagered), won: num(st.won), bestWin: num(st.bestWin), bestMult: finite(st.bestMult), byGame },
    tapper: { taps: num(T.taps), earned, cards },
    mod: mods.has(key),
    me: !!(a && a.key === key),
    viewer,
  });
}

/* ---------- модерация ---------- */
async function killSessions(key) {
  const st = sessions();
  const { blobs } = await st.list();
  const now = Date.now();
  let n = 0;
  for (let i = 0; i < blobs.length; i += 50) {
    await Promise.all(blobs.slice(i, i + 50).map(async (b) => {
      const s = await st.get(b.key, { type: 'json' }).catch(() => null);
      // заодно чистим протухшие сессии
      if (!s || s.key === key || s.exp < now) { await st.delete(b.key); if (s && s.key === key) n++; }
    }));
  }
  return n;
}

async function deleteUser(req) {
  const [a, err] = await requireMod(req);
  if (err) return err;
  const b = await body(req);
  const name = String(b.name || '').trim();
  if (!name || name.length > 40) return fail('no_player', 404);
  const key = userKey(name);
  if (key === a.key) return fail('self', 400);
  if (a.mods.has(key)) return fail('is_mod', 400);     // модераторы друг друга не удаляют
  const u = await users().get(key, { type: 'json' });
  if (!u) return fail('no_player', 404);
  const at = Date.now();

  await deleted().setJSON(key, { name: u.name, at, by: a.user.name });
  await users().delete(key);
  await Promise.all([board().delete(key), avatars().delete(key), cmeta().delete(key)]);
  let removed = 0;
  await mutateJSON(comments(), 'all', (doc) => {
    const list = doc.list.filter((c) => c.k !== key);
    removed = doc.list.length - list.length;
    return removed ? { list } : undefined;
  });
  await dropBoardCache();
  const sessionsKilled = await killSessions(key);
  return json({ ok: true, name: u.name, removedComments: removed, sessions: sessionsKilled, until: at + NAME_LOCK });
}

async function promote(req) {
  const [a, err] = await requireMod(req);
  if (err) return err;
  const b = await body(req);
  const name = String(b.name || '').trim();
  if (!name || name.length > 40) return fail('no_player', 404);
  const key = userKey(name);
  if (a.mods.has(key)) return fail('already_mod', 400);
  const u = await users().get(key, { type: 'json' });
  if (!u) return fail('no_player', 404);
  const now = Date.now();
  let soon = 0;
  // проверка «раз в сутки» и запись — одним атомарным изменением документа
  await mutateJSON(meta(), 'mods', (cur) => {
    const doc = { list: (cur && cur.list) || [], last: (cur && cur.last) || {} };
    const next = (doc.last[a.key] || 0) + MOD_PROMOTE_EVERY;
    if (next > now) { soon = next; return undefined; }
    if (doc.list.some((m) => m.key === key)) return undefined;
    return { list: [...doc.list, { key, name: u.name, by: a.user.name, at: now }], last: { ...doc.last, [a.key]: now } };
  }, { create: true });
  if (soon) return fail('promote_soon', 429, { next: soon });
  return json({ ok: true, name: u.name, next: now + MOD_PROMOTE_EVERY });
}

/* ---------- предложка ---------- */
const freshOnly = (list, now = Date.now()) => list.filter((x) => now - x.at < SUGGEST_TTL);

async function listSuggestions(req) {
  const [, err] = await requireMod(req);
  if (err) return err;
  const doc = await suggest().get('all', { type: 'json' });
  const list = freshOnly((doc && doc.list) || []).map((x) => ({ id: x.id, name: x.n || null, text: x.t, at: x.at, until: x.at + SUGGEST_TTL }));
  return json({ list });
}

async function postSuggestion(req, context) {
  const b = await body(req);
  const text = cleanText(b.text);
  if (!text) return fail('empty', 400);
  if ([...text].length > SUGGEST_MAX) return fail('too_long', 400);
  const a = await authLite(req).catch(() => null);
  // отправитель: аккаунт, а для гостей — хеш адреса (сам адрес не храним)
  const ip = (context && context.ip) || req.headers.get('x-nf-client-connection-ip') || req.headers.get('x-forwarded-for') || 'unknown';
  const from = a ? a.key : 'ip_' + sha('ndn-suggest:' + ip).slice(0, 24);
  const now = Date.now();
  let soon = 0;
  await mutateJSON(suggest(), 'all', (cur) => {
    const list = freshOnly((cur && cur.list) || [], now);
    const mine = list.filter((x) => x.s === from && now - x.at < DAY).sort((x, y) => x.at - y.at);
    if (mine.length >= SUGGEST_PER_DAY) { soon = mine[0].at + DAY; return undefined; }
    const item = { id: randomBytes(6).toString('base64url'), s: from, n: a ? a.name : null, t: text, at: now };
    return { list: [item, ...list].slice(0, 1000) };
  }, { create: true });
  if (soon) return fail('suggest_soon', 429, { next: soon });
  return json({ ok: true });
}

/* ---------- router ---------- */
export async function socialHandler(req, route, context) {
  const m = req.method;
  if (route === 'comments' && m === 'GET') return listComments(req);
  if (route === 'comments' && m === 'POST') return postComment(req);
  let r = /^comments\/([A-Za-z0-9_-]{1,24})$/.exec(route);
  if (r && m === 'DELETE') return deleteComment(req, r[1]);
  if (route === 'avatar' && m === 'PUT') return putAvatar(req);
  if (route === 'avatar' && m === 'DELETE') return deleteAvatar(req);
  r = /^avatar\/(u_[A-Za-z0-9_-]{1,200})$/.exec(route);
  if (r && (m === 'GET' || m === 'HEAD')) return getAvatar(req, r[1]);
  if (route === 'player' && m === 'GET') return player(req);
  if (route === 'admin/delete-user' && m === 'POST') return deleteUser(req);
  if (route === 'admin/promote' && m === 'POST') return promote(req);
  if (route === 'suggestions' && m === 'GET') return listSuggestions(req);
  if (route === 'suggestions' && m === 'POST') return postSuggestion(req, context);
  return null;
}
