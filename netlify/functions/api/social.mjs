/*
 * Хаб и общие штуки для аккаунтов: комментарии, аватарки, публичные профили, модерация.
 *
 *   GET    /api/comments?before=AT&limit=N   (auth — необязательно) → { list, more, total, me }
 *   POST   /api/comments        (auth) { text }        → { comment, next }   | 429 { next }
 *   DELETE /api/comments/ID     (модератор)            → { ok }
 *   POST   /api/comments/ID/like (auth) { on }        → { likes, liked }   — лайк (сердечко), свой нельзя
 *   PUT    /api/avatar          (auth) { image }       → { ava }             image — data:URL до 1 МБ
 *   DELETE /api/avatar          (auth)                 → { ava: null }
 *   GET    /api/avatar/KEY[?v=] → картинка
 *   GET    /api/player?name=N   → публичная статистика игрока (+ viewer — права смотрящего модератора)
 *   GET    /api/admin             (модератор)          → { me, mods, users, trash, flags, log } — «Меню модератора»
 *   POST   /api/admin/flag        (модератор) { key, act: 'ok' | 'rollback' }       — подозрительное сохранение (guard.mjs)
 *   POST   /api/admin/delete-user (модератор) { name } → { ok, removedComments } — аккаунт уходит в корзину на 14 дней
 *   POST   /api/admin/restore     (модератор) { key }  → { ok, name }   — вернуть аккаунт из корзины
 *   POST   /api/admin/promote     (модератор) { name } → { ok, next }   | 429 { next } — раз в сутки
 *   POST   /api/admin/demote      (riverskyq, vitaincc) { name } → { ok } — снять модератора
 *   POST   /api/admin/give        (модератор) { name, coins, note? } → { ok, name, coins } — выдать монеты казино:
 *                                 придут, когда игрок откроет казино; себе — только riverskyq и vitaincc
 *   GET    /api/suggestions       (модератор)          → { list }        — предложка за 7 дней
 *   POST   /api/suggestions       (кто угодно) { text } → { ok }         | 429 { next }
 */
import { randomBytes } from 'node:crypto';
import {
  store, users, board, meta, json, fail, body, auth, authLite, num, sha, userKey, levelOf,
  loadMods, modKeys, MOD_PROMOTE_EVERY, ROOT_MODS, avatarUrl, mutateJSON, putBoard, loadBoard, dropBoardCache,
  byBalanceSort, byLevelSort, killSessions, logMod, badgesOf,
} from './lib.mjs';
import { invStore, outfitOf, kotekName } from './inv.mjs';
import { queueGift } from './tg.mjs';
import { dropListings } from './market.mjs';
import { loadFlags, unindexFlag } from './guard.mjs';

const DAY = 24 * 3600e3;
export const COMMENT_COOLDOWN = 30 * DAY;   // один комментарий в 30 дней
export const NAME_LOCK = 14 * DAY;          // ник удалённого аккаунта свободен через 14 дней
export const COMMENT_MAX = 500;             // символов
const COMMENTS_KEEP = 5000;
const AVATAR_MAX = 1024 * 1024;             // 1 МБ
export const SUGGEST_TTL = 7 * DAY;         // предложения хранятся 7 дней
export const GIVE_MAX = 1e12;               // модератор выдаёт за раз не больше триллиона монет (защита от лишних нулей)
const GIVE_NOTE = 100;                      // символов в подписи к выдаче
const SUGGEST_MAX = 1000;                   // символов
const SUGGEST_PER_DAY = 3;                  // с одного аккаунта или адреса — не больше трёх в сутки

const comments = () => store('ndn-comments');     // один документ 'all' со списком (новые сверху)
const cmeta = () => store('ndn-comment-meta');    // ключ аккаунта → { last } — когда писал в последний раз
const avatars = () => store('ndn-avatars');       // ключ аккаунта → картинка
const deleted = () => store('ndn-deleted');       // ключ аккаунта → { name, at, by, user?, … } — корзина удалённых аккаунтов
const suggest = () => store('ndn-suggest');       // один документ 'all' со списком предложений

