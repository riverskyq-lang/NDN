/*
 * Каталог вещей Хинаты, кейсов и НДН коинов — единственное место, где всё это описано.
 * Сервер берёт отсюда шансы и цены, сайт получает тот же каталог через GET /api/inv/catalog.
 *
 * Как добавить вещь: картинку — через dev/kotek_art.py, а сюда одну строку в ITEMS
 * (id совпадает с id картинки). В обычные кейсы вещь попадёт сама: pool по умолчанию — ['basic'].
 * Как добавить кейс: одна запись в CASES (свой pool — и в нужных вещах pool: ['basic', 'новый']).
 * Как поменять баланс: числа в QUALITIES, WEAR, STATS, EARN. Статы вещей у игроков пересчитаются
 * сами: у вещи хранятся только качество, состояние, уровень и подстаты, а основной стат считается отсюда.
 * Меняешь что-то — подними VERSION, чтобы сайт перекачал каталог.
 */
export const VERSION = 7;

/** Качества: шанс в обычном кейсе, предел прокачки, сколько подстатов сразу, осколки за разбор. */
export const QUALITIES = [
  { id: 'common', name: 'Обычный', color: '#9aa4b2', maxLvl: 4, subs: 0, shards: 2 },
  { id: 'uncommon', name: 'Необычный', color: '#4cc38a', maxLvl: 8, subs: 1, shards: 5 },
  { id: 'rare', name: 'Редкий', color: '#4d8dff', maxLvl: 12, subs: 1, shards: 12 },
  { id: 'epic', name: 'Эпический', color: '#a66bff', maxLvl: 16, subs: 2, shards: 30 },
  { id: 'legendary', name: 'Легендарный', color: '#ffc23a', maxLvl: 20, subs: 3, shards: 80 },
];
export const Q = Object.fromEntries(QUALITIES.map((q, i) => [q.id, i]));

/** Состояние вещи: шанс и прибавка к основному стату. У вещи хранится номер, поэтому названия можно менять. */
export const WEAR = [
  { id: 'show', name: 'Только с выставки', chance: 0.10, k: 0.10 },
  { id: 'brushed', name: 'Вычесанное', chance: 0.20, k: 0.05 },
  { id: 'home', name: 'Домашнее', chance: 0.40, k: 0 },
  { id: 'sleepy', name: 'Помятое после сна', chance: 0.20, k: -0.05 },
  { id: 'fight', name: 'После драки во дворе', chance: 0.10, k: -0.10 },
];

/** Статы. sub — разброс одного подстата в процентах; cap — общий потолок. */
export const STATS = {
  inc: { name: 'Доход в час', short: 'к доходу', sub: [2, 5], cap: 150 },
  tap: { name: 'Мультитап', short: 'к мультитапу', sub: [3, 6], cap: 150 },
  luck: { name: 'Удача', short: 'удачи', sub: [1, 3], cap: 80 },
  sat: { name: 'Сытость дольше', short: 'к сытости', sub: [4, 8], cap: 50 },
  food: { name: 'Скидка на корм', short: 'скидка на корм', sub: [3, 6], cap: 50 },
  dbl: { name: 'Шанс двойного тапа', short: 'шанс двойного тапа', sub: [1, 2], cap: 25 },
};

/** Слоты: основной стат и его значение на +0 по качествам (в процентах). */
export const SLOTS = {
  skin: { name: 'Окрас', main: 'inc', base: [4, 6, 9, 13, 20] },
  body: { name: 'Одежда', main: 'luck', base: [3, 4, 6, 9, 13] },
};
/** Основной стат растёт на 10% от значения на +0 за каждый уровень прокачки. */
export const MAIN_GROWTH = 0.10;
export const MAX_SUBS = 4;

/*
 * Прокачка (как артефакты в Геншине). Уровень L → L+1 стоит осколков base × growth^L и монет казино coins × (L+1).
 * Каждые subEvery уровней — новый подстат (пока их меньше MAX_SUBS) или усиление случайного.
 * Осколки дают за разбор вещей: shards у качества плюс refund от вложенных. Перековка — новое значение одного подстата.
 */
export const UPGRADE = { base: 2, growth: 1.18, coins: 500000, subEvery: 4, refund: 0.8, reroll: 20 };
export const upCost = (lvl) => ({ shards: Math.round(UPGRADE.base * UPGRADE.growth ** lvl), coins: UPGRADE.coins * (lvl + 1) });

