/* Мини-игры (2048, Блоки): монеты за очки. Сколько стоит очко, зависит от дохода в час в тапалке, чтобы награда
   оставалась заметной на любом этапе, но не обгоняла остальное: пока играешь, это примерно вдвое быстрее пассивного
   дохода (как тапалка). Плюс дневной потолок на обе игры: 3 часа дохода в час, но не меньше 200 000.
   Счётчик дня — S.mini = { day, got }, по местной дате. */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  if (!S.mini || typeof S.mini !== 'object') S.mini = { day: '', got: 0 };
  // очков на «час дохода»: подобрано по темпу игры (2048 — ~1000 очков в минуту, Блоки — ~600)
  const PER_HOUR = { g2048: 30000, blocks: 18000 };
  const MIN_PER_POINT = { g2048: 1, blocks: 2 };
  const CAP_HOURS = 3, CAP_MIN = 200000;

  const rate = () => (N.tapper ? N.tapper.baseRate() : 0);
  const perPoint = (game) => Math.max(MIN_PER_POINT[game] || 1, rate() / (PER_HOUR[game] || 20000));
  const cap = () => Math.max(CAP_MIN, Math.round(rate() * CAP_HOURS));
  function day() {
    const d = new Date().toDateString();
    if (S.mini.day !== d) { S.mini.day = d; S.mini.got = 0; S.mini.frac = 0; }
    return S.mini;
  }
  /** Начислить монеты за очки; возвращает, сколько монет дали (0 — если дневной потолок выбран). */
  function award(game, points) {
    if (!(points > 0)) return 0;
    if (N.bp) N.bp.track('mini', points);          // задание батлпасса «набери очки в мини-играх»
    const m = day();
    const room = Math.max(0, cap() - m.got);
    const raw = points * perPoint(game) + (m.frac || 0);
    let coins = Math.floor(raw);
    m.frac = raw - coins;
    coins = Math.min(room, coins);
    if (coins > 0) {
      m.got += coins;
      S.balance += coins;
      N.emitBalance({ instant: true, quiet: true });
    }
    N.save();
    return coins;
  }
  const info = (game) => { const m = day(); return { perPoint: perPoint(game), cap: cap(), got: m.got, left: Math.max(0, cap() - m.got) }; };
  /** Строка для подсказки под полем. */
  function hint(game) {
    const i = info(game);
    const v = i.perPoint >= 10 ? Math.round(i.perPoint) : Math.round(i.perPoint * 10) / 10;
    const pp = v >= 10 ? N.short(v) : String(v).replace('.', ',');
    const word = !Number.isInteger(v) ? 'монеты' : v % 10 === 1 && v % 100 !== 11 ? 'монета' : [2, 3, 4].includes(v % 10) && ![12, 13, 14].includes(v % 100) ? 'монеты' : 'монет';
    return i.left > 0 ? `Очко — ${pp} ${word} · сегодня из мини-игр ${N.short(i.got)} из ${N.short(i.cap)}`
      : `Потолок на сегодня (${N.short(i.cap)}) выбран — играть можно на рекорд, монеты будут завтра`;
  }
  N.mini = { award, info, hint };
})();