/* ---------- блокировка ника после удаления ---------- */
export async function nameLock(key) {
  const d = await deleted().get(key, { type: 'json' });
  return d && Date.now() - d.at < NAME_LOCK ? d.at + NAME_LOCK : 0;
}
export const clearNameLock = (key) => Promise.all([deleted().delete(key), avatars().delete('x_' + key)]);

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
  likes: (c.l || []).length,
  liked: !!(a && c.l && c.l.includes(a.key)),
});

/** Для достижений в казино: сколько мнений написал аккаунт и сколько лайков на них собрал. */
export async function socialStats(key) {
  const doc = await comments().get('all', { type: 'json' });
  let n = 0, likes = 0, given = 0;
  for (const c of (doc && doc.list) || []) {
    if (c.k === key) { n++; likes += (c.l || []).length; }
    else if (c.l && c.l.includes(key)) given++;
  }
  return { comments: n, likes, given };
}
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
  const [a, err] = await requireMod(req);
  if (err) return err;
  let found = null;
  await mutateJSON(comments(), 'all', (doc) => {
    found = doc.list.find((c) => c.id === id) || null;
    return found ? { list: doc.list.filter((c) => c.id !== id) } : undefined;
  });
  if (!found) return fail('no_comment', 404);
  await logMod(a.user.name, 'comment_delete', found.n, found.t);
  return json({ ok: true });
}

async function likeComment(req, id) {
  const a = await authLite(req);
  if (!a) return fail('unauthorized', 401);
  const b = await body(req);
  const on = b.on !== false;
  let res = null, err = null;
  await mutateJSON(comments(), 'all', (doc) => {
    const c = doc.list.find((x) => x.id === id);
    if (!c) { err = 'no_comment'; return undefined; }
    if (c.k === a.key) { err = 'own_comment'; return undefined; }
    const l = (c.l || []).filter((k) => k !== a.key);
    if (on) l.push(a.key);
    res = { likes: l.length, liked: on };
    if (l.length === (c.l || []).length && on === (c.l || []).includes(a.key)) return undefined; // ничего не поменялось
    return { list: doc.list.map((x) => (x === c ? { ...c, l } : x)) };
  });
  if (err) return fail(err, err === 'no_comment' ? 404 : 400);
  return json(res);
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
// достижения игрока: { id: когда получено } → только корректные id
function achOf(v) {
  const out = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [id, t] of Object.entries(v).slice(0, 200)) if (/^[a-z0-9_]{1,24}$/.test(id)) out[id] = stamp(t) || 1;
  return out;
}
const finite = (v) => (Number.isFinite(+v) && +v > 0 ? Math.min(+v, 1e9) : 0);
const stamp = (v) => (Number.isFinite(+v) && +v > 1e12 && +v < Date.now() + 864e5 ? +v : 0); // метка времени в мс

async function player(req) {
  const name = String(new URL(req.url).searchParams.get('name') || '').trim();
  if (!name || name.length > 40) return fail('no_player', 404);
  const key = userKey(name);
  const [u, data, a, modDoc, invDoc] = await Promise.all([users().get(key, { type: 'json' }), loadBoard(), authLite(req).catch(() => null), loadMods(),
    invStore().get(key, { type: 'json' }).catch(() => null)]);
  if (!u) return fail('no_player', 404);
  const mods = modKeys(modDoc);
  // что может сделать смотрящий, если он модератор
  const viewer = a && mods.has(a.key) ? { mod: true, root: rootKeys().has(a.key), promoteNext: promoteNext(modDoc, a.key) } : null;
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
    ach: achOf(save.ach),
    badges: badgesOf(u),
    kotek: save.kotek && typeof save.kotek === 'object'
      ? { lvl: Math.max(1, Math.min(100, num(save.kotek.lvl, 100))), name: kotekName(save.kotek.name), ...outfitOf(invDoc) } : null,
    mod: mods.has(key),
    me: !!(a && a.key === key),
    viewer,
  });
}