/*
 * Вещи. pool — в каких кейсах выпадает (по умолчанию ['basic']), pool: [] — только особым путём.
 * star — эксклюзив за звёзды Telegram (выдаётся Легендарным, лучшего состояния), stars — его цена в звёздах; ach — награда за достижение
 * (выдаётся Эпическим). bound — не продаётся на рынке. legacy — из старого магазина за монеты:
 * у кого вещь была куплена, тот получит её Эпической.
 */
export const ITEMS = [
  { id: 'ginger', slot: 'skin', name: 'Рыжая', legacy: true },
  { id: 'tabby', slot: 'skin', name: 'Серая', legacy: true },
  { id: 'panther', slot: 'skin', name: 'Чёрная пантера', legacy: true },
  { id: 'siam', slot: 'skin', name: 'Сиамская', legacy: true },
  { id: 'calico', slot: 'skin', name: 'Трёхцветная', legacy: true },
  { id: 'sphynx', slot: 'skin', name: 'Белый сфинкс', legacy: true },
  { id: 'glam', slot: 'skin', name: 'Гламурная', legacy: true },
  { id: 'gold', slot: 'skin', name: 'Золотая', legacy: true },
  { id: 'cosmo', slot: 'skin', name: 'Космическая', legacy: true },
  { id: 'scarf', slot: 'body', name: 'Оранжевый шарф', legacy: true },
  { id: 'hoodie', slot: 'body', name: 'Thrasher', legacy: true },
  { id: 'stripes', slot: 'body', name: 'Кофта в полоску', legacy: true },
  { id: 'denim', slot: 'body', name: 'Вязанная кофта', legacy: true },
  { id: 'dealer', slot: 'body', name: 'Костюм крупье', legacy: true },
  { id: 'leather', slot: 'body', name: 'Гламурная шуба', legacy: true },
  { id: 'redmerch', slot: 'body', name: 'Красный мерч', legacy: true },
  { id: 'tux', slot: 'body', name: 'Смокинг', legacy: true },
  { id: 'lava', slot: 'skin', name: 'Лавовая' },
  { id: 'kakmerch', slot: 'body', name: 'Мерч x КАКАЯ РАЗНИЦА' },
  { id: 'fold', slot: 'skin', name: 'Вислоухая' },
  { id: 'offwhite', slot: 'body', name: 'Футболка Off-White' },
  { id: 'stussy', slot: 'body', name: 'Худи Stussy' },
  { id: 'joker', slot: 'body', name: 'Джокер' },
  { id: 'killa', slot: 'body', name: 'KILLA' },
  { id: 'pivo', slot: 'body', name: 'Худи Пивозавр' },
  // награды за достижения
  { id: 'parchment', slot: 'skin', name: 'Пергаментная', pool: [], ach: 'lore_books', bound: true },
  { id: 'oldmerch', slot: 'body', name: 'Старый мерч', pool: [], ach: 'lore_people', bound: true },
  // эксклюзивы за звёзды Telegram: stars — цена (tg.mjs берёт её отсюда); модераторы могут купить за НДН коины ×MOD_STAR_RATE
  { id: 'stargaze', slot: 'skin', name: 'Звёздная', pool: [], star: true, stars: 200, bound: true },
  { id: 'neon', slot: 'skin', name: 'Неоновая', pool: [], star: true, stars: 120, bound: true },
  { id: 'nenew', slot: 'body', name: 'Худи НДН', pool: [], star: true, stars: 100, bound: true },
  { id: 'zhmerch', slot: 'body', name: 'Мерч Жанульки', pool: [], star: true, stars: 150, bound: true },
];
export const ITEM = Object.fromEntries(ITEMS.map((x) => [x.id, x]));
/** Модераторы покупают эксклюзивы за НДН коины: цена в звёздах × столько. */
export const MOD_STAR_RATE = 2;
export const poolOf = (x) => x.pool || ['basic'];

/*
 * Кейсы. odds — шансы качеств по порядку QUALITIES. pity — гарант: { индекс качества: через сколько кейсов }
 * (считается «это качество или лучше»). limit — сколько раз можно открыть за всё время. free — сколько
 * выдаётся бесплатно на старте. guarantee — «хотя бы одно такое качество за limit открытий».
 * pass — не продаётся, открывается только бесплатно (из батлпасса). pick — перед открытием игрок выбирает слот
 * (окрас или одежда). Кейсы с ценой можно открывать и по 10 штук сразу.
 */
