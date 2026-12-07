/*
 * Мягкая проверка правдоподобия сохранений казино (монеты живут в браузере, поэтому их можно подкрутить).
 * Сервер не пересчитывает игру, а ловит то, что игрой не объяснить: баланс вырос сильнее, чем выигрыши,
 * доход тапалки и разумный запас, или выигрыши выросли без ставок. Такое сохранение принимается, но аккаунт
 * получает отметку flag: прошлое сохранение лежит в запасе, игрок скрыт из рейтинга, рынок, обмен и
 * НДН коины за уровни котэка закрыты. Модераторам приходит сообщение в бота (у кого привязан Telegram),
 * в «Меню модератора» → «Подозрительные» отметку снимают («Всё нормально») или откатывают сохранение.
 *
 *   в документе аккаунта: flag: { at, why: 'balance' | 'wins', from, to, extra, prev (сохранение до), rev }
 *   ndn-meta/flags: { list: [{ key, name, at, why, from, to, extra }] } — для меню модератора
 *
 * Пороги — GUARD (мягкие: лучше пропустить хитрую подкрутку, чем пометить везунчика).
 */
import { meta, num, mutateJSON, store } from './lib.mjs';

export const GUARD = {
  floor: 5e7,         // столько «необъяснимых» монет прощается всегда (колесо, промокоды, достижения, мини-игры…)
  balanceX: 2,        // …или вдвое больше прошлого баланса
  earnedShare: 0.5,   // …или половина всего, что тапалка заработала за всё время (награды «часы дохода»)
  maxMult: 10000,     // выигрыши больше ставок × 10 000 — так не бывает
};
const START_BALANCE = 1000;
const get = (s, path) => num(path.reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), s));

/** Сравнить новое сохранение с прошлым (prev = null — регистрация). gifts — монеты от модераторов за это время. */
export function judge(prev, next, gifts = 0) {
  const P = prev || { balance: START_BALANCE };
  const pb = get(P, ['balance']), nb = get(next, ['balance']);
  const grow = (path) => Math.max(0, get(next, path) - get(P, path));
  const won = grow(['stats', 'won']), wag = grow(['stats', 'wagered']), earned = grow(['tapper', 'earned']);
  const allow = Math.max(GUARD.floor, pb * GUARD.balanceX, get(P, ['tapper', 'earned']) * GUARD.earnedShare) + gifts;
  const extra = nb - pb - (won - wag + earned);
  if (extra > allow) return { why: 'balance', from: pb, to: nb, extra: Math.round(extra) };
  if (won > wag * GUARD.maxMult + GUARD.floor) return { why: 'wins', from: pb, to: nb, extra: Math.round(won - wag) };
  return null;
}

/** Монеты, которые модераторы выдали и казино забрало после времени since (они законно поднимают баланс). */
export async function giftsSince(key, since) {
  const d = await store('ndn-purchases').get(key, { type: 'json' }).catch(() => null);
  return ((d && d.list) || []).filter((x) => x.p === 'coins' && x.c && x.c >= since - 60e3 && !x.r).reduce((s, x) => s + num(x.n), 0);
}

/** Проверка с учётом подарков: читаем покупки, только если без них сохранение выглядит подозрительно. */
export async function check(key, prev, prevAt, next) {
  const v = judge(prev, next);
  if (!v) return null;
  const gifts = await giftsSince(key, prevAt || 0);
  return gifts ? judge(prev, next, gifts) : v;
}

const groupDigits = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
export const flagText = (name, f) =>
  `⚠️ Подозрительное сохранение: ${name}\n` +
  (f.why === 'wins'
    ? `Выигрыши выросли на ${groupDigits(f.extra)} почти без ставок.`
    : `Баланс ${groupDigits(f.from)} → ${groupDigits(f.to)}, игрой не объясняется +${groupDigits(f.extra)}.`) +
  '\n\nИгрок скрыт из рейтинга. Разобраться: казино → Профиль → Меню модератора → Подозрительные.';

/** Список отмеченных для меню модератора. */
export async function indexFlag(key, name, f) {
  await mutateJSON(meta(), 'flags', (cur) => {
    const list = ((cur && cur.list) || []).filter((x) => x.key !== key);
    return { list: [{ key, name, at: f.at, why: f.why, from: f.from, to: f.to, extra: f.extra }, ...list].slice(0, 100) };
  }, { create: true });
}
export async function unindexFlag(key) {
  await mutateJSON(meta(), 'flags', (cur) => {
    const list = (cur && cur.list) || [];
    return list.some((x) => x.key === key) ? { list: list.filter((x) => x.key !== key) } : undefined;
  }, { create: true });
}
export async function loadFlags() {
  const d = await meta().get('flags', { type: 'json' });
  return (d && d.list) || [];
}