/* ---------- модерация ---------- */
const TRASH_AVA = (key) => 'x_' + key;        // аватарка аккаунта, который лежит в корзине

async function deleteUser(req) {
  const [a, err] = await requireMod(req);
  if (err) return err;
  const b = await body(req);
  const name = String(b.name || '').trim();
  if (!name || name.length > 40) return fail('no_player', 404);
  const key = userKey(name);
  if (key === a.key) return fail('self', 400);
  if (a.mods.has(key)) return fail('is_mod', 400);     // модераторов не удаляют
  const u = await users().get(key, { type: 'json' });
  if (!u) return fail('no_player', 404);
  const at = Date.now();

  // аватарку перекладываем в корзину, чтобы её можно было вернуть
  let hadAva = false;
  const av = await avatars().getWithMetadata(key, { type: 'arrayBuffer' }).catch(() => null);
  if (av && av.data) { await avatars().set(TRASH_AVA(key), av.data, { metadata: av.metadata || {} }); hadAva = true; }
  const cm = await cmeta().get(key, { type: 'json' }).catch(() => null);
  await dropListings(key);        // лоты удалённого снимаем с рынка; при восстановлении вещи вернутся из корзины
  const inv = await invStore().get(key, { type: 'json' }).catch(() => null);

  // комментарии автора и его лайки на чужих комментариях
  let removed = [], liked = [];
  await mutateJSON(comments(), 'all', (doc) => {
    removed = doc.list.filter((c) => c.k === key);
    liked = doc.list.filter((c) => c.k !== key && c.l && c.l.includes(key)).map((c) => c.id);
    if (!removed.length && !liked.length) return undefined;
    return { list: doc.list.filter((c) => c.k !== key).map((c) => (c.l && c.l.includes(key) ? { ...c, l: c.l.filter((k) => k !== key) } : c)) };
  });

  // корзина: всё, что нужно для восстановления, лежит 14 дней
  await deleted().setJSON(key, { name: u.name, at, by: a.user.name, user: u, comments: removed, liked, cm: cm || null, ava: hadAva, inv: inv || null });
  await users().delete(key);
  await Promise.all([board().delete(key), avatars().delete(key), cmeta().delete(key), invStore().delete(key)]);
  await dropBoardCache();
  const sessionsKilled = await killSessions(key);
  await logMod(a.user.name, 'user_delete', u.name);
  return json({ ok: true, name: u.name, removedComments: removed.length, sessions: sessionsKilled, until: at + NAME_LOCK });
}

async function restoreUser(req) {
  const [a, err] = await requireMod(req);
  if (err) return err;
  const b = await body(req);
  const key = String(b.key || '');
  if (!/^u_[A-Za-z0-9_-]{1,200}$/.test(key)) return fail('no_trash', 404);
  const d = await deleted().get(key, { type: 'json' });
  if (!d || !d.user || Date.now() - d.at >= NAME_LOCK) return fail('no_trash', 404);
  const w = await users().setJSON(key, d.user, { onlyIfNew: true });
  if (!w.modified) return fail('taken', 409);
  await putBoard(key, d.user);
  if (d.ava) {
    const av = await avatars().getWithMetadata(TRASH_AVA(key), { type: 'arrayBuffer' }).catch(() => null);
    if (av && av.data) { await avatars().set(key, av.data, { metadata: av.metadata || {} }); await avatars().delete(TRASH_AVA(key)); }
  }
  if (d.cm) await cmeta().setJSON(key, d.cm);
  if (d.inv) await invStore().setJSON(key, d.inv);
  if ((d.comments && d.comments.length) || (d.liked && d.liked.length)) {
    const back = new Set(d.liked || []);
    await mutateJSON(comments(), 'all', (doc) => {
      const list = ((doc && doc.list) || []).map((c) => (back.has(c.id) && !(c.l || []).includes(key) ? { ...c, l: [...(c.l || []), key] } : c));
      const have = new Set(list.map((c) => c.id));
      for (const c of d.comments || []) if (!have.has(c.id)) list.push(c);
      list.sort((x, y) => y.at - x.at);
      return { list: list.slice(0, COMMENTS_KEEP) };
    }, { create: true });
  }
  await deleted().delete(key);
  await dropBoardCache();
  await logMod(a.user.name, 'user_restore', d.name);
  return json({ ok: true, name: d.name });
}