export const CASES = {
  starter: {
    name: 'Стартовый кейс', desc: 'Для новичков: шансы выше, Редкая вещь или лучше гарантирована', price: 5, pool: 'basic',
    odds: [0.45, 0.30, 0.17, 0.06, 0.02], limit: 10, free: 3, guarantee: { q: 2, within: 10 },
    look: { c1: '#3fd6c5', c2: '#1f6fe0', accent: '#e9fffb' },   // цвета коробки на сайте
  },
  basic: {
    name: 'Кейс Хинаты', desc: 'Любой окрас или одежда', price: 15, pool: 'basic',
    odds: [0.60, 0.25, 0.10, 0.04, 0.01], pity: { 3: 30, 4: 80 },
    look: { c1: '#b07bff', c2: '#4a22c9', accent: '#ffd27a' },
  },
  plus: {
    name: 'Кейс Хината+', desc: 'Из батлпасса: шансы выше, а окрас или одежду выбираешь сам перед открытием', price: 0, pool: 'basic',
    odds: [0, 0.45, 0.30, 0.18, 0.07], pass: true, pick: true,
    look: { c1: '#ffd27a', c2: '#d0541a', accent: '#fff4cf' },
  },
};
export const OPEN_MANY = 10;                     // «открыть 10 сразу»

/** Заработок НДН коинов. День считается по Киеву. */
export const EARN = {
  start: 50,                                    // новому инвентарю на старт
  login: { base: 5, step: 2, max: 15 },         // 5 + 2 за каждый день серии, не больше 15
  feed: { each: 3, perDay: 3 },                 // за покупку корма
  toy: { each: 3, perDay: 1 },                  // за покупку игрушки
  tap: { per: 500, perDay: 6 },                 // 1 НДН коин за 500 тапов
  exchange: { each: 2, perDay: 5, base: 500000, mult: 2 },   // обмен монет казино, цена растёт вдвое
  lvl: 5,                                       // за каждый уровень котэка
  ach: 10,                                      // за каждое достижение
};
export const INV_MAX = 300;                     // вещей в инвентаре
export const DAY_TZ = 'Europe/Kyiv';

/* Рынок: игроки продают вещи друг другу за НДН коины (market.mjs). Цены свободные, видна средняя цена последних продаж. */
export const MARKET = {
  fee: 0.1,                 // комиссия с продажи — сгорает, чтобы НДН коины не копились бесконечно
  maxMine: 10,              // лотов у одного игрока
  maxTotal: 600,            // лотов на всём рынке
  days: 7,                  // срок лота, потом вещь возвращается владельцу
  buysPerDay: 10,           // покупок в день — против перекупщиков
  minLvl: 10,               // котэк от 10-го уровня…
  minAgeDays: 7,            // …и аккаунт старше недели — против твинков
  maxPrice: 1000000,        // защита от лишних нулей
  hist: 300,                // сколько последних продаж помнить для средней цены
};
/* Курс обмена ×2 за звёзды: каждый обмен монет казино даёт вдвое больше НДН коинов, лимит обменов тот же. */
export const EXRATE = {
  mult: 2,
  offers: [{ id: 'ex2_7', days: 7, stars: 50 }, { id: 'ex2_30', days: 30, stars: 150 }],
};

/*
 * Батлпасс (bp.mjs): сезон BP.days дней, BP.levels уровней по BP.xp опыта. Сезоны идут подряд с BP.start (день по Киеву).
 * Бесплатная линия — у всех, платная — за звёзды или НДН коины (вдвое дороже) и включает задания «для платного».
 * Награда — [вид, значение, качество?]:
 *   ndn — НДН коины, shards — осколки, case — бесплатное открытие кейса, item — вещь (качество третьим числом; такую можно продать) —
 *   это выдаёт сервер; hours — монеты казино за N часов дохода, feed — N мисок корма (+24 ч сытости), boost — мультитап [×, минут],
 *   kotek — уровни котэка — это зачисляет сайт (оно хранится в его сохранении).
 */