/** Корзина: удалённые за 14 дней. Старые записи заодно вычищаются. */
async function loadTrash() {
  const st = deleted();
  const { blobs } = await st.list();
  const now = Date.now();
  const out = [];
  await Promise.all(blobs.map(async (bl) => {
    const d = await st.get(bl.key, { type: 'json' }).catch(() => null);
    if (!d) return;
    if (now - d.at >= NAME_LOCK) {
      await st.delete(bl.key);
      await avatars().delete(TRASH_AVA(bl.key)).catch(() => {});
      return;
    }
    out.push({ key: bl.key, name: d.name, at: d.at, by: d.by || null, until: d.at + NAME_LOCK, canRestore: !!d.user, comments: (d.comments || []).length });
  }));
  return out.sort((x, y) => y.at - x.at);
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
  await logMod(a.user.name, 'promote', u.name);
  return json({ ok: true, name: u.name, next: now + MOD_PROMOTE_EVERY });
}

const rootKeys = () => new Set(ROOT_MODS.map((n) => userKey(n)));

/* Выдать монеты казино. Монеты живут в сохранении игрока, поэтому выдача ждёт в ndn-purchases, пока игрок
   не откроет казино (там они зачисляются ровно один раз). Назначенные модераторы не могут выдавать себе. */
const groupDigits = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
async function giveCoins(req) {
  const [a, err] = await requireMod(req);
  if (err) return err;
  const b = await body(req);
  const coins = Math.floor(Number(b.coins));
  if (!Number.isFinite(coins) || coins < 1 || coins > GIVE_MAX) return fail('bad_amount', 400, { max: GIVE_MAX });
  const name = String(b.name || '').trim();
  if (!name || name.length > 40) return fail('no_player', 404);
  const key = userKey(name);
  if (key === a.key && !rootKeys().has(a.key)) return fail('self_give', 403);
  const u = await users().get(key, { type: 'json' });
  if (!u) return fail('no_player', 404);
  const note = cleanText(b.note).replace(/\s+/g, ' ').trim().slice(0, GIVE_NOTE);
  await queueGift(key, { n: coins, by: a.user.name, ...(note ? { note } : {}) });
  await logMod(a.user.name, 'coins_give', u.name, `${groupDigits(coins)} монет${note ? ` · ${note}` : ''}`);
  return json({ ok: true, name: u.name, coins });
}

async function demote(req) {
  const [a, err] = await requireMod(req);
  if (err) return err;
  if (!rootKeys().has(a.key)) return fail('root_only', 403);
  const b = await body(req);
  const name = String(b.name || '').trim();
  const key = userKey(name || '-');
  if (rootKeys().has(key)) return fail('is_root', 400);
  let gone = null;
  await mutateJSON(meta(), 'mods', (cur) => {
    const list = (cur && cur.list) || [];
    gone = list.find((m) => m.key === key) || null;
    return gone ? { list: list.filter((m) => m.key !== key), last: (cur && cur.last) || {} } : undefined;
  }, { create: true });
  if (!gone) return fail('not_mod', 400);
  await logMod(a.user.name, 'demote', gone.name);
  return json({ ok: true, name: gone.name });
}

/** Всё для «Меню модератора» одним запросом. */
async function adminOverview(req) {
  const [a, err] = await requireMod(req);
  if (err) return err;
  const roots = rootKeys();
  const [boardData, trash, logDoc, flags] = await Promise.all([loadBoard(true), loadTrash(), meta().get('modlog', { type: 'json' }), loadFlags()]);
  const mods = [
    ...ROOT_MODS.map((n) => ({ name: (boardData.list.find((x) => x.key === userKey(n)) || {}).name || n, root: true })),
    ...a.modDoc.list.filter((m) => !roots.has(m.key)).map((m) => ({ name: m.name, by: m.by, at: m.at, root: false })),
  ];
  const usersList = boardData.list
    .map((x) => ({ name: x.name, level: x.level, levelName: x.levelName, balance: x.balance, ava: avatarUrl(x.key, x.ava), mod: a.mods.has(x.key), seen: x.at || 0 }))
    .sort((x, y) => x.name.localeCompare(y.name, 'ru'));
  return json({
    me: { name: a.user.name, root: roots.has(a.key), promoteNext: promoteNext(a.modDoc, a.key) },
    mods,
    users: usersList,
    trash,
    flags,
    log: ((logDoc && logDoc.list) || []).slice(0, 100),
    now: Date.now(),
  });
}

/* ---------- подозрительные сохранения (guard.mjs) ----------
   ok — снять отметку (просто повезло); rollback — вернуть сохранение, которое было до подозрительного. */
async function resolveFlag(req) {
  const [a, err] = await requireMod(req);
  if (err) return err;
  const b = await body(req);
  const key = String(b.key || '');
  const act = b.act === 'rollback' ? 'rollback' : b.act === 'ok' ? 'ok' : '';
  if (!key || !act) return fail('bad_request', 400);
  let name = '';
  const u = await mutateJSON(users(), key, (cur) => {
    name = cur.name;
    if (!cur.flag) return undefined;
    const { flag, ...rest } = cur;
    if (act === 'ok') return rest;
    // откат: прошлое сохранение (у подозрительного с регистрации — чистый старт); другие устройства получат конфликт и подтянут его
    const save = flag.prev || { balance: 1000, name: cur.name };
    return { ...rest, save: { ...save, name: cur.name }, rev: cur.rev + 1, savedAt: Date.now(), device: 'rollback' };
  });
  await unindexFlag(key);
  if (!u) return json({ ok: true, gone: true });
  await putBoard(key, u);
  await dropBoardCache();
  await logMod(a.user.name, act === 'ok' ? 'flag_ok' : 'flag_rollback', name || key);
  return json({ ok: true });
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
  r = /^comments\/([A-Za-z0-9_-]{1,24})\/like$/.exec(route);
  if (r && m === 'POST') return likeComment(req, r[1]);
  if (route === 'avatar' && m === 'PUT') return putAvatar(req);
  if (route === 'avatar' && m === 'DELETE') return deleteAvatar(req);
  r = /^avatar\/(u_[A-Za-z0-9_-]{1,200})$/.exec(route);
  if (r && (m === 'GET' || m === 'HEAD')) return getAvatar(req, r[1]);
  if (route === 'player' && m === 'GET') return player(req);
  if (route === 'admin' && m === 'GET') return adminOverview(req);
  if (route === 'admin/delete-user' && m === 'POST') return deleteUser(req);
  if (route === 'admin/restore' && m === 'POST') return restoreUser(req);
  if (route === 'admin/promote' && m === 'POST') return promote(req);
  if (route === 'admin/demote' && m === 'POST') return demote(req);
  if (route === 'admin/give' && m === 'POST') return giveCoins(req);
  if (route === 'admin/flag' && m === 'POST') return resolveFlag(req);
  if (route === 'suggestions' && m === 'GET') return listSuggestions(req);
  if (route === 'suggestions' && m === 'POST') return postSuggestion(req, context);
  return null;
}