export const BP = {
  start: '2026-12-06',          // первый день первого сезона
  days: 10, levels: 50, xp: 100,
  stars: 100, ndn: 200,         // цена платной линии: звёзды или НДН коины
  refund: 16,                   // платная линия: каждые 5 уровней — 16 НДН коинов, к 50-му возвращается 80% цены (160)
  login: 50,                    // опыт за первый заход в день
  daily: 3, elite: 2,           // заданий на день: всем и ещё для платной линии
  taskXp: 100, seasonXp: 200,   // опыт за дневное и сезонное задание
  buyLevel: { ndn: 15, max: 10 },
  after: { xp: 500, ndn: 10 },  // после последнего уровня: каждые 500 опыта — 10 НДН коинов
};
const BP_SMALL = {
  f: [['ndn', 3], ['shards', 5], ['hours', 1], ['feed', 1]],
  p: [['ndn', 6], ['shards', 10], ['hours', 2], ['boost', [5, 10]]],
};
/** Награды линии по уровням: [0] пустой, [1…50] — списки наград. */
function bpLine(paid) {
  const line = [[]];
  for (let l = 1; l <= BP.levels; l++) {
    const r = [];
    if (!paid) {
      if (l === BP.levels) r.push(['case', 'plus']);
      else if (l % 10 === 0) r.push(['case', 'basic']);
      else r.push(BP_SMALL.f[(l - 1) % 4]);
    } else {
      if ([10, 35, 45, 50].includes(l)) r.push(['case', 'plus']);
      else if (l % 5 === 0) r.push(['case', 'basic']);
      else r.push(BP_SMALL.p[(l - 1) % 4]);
      if (l % 5 === 0) r.push(['ndn', BP.refund]);
      if (l === 25) r.push(['kotek', 1]);
      if (l === BP.levels) r.push(['item', 'zhmerch', 3]);
    }
    line.push(r);
  }
  return line;
}
export const BP_LINES = { f: bpLine(false), p: bpLine(true) };
/* Задания. c — счётчик: cases, ex, market, up, days считает сервер; остальные присылает сайт (tile и blk — рекорды). */
export const BP_TASKS = [
  { id: 'bets', t: 'Сделай 30 ставок в играх казино', c: 'bets', n: 30 },
  { id: 'wins', t: 'Выиграй 10 раз', c: 'wins', n: 10 },
  { id: 'x10', t: 'Поймай выигрыш ×10 или больше', c: 'x10', n: 1 },
  { id: 'taps', t: 'Натапай 1 000 раз', c: 'taps', n: 1000 },
  { id: 'feed', t: 'Покорми котэка', c: 'feed', n: 1 },
  { id: 'case', t: 'Открой кейс', c: 'cases', n: 1 },
  { id: 'mini', t: 'Набери 2 000 очков в 2048 или «Блоках»', c: 'mini', n: 2000 },
  { id: 'roul', t: 'Сыграй 5 раз в рулетку', c: 'roul', n: 5 },
  { id: 'wheel', t: 'Покрути колесо', c: 'wheel', n: 1 },
  { id: 'bets100', t: 'Сделай 100 ставок', c: 'bets', n: 100 },
  { id: 'taps3k', t: 'Натапай 3 000 раз', c: 'taps', n: 3000 },
  { id: 'wins25', t: 'Выиграй 25 раз', c: 'wins', n: 25 },
];
export const BP_SEASON = [
  { id: 's_cases', t: 'Открой 10 кейсов', c: 'cases', n: 10 },
  { id: 's_market', t: 'Купи или продай вещь на рынке', c: 'market', n: 1 },
  { id: 's_up', t: 'Прокачай вещь', c: 'up', n: 1 },
  { id: 's_1024', t: 'Собери плитку 1024 в 2048', c: 'tile', n: 1024 },
  { id: 's_blk', t: 'Набери 3 000 очков в «Блоках» за одну игру', c: 'blk', n: 3000 },
  { id: 's_bets', t: 'Сделай 500 ставок', c: 'bets', n: 500 },
  { id: 's_x50', t: 'Поймай выигрыш ×50 или больше', c: 'x50', n: 1 },
  { id: 's_taps', t: 'Натапай 20 000 раз', c: 'taps', n: 20000 },
  { id: 's_days', t: 'Заходи 7 разных дней', c: 'days', n: 7 },
  { id: 's_rr3', t: 'Переживи 3 щелчка подряд в русской рулетке', c: 'rr3', n: 1 },
];

/** Каталог для сайта: то же самое одним объектом. */
export const CATALOG = {
  v: VERSION, qualities: QUALITIES, wear: WEAR, stats: STATS, slots: SLOTS, mainGrowth: MAIN_GROWTH, maxSubs: MAX_SUBS, upgrade: UPGRADE,
  items: ITEMS.map((x) => ({ ...x, pool: poolOf(x) })), cases: CASES, earn: EARN, invMax: INV_MAX, modStarRate: MOD_STAR_RATE,
  market: MARKET, exrate: EXRATE, openMany: OPEN_MANY,
  bp: { ...BP, lines: BP_LINES, tasks: BP_TASKS, season: BP_SEASON },
};

/** Основной стат вещи с учётом качества, состояния и уровня (в процентах, до десятых). */
export function mainValue(inst) {
  const it = ITEM[inst.it];
  if (!it) return 0;
  const s = SLOTS[it.slot];
  const w = WEAR[inst.w] || WEAR[2];
  return Math.round(s.base[inst.q] * (1 + MAIN_GROWTH * (inst.lvl || 0)) * (1 + w.k) * 10) / 10;
}
