/* Котэк «Хината» — тамагочи казино.
   Уровень 1–100 качается за монеты. Уровни открывают вещи (окрас, голова, одежда, аксессуар), вещи покупаются
   и надеваются — по одной в слот — и дают бонусы: доход в час в тапалке, мультитап и удачу в играх.
   Бонусы работают, только пока котэк сыт: корм добавляет сытость, игрушки вдвое замедляют голод. */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  const { $, $$, fmt, short, coin, ic, esc } = N;

  const MAX_LVL = 100;
  const SAT_MAX = 72;               // часов сытости в запасе, не больше
  const TOY_MAX = 72;               // часов игры в запасе, не больше
  const HOUR = 36e5;
  const CAP = { inc: 150, tap: 150, luck: 80 };   // потолки бонусов, %
  const LVL_INC = 0.5;              // каждый уровень котэка: +0,5% к доходу в час

  /* ---------- сохранение ---------- */
  const K = S.kotek;
  K.lvl = Math.max(1, Math.min(MAX_LVL, Math.floor(+K.lvl) || 1));
  if (!K.own || typeof K.own !== 'object') K.own = {};
  if (!K.eq || typeof K.eq !== 'object') K.eq = {};
  ['skin', 'head', 'body', 'acc'].forEach((s) => { if (typeof K.eq[s] !== 'string') K.eq[s] = ''; });
  if (!Number.isFinite(+K.sat)) K.sat = 0;
  if (!Number.isFinite(+K.satAt)) K.satAt = Date.now();
  if (!Number.isFinite(+K.toyUntil)) K.toyUntil = 0;

  function nice(n) {
    if (n < 100) return Math.round(n);
    const m = Math.pow(10, Math.floor(Math.log10(n)) - 1);
    return Math.round(n / m) * m;
  }
  /** Цена перехода с уровня L на L+1: от 400 000, каждый следующий на 12% дороже. */
  const lvlCost = (L) => nice(400000 * Math.pow(1.12, L - 1));

  /* ---------- вещи ----------
     b: бонусы в процентах — inc (доход в час), tap (мультитап), luck (удача).
     lvl — с какого уровня котэка вещь можно купить; ach — вещь выдаётся за достижение и не продаётся.
     Картинок пока нет: вещи показываются карточками, картинки добавим потом. */
  // головные уборы и аксессуары пока убраны: их нет в гардеробе, они не дают бонусов и не продаются.
  // Купленное у игроков сохраняется в S.kotek.own — вернём слоты, вернутся и вещи.
  const ALL_SLOTS = [['skin', 'Окрас', 'Доход в час и мультитап'], ['head', 'Голова', 'Мультитап'], ['body', 'Одежда', 'Удача и мультитап'], ['acc', 'Аксессуар', 'Всё понемногу']];
  const SLOTS_OFF = new Set(['head', 'acc']);
  const SLOTS = ALL_SLOTS.filter(([s]) => !SLOTS_OFF.has(s));
  const ALL_ITEMS = [
    // окрас — доход в час
    { id: 'ginger', slot: 'skin', name: 'Рыжая', lvl: 3, b: { inc: 8, tap: 5 } },
    { id: 'tabby', slot: 'skin', name: 'Серая', lvl: 10, b: { inc: 14, tap: 9 } },
    { id: 'panther', slot: 'skin', name: 'Чёрная пантера', lvl: 20, b: { inc: 20, tap: 14 } },
    { id: 'siam', slot: 'skin', name: 'Сиамская', lvl: 32, b: { inc: 28, tap: 19 } },
    { id: 'calico', slot: 'skin', name: 'Трёхцветная', lvl: 45, b: { inc: 36, tap: 24 } },
    { id: 'sphynx', slot: 'skin', name: 'Белый сфинкс', lvl: 58, b: { inc: 44, tap: 29 } },
    { id: 'glam', slot: 'skin', name: 'Гламурная', lvl: 65, b: { inc: 48, tap: 32 } },
    { id: 'gold', slot: 'skin', name: 'Золотая', lvl: 72, b: { inc: 52, tap: 35 } },
    { id: 'cosmo', slot: 'skin', name: 'Космическая', lvl: 90, b: { inc: 60, tap: 40 } },
    // голова — мультитап
    { id: 'bow', slot: 'head', name: 'Шапка с ушами', lvl: 2, b: { tap: 10 } },
    { id: 'cap', slot: 'head', name: 'Шапка НДН', lvl: 8, b: { tap: 20 } },
    { id: 'panama', slot: 'head', name: 'Панамка', lvl: 16, b: { tap: 32 } },
    { id: 'phones', slot: 'head', name: 'Наушники', lvl: 26, b: { tap: 45 } },
    { id: 'beret', slot: 'head', name: 'Беретик', lvl: 38, b: { tap: 58 } },
    { id: 'cowboy', slot: 'head', name: 'Ковбойская шляпа', lvl: 52, b: { tap: 72 } },
    { id: 'crown', slot: 'head', name: 'Корона Жанны', lvl: 70, b: { tap: 86 } },
    { id: 'halo', slot: 'head', name: 'Нимб олда', lvl: 88, b: { tap: 100 } },
    // одежда — удача
    { id: 'scarf', slot: 'body', name: 'Оранжевый шарф', lvl: 5, b: { luck: 8, tap: 6 } },
    { id: 'hoodie', slot: 'body', name: 'Thrasher', lvl: 13, b: { luck: 14, tap: 10 } },
    { id: 'stripes', slot: 'body', name: 'Кофта в полоску', lvl: 23, b: { luck: 21, tap: 15 } },
    { id: 'denim', slot: 'body', name: 'Вязанная кофта', lvl: 35, b: { luck: 28, tap: 20 } },
    { id: 'dealer', slot: 'body', name: 'Костюм крупье', lvl: 48, b: { luck: 35, tap: 25 } },
    { id: 'leather', slot: 'body', name: 'Гламурная шуба', lvl: 62, b: { luck: 41, tap: 30 } },
    { id: 'redmerch', slot: 'body', name: 'Красный мерч', lvl: 70, b: { luck: 44, tap: 33 } },
    { id: 'tux', slot: 'body', name: 'Смокинг', lvl: 78, b: { luck: 46, tap: 35 } },
    // аксессуары — всё понемногу
    { id: 'bell', slot: 'acc', name: 'Колокольчик', lvl: 4, b: { inc: 4, tap: 4 } },
    { id: 'vans', slot: 'acc', name: 'Серые вансы', lvl: 12, b: { tap: 10, luck: 6 } },
    { id: 'guitar', slot: 'acc', name: 'Синяя гитара', lvl: 22, b: { inc: 12, tap: 12 } },
    { id: 'notes', slot: 'acc', name: 'Зелёные записки', lvl: 33, b: { inc: 10, luck: 10 } },
    { id: 'pick', slot: 'acc', name: 'Медиатор', lvl: 44, b: { tap: 50 } },
    { id: 'hearts', slot: 'acc', name: 'Очки-сердечки', lvl: 56, b: { inc: 12, luck: 16 } },
    { id: 'mic', slot: 'acc', name: 'Петличка', lvl: 68, b: { inc: 24, tap: 24 } },
    { id: 'coin', slot: 'acc', name: 'Счастливая монетка', lvl: 84, b: { luck: 30 } },
    { id: 'collar', slot: 'acc', name: 'Алмазный ошейник', lvl: 99, b: { inc: 40, luck: 20 } },
    // за достижения (не продаются)
    { id: 'parchment', slot: 'skin', name: 'Пергаментная', ach: 'lore_books', b: { inc: 18, tap: 12, luck: 4 } },
    { id: 'strykhat', slot: 'head', name: 'Шапка Стрыкало', ach: 'stryk', secret: true, b: { tap: 35, luck: 5 } }, // не видна, пока нет достижения
    { id: 'oldmerch', slot: 'body', name: 'Старый мерч', ach: 'lore_people', b: { luck: 18, inc: 6, tap: 10 } },
    { id: 'badge', slot: 'acc', name: 'Значок тру фана', ach: 'ach_25', b: { inc: 15, tap: 15, luck: 10 } },
    // эксклюзивы за звёзды Telegram (цены — в netlify/functions/api/tg.mjs, STAR_ITEMS)
    { id: 'stargaze', slot: 'skin', name: 'Звёздная', star: true, b: { inc: 50, tap: 38, luck: 5 } },
    { id: 'neon', slot: 'skin', name: 'Неоновая', star: true, b: { inc: 35, tap: 30 } },
    { id: 'starcrown', slot: 'head', name: 'Корона из звёзд', star: true, b: { tap: 80, luck: 5 } },
    { id: 'nenew', slot: 'body', name: 'Худи НДН', star: true, b: { luck: 40, inc: 5, tap: 30 } },
    { id: 'zhmerch', slot: 'body', name: 'Мерч Жанульки', star: true, b: { luck: 38, inc: 8, tap: 32 } },
    { id: 'zhguitar', slot: 'acc', name: 'Гитара Жанны', star: true, b: { inc: 25, tap: 25, luck: 10 } },
    { id: 'starcollar', slot: 'acc', name: 'Звёздный ошейник', star: true, b: { luck: 15, inc: 8 } },
  ];
  const ITEMS = ALL_ITEMS.filter((x) => !SLOTS_OFF.has(x.slot));
  const ITEM = Object.fromEntries(ITEMS.map((x) => [x.id, x]));

  /* ---------- картинки: слои 640×640 на одном холсте, просто накладываются (kotek-art.js делает dev/kotek_art.py) ---------- */
  const ART = self.NDN_KOTEK_ART || {};
  const artUrl = (id, small) => (ART[id] ? '/casino/assets/img/kotek/' + ART[id][small ? 1 : 0] : '');
  /** Кошка в наряде: eq — { skin, head, body, acc } (id вещей). Без окраса — белая графика как на кнопках. */
  function catHtml(eq) {
    const skin = artUrl(eq.skin);
    const base = artUrl('_base');
    const layer = (u) => (u ? `<img class="kt-layer" src="${u}" alt="" draggable="false" decoding="async">` : '');
    return `<span class="kt-cat${skin ? ' has-skin' : ''}">${skin ? layer(skin)
      : `<span class="kt-art__fill"${base ? ` style="--base:url(${base})"` : ''}></span><span class="kt-art__sheen"${base ? ` style="--base:url(${base})"` : ''}></span>`}${
      ['body', 'acc', 'head'].filter((s) => !SLOTS_OFF.has(s)).map((s) => layer(artUrl(eq[s]))).join('')}</span>`;
  }
  /** Что сейчас надето (только купленное). */
  const wornNow = () => Object.fromEntries(Object.entries(K.eq).map(([s, id]) => [s, id && K.own[id] && ITEM[id] ? id : '']));
  const price = (it) => (it.ach || it.star ? 0 : nice(2.5 * lvlCost(it.lvl)));
  /** Цена следующего уровня котэка в звёздах (сервер считает так же): до 30-го — 10, до 70-го — 20, до 100-го — 35. */
  const starLvlPrice = () => (K.lvl >= MAX_LVL ? 0 : K.lvl + 1 <= 30 ? 10 : K.lvl + 1 <= 70 ? 20 : 35);

  /* ---------- еда и игрушки: цена растёт вместе с котэком (около 5% от цены следующего уровня) ---------- */
  const foodBase = () => Math.max(20000, nice(0.05 * lvlCost(Math.min(K.lvl, MAX_LVL - 1))));
  const FOODS = [
    { id: 'bowl', kind: 'food', i: 'dish', col: '#ffb340', name: 'Миска корма', d: '+24 ч сытости', h: 24, k: 1 },
    { id: 'bag', kind: 'food', i: 'gift', col: '#ff8a3d', name: 'Мешок корма', d: '+48 ч сытости, чуть выгоднее', h: 48, k: 1.85 },
    { id: 'ball', kind: 'toy', i: 'dice', col: '#7aa2ff', name: 'Мячик', d: '12 ч игры: голод вдвое медленнее', h: 12, k: 0.6 },
    { id: 'teaser', kind: 'toy', i: 'music', col: '#a07bff', name: 'Удочка-дразнилка', d: '24 ч игры: голод вдвое медленнее', h: 24, k: 1 },
    { id: 'post', kind: 'toy', i: 'cat', col: '#4fd1e8', name: 'Когтеточка', d: '48 ч игры: голод вдвое медленнее', h: 48, k: 1.8 },
  ];
  const foodPrice = (f) => nice(foodBase() * f.k);

  /* ---------- сытость ---------- */
  /** Сытость в часах на момент t: голод — 1 ч за час, во время игры с игрушкой — 0,5 ч за час. */
  function satAt(t = Date.now()) {
    const from = K.satAt;
    if (t <= from) return Math.max(0, K.sat);
    const toyEnd = Math.min(t, Math.max(from, K.toyUntil));
    const drain = (toyEnd - from) / HOUR * 0.5 + (t - toyEnd) / HOUR;
    return Math.max(0, K.sat - drain);
  }
  /** Когда сытость кончится. */
  function zeroAt() {
    const from = K.satAt, sat = Math.max(0, K.sat);
    const toyH = Math.max(0, (K.toyUntil - from) / HOUR);
    if (sat <= toyH * 0.5) return from + sat * 2 * HOUR;
    return from + (toyH + (sat - toyH * 0.5)) * HOUR;
  }
  const fed = (t = Date.now()) => satAt(t) > 0;
  const toyLeft = () => Math.max(0, K.toyUntil - Date.now());
  function settleSat() { K.sat = satAt(); K.satAt = Date.now(); }

  /* ---------- бонусы ---------- */
  function totals() {
    const r = { inc: LVL_INC * K.lvl, tap: LVL_INC * K.lvl, luck: 0 };   // уровень котэка: +0,5% к доходу и к мультитапу
    Object.values(K.eq).forEach((id) => {
      const it = ITEM[id];
      if (!it || !K.own[id]) return;
      for (const [k, v] of Object.entries(it.b)) r[k] += v;
    });
    r.inc = Math.min(CAP.inc, r.inc); r.tap = Math.min(CAP.tap, r.tap); r.luck = Math.min(CAP.luck, r.luck);
    return r;
  }
  const incomeMult = () => (fed() ? 1 + totals().inc / 100 : 1);
  const tapMult = () => (fed() ? 1 + totals().tap / 100 : 1);
  const luck = () => (fed() ? totals().luck / 100 : 0);
  /** Средний множитель дохода за отрезок времени (часть отрезка котэк мог быть голодным). */
  function incomeMultOver(t0, t1) {
    if (!(t1 > t0)) return incomeMult();
    const f = Math.max(0, Math.min(1, (zeroAt() - t0) / (t1 - t0)));
    return 1 + f * totals().inc / 100;
  }

  /* ---------- серия «ни дня без корма» (для достижения) ---------- */
  const dayKey = (t) => { const d = new Date(t); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); };
  function trackDay() {
    if (!fed()) return;
    const tr = S.track, today = dayKey(Date.now());
    if (tr.fedDay === today) return;
    tr.fedStreak = tr.fedDay === dayKey(Date.now() - 864e5) ? (tr.fedStreak || 0) + 1 : 1;
    tr.fedDay = today;
    N.save();
  }

  /* ---------- действия ---------- */
  function spend(cost) {
    if (S.balance < cost) {
      N.haptic('error');
      N.toast(`Не хватает ${short(cost - S.balance)}`, 'lose');
      return false;
    }
    S.balance -= cost;
    N.emitBalance();
    return true;
  }
  function levelUp() {
    if (K.lvl >= MAX_LVL) return;
    const cost = lvlCost(K.lvl);
    if (!spend(cost)) return;
    K.lvl++;
    N.save();
    const opened = ITEMS.filter((x) => x.lvl === K.lvl);
    N.toast(`Хината — ур. ${K.lvl}${opened.length ? ` · открыто: <b>${opened.map((x) => esc(x.name)).join(', ')}</b>` : ''}`, 'win long');
    N.haptic('success'); N.audio.win();
    burstCat(60);
    render();
  }
  function buyFood(id) {
    const f = FOODS.find((x) => x.id === id);
    if (!f) return;
    settleSat();
    if (f.kind === 'food' && K.sat + f.h > SAT_MAX + 0.5) { N.toast(`Хината наелась: запас сытости — не больше ${SAT_MAX} ч`); return; }
    if (f.kind === 'toy' && toyLeft() / HOUR + f.h > TOY_MAX + 0.5) { N.toast(`Игрушек хватает: запас игры — не больше ${TOY_MAX} ч`); return; }
    if (!spend(foodPrice(f))) return;
    if (f.kind === 'food') { K.sat += f.h; K.feeds = (K.feeds || 0) + 1; }
    else K.toyUntil = Math.max(Date.now(), K.toyUntil) + f.h * HOUR;
    N.save();
    trackDay();
    N.toast(f.kind === 'food' ? `Хината поела: <b>+${f.h} ч</b> сытости` : `Хината играет: <b>${f.name}</b>`, 'win');
    N.haptic('success'); N.audio.coin();
    purr();
    render();
  }
  function buyItem(id) {
    const it = ITEM[id];
    if (!it || K.own[id] || it.ach || it.star) return;
    if (K.lvl < it.lvl) { N.toast(`Откроется на ${it.lvl} уровне котэка`); return; }
    if (!spend(price(it))) return;
    K.own[id] = Date.now();
    K.eq[it.slot] = id;
    N.save();
    N.toast(`Куплено и надето: <b>${esc(it.name)}</b>`, 'win');
    N.haptic('success'); N.audio.win();
    burstCat(40);
    render();
  }
  function wear(id) {
    const it = ITEM[id];
    if (!it || !K.own[id]) return;
    K.eq[it.slot] = K.eq[it.slot] === id ? '' : id;
    N.save();
    N.haptic('light'); N.audio.click();
    render();
  }
  /** Уровень за звёзды (покупка пришла с сервера, вызывает stars.js). */
  function starLevel() {
    if (K.lvl >= MAX_LVL) return false;
    K.lvl++;
    N.save();
    if (root) { burstCat(60); render(); }
    return true;
  }
  /** Выдать вещь за достижение или за звёзды (вызывают ach.js и stars.js). */
  function grant(id) {
    const it = ITEM[id];
    if (!it || K.own[id]) return false;
    K.own[id] = Date.now();
    if (!ITEM[K.eq[it.slot]]) K.eq[it.slot] = id;   // слот пуст или там убранная вещь
    N.save();
    return true;
  }

  /* ---------- погладить ---------- */
  let purrT = 0;
  function purr() {
    if (N.audio.purr) N.audio.purr();
    const art = root && $('#ktArt', root);
    if (art) { art.classList.remove('purr'); void art.offsetWidth; art.classList.add('purr'); clearTimeout(purrT); purrT = setTimeout(() => art.classList.remove('purr'), 900); }
  }
  function burstCat(n) {
    const art = root && $('#ktArt', root);
    if (!art) return;
    const r = art.getBoundingClientRect();
    N.fx.burst(r.left + r.width / 2, r.top + r.height * 0.4, n);
  }
  function pet(e) {
    K.pets = (K.pets || 0) + 1;
    N.save();
    N.haptic('light');
    purr();
    const h = document.createElement('div');
    h.className = 'kt-heart';
    h.textContent = '♥';
    h.style.left = e.clientX + 'px';
    h.style.top = e.clientY + 'px';
    document.body.appendChild(h);
    setTimeout(() => h.remove(), 1100);
    if (K.pets % 25 === 0) N.toast(fed() ? 'Мур-мур. Хината довольна' : 'Хината мурчит, но очень хочет есть');
  }

  /* ---------- вид ---------- */
  let root = null, timer = 0, slot = 'skin', offBal = null;
  const pct = (v) => (Math.round(v * 10) / 10).toString().replace('.', ',') + '%';
  function hoursText(h) {
    if (h <= 0) return '0 ч';
    if (h < 1) return Math.max(1, Math.round(h * 60)) + ' мин';
    const hh = Math.floor(h), mm = Math.round((h - hh) * 60);
    return hh + ' ч' + (mm && hh < 10 ? ' ' + mm + ' мин' : '');
  }
  function mood() {
    const s = satAt();
    if (s <= 0) return { t: 'Голодная — бонусы на паузе. Покорми её', c: 'bad' };
    if (s <= 6) return { t: 'Проголодалась. Скоро бонусы встанут на паузу', c: 'warn' };
    if (toyLeft() > 0) return { t: 'Сыта и играет', c: 'ok' };
    return { t: 'Сыта и довольна', c: 'ok' };
  }

  function mount(el) {
    root = el;
    trackDay();
    el.innerHTML = `
      <div class="ghead"><h1>Котэк</h1><button class="icon-btn glass" data-rules aria-label="Как это работает">${ic('info')}</button></div>
      <section class="kt-hero glass">
        <button class="kt-art" id="ktArt" type="button" aria-label="Погладить Хинату"></button>
        <div class="kt-name"><b>Хината</b><span id="ktLvl"></span></div>
        <div class="kt-chips" id="ktChips"></div>
        <div class="kt-mood" id="ktMood"></div>
        <div class="kt-sat">
          <div class="kt-sat__row"><span>Сытость</span><b id="ktSat"></b></div>
          <div class="bar"><i id="ktSatBar"></i></div>
          <p class="kt-toy" id="ktToy"></p>
        </div>
      </section>
      <div class="kt-bonus" id="ktBonus"></div>
      <h2 class="section-title">Прокачка</h2>
      <div id="ktUp"></div>
      <h2 class="section-title">Еда и игрушки</h2>
      <div class="upg-list" id="ktFood"></div>
      <h2 class="section-title">Гардероб</h2>
      <div class="seg kt-seg" id="ktSeg">${SLOTS.map(([id, n]) => `<button data-s="${id}" class="${id === slot ? 'on' : ''}">${n}</button>`).join('')}</div>
      <p class="kt-slot-hint" id="ktSlotHint"></p>
      <div class="upg-list" id="ktItems"></div>
      <p class="footnote">Бонусы котэка работают, только пока Хината сыта. Голод идёт, даже когда сайт закрыт.</p>`;
    $('#ktArt', el).addEventListener('click', pet);
    $('#ktSeg', el).addEventListener('click', (e) => {
      const b = e.target.closest('[data-s]');
      if (!b || b.dataset.s === slot) return;
      slot = b.dataset.s;
      $$('#ktSeg button', el).forEach((x) => x.classList.toggle('on', x === b));
      N.haptic('light');
      renderItems(true);
    });
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-kt]');
      if (!b) {
        const card = e.target.closest('[data-pv-id]');
        if (card) preview(card.dataset.pvId);
        return;
      }
      if (b.disabled) return;
      const [a, id] = b.dataset.kt.split(':');
      if (a === 'up') levelUp();
      else if (a === 'food') buyFood(id);
      else if (a === 'buy') buyItem(id);
      else if (a === 'wear') wear(id);
      else if (a === 'starlvl') N.stars && N.stars.buy('kotek_lvl');
      else if (a === 'star') N.stars && N.stars.buy('item_' + id);
    });
    N.onRules(el, `<h2>Как устроен котэк</h2>
      <p><b>Уровни.</b> Хинату можно прокачать до 100 уровня. Каждый уровень даёт +${String(LVL_INC).replace('.', ',')}% к доходу в час и к мультитапу и открывает новые вещи.</p>
      <p><b>Вещи.</b> Надеть можно один окрас и одну вещь одежды: окрас даёт доход в час и мультитап, одежда — удачу и мультитап. Нажми на вещь в гардеробе, чтобы примерить её до покупки. Некоторые вещи выдаются за достижения.</p>
      <p><b>Удача.</b> Казино забирает меньше: преимущество казино в слотах, краше, минёре, плинко и дайсе уменьшается. Но не ниже 0,5% — в долгую казино всё равно чуть в плюсе. На дурака и блэкджек удача не действует: там игра с людьми.</p>
      <p><b>Еда.</b> Миска даёт 24 ч сытости, запас — до ${SAT_MAX} ч. Игрушка вдвое замедляет голод. Сытость кончилась — все бонусы котэка на паузе, пока не покормишь.</p>
      <p><b>Потолки:</b> доход в час до +${CAP.inc}%, мультитап до ×${1 + CAP.tap / 100}, удача до ${CAP.luck}%.</p>`.replace('×2.5', '×2,5'));
    offBal = N.onBalance(() => refreshAfford());
    render();
    timer = setInterval(live, 1000);
  }
  function unmount() { clearInterval(timer); if (offBal) offBal(); offBal = null; root = null; catKey = ''; }

  function render() {
    if (!root) return;
    live();
    renderUp();
    renderFood();
    renderItems();
  }
  function live() {
    if (!root) return;
    const s = satAt(), m = mood(), t = totals(), on = s > 0;
    $('#ktLvl', root).textContent = `уровень ${K.lvl} из ${MAX_LVL}`;
    const md = $('#ktMood', root);
    md.textContent = m.t;
    md.className = 'kt-mood ' + m.c;
    root.querySelector('.kt-hero').classList.toggle('hungry', !on);
    $('#ktSat', root).textContent = on ? `ещё ${hoursText(s)}` : 'пусто';
    const bar = $('#ktSatBar', root);
    bar.style.width = Math.min(100, (s / SAT_MAX) * 100).toFixed(1) + '%';
    bar.parentElement.classList.toggle('red', s <= 6);
    const tl = toyLeft() / HOUR;
    $('#ktToy', root).textContent = tl > 0 ? `Играет ещё ${hoursText(tl)} — голод вдвое медленнее` : '';
    paintCat();
    $('#ktChips', root).innerHTML = SLOTS.map(([sl, n]) => {
      const it = ITEM[K.eq[sl]];
      return it && K.own[it.id] ? `<span class="kt-chip">${esc(it.name)}</span>` : '';
    }).join('') || '<span class="kt-chip muted">Пока без нарядов</span>';
    $('#ktBonus', root).innerHTML = [
      ['Доход в час', '+' + pct(t.inc)],
      ['Мультитап', '×' + (1 + t.tap / 100).toFixed(2).replace(/\.?0+$/, '').replace('.', ',')],
      ['Удача', '+' + pct(t.luck)],
    ].map(([k, v]) => `<div class="stat ${on ? '' : 'paused'}"><span>${k}</span><b>${v}</b>${on ? '' : '<small>на паузе</small>'}</div>`).join('');
  }
  let catKey = '';
  function paintCat() {
    const eq = wornNow();
    const key = JSON.stringify(eq);
    if (key === catKey) return;
    catKey = key;
    $('#ktArt', root).innerHTML = catHtml(eq);
  }

  /* ---------- примерка: шторка с кошкой в этой вещи ---------- */
  function preview(id) {
    const it = ITEM[id];
    if (!it) return;
    N.haptic('light');
    const own = !!K.own[id], on = K.eq[it.slot] === id;
    const locked = !own && !it.star && (it.ach || K.lvl < it.lvl);
    const eq = { ...wornNow(), [it.slot]: id };      // примеряем поверх того, что надето
    let act = '';
    if (own) act = `<button class="btn ${on ? 'btn-glass' : 'btn-primary'} block" data-pv="wear">${on ? 'Снять' : 'Надеть'}</button>`;
    else if (it.star) act = `<button class="btn lg-btn block" data-pv="star">${ic('starf')} Купить за ${(N.stars && N.stars.itemPrice(it.id)) || ''}</button>`;
    else if (!locked) act = `<button class="btn btn-primary block" data-pv="buy">${coin()} Купить за ${short(price(it))}</button>`;
    const sl = SLOTS.find((x) => x[0] === it.slot);
    const why = own ? (on ? 'Надето' : 'Куплено') : it.star ? 'Эксклюзив за звёзды Telegram' : it.ach ? `За достижение «${esc((N.ach && N.ach.name(it.ach)) || '')}»` : locked ? `Откроется на ${it.lvl} уровне котэка` : 'Примерка: так Хината будет выглядеть';
    N.sheet({
      html: `<div class="kt-prev">${catHtml(eq)}</div>
        <h2 class="center">${esc(it.name)}</h2>
        <p class="center kt-prev__b"><span class="gain">${bonusText(it.b)}</span></p>
        <p class="center kt-prev__s">${sl[1]} · ${why}</p>
        ${act ? `<div class="kt-prev__act">${act}</div>` : ''}`,
      actions: [{ label: 'Закрыть' }],
      onOpen(wrap, close) {
        wrap.addEventListener('click', (e) => {
          const b = e.target.closest('[data-pv]');
          if (!b) return;
          close(null);
          if (b.dataset.pv === 'wear') wear(id);
          else if (b.dataset.pv === 'buy') buyItem(id);
          else if (b.dataset.pv === 'star') N.stars && N.stars.buy('item_' + id);
        });
      },
    });
  }

  function renderUp() {
    const box = $('#ktUp', root);
    if (K.lvl >= MAX_LVL) {
      box.innerHTML = '<div class="upg glass"><div class="em" style="--c:#ffd27a">' + ic('trophy') + '</div><div class="t"><b>Максимальный уровень</b><span>Хината прокачана до предела</span></div></div>';
      return;
    }
    const cost = lvlCost(K.lvl);
    const next = ITEMS.filter((x) => !x.ach && x.lvl > K.lvl).sort((a, b) => a.lvl - b.lvl)[0];
    box.innerHTML = `<div class="upg glass">
      <div class="em" style="--c:#ffb340">${ic('rocket')}</div>
      <div class="t"><b>Уровень ${K.lvl + 1}</b><span><span class="gain">+${String(LVL_INC).replace('.', ',')}% к доходу и мультитапу</span>${next ? ` · следующая вещь на ур. ${next.lvl}` : ''}</span></div>
      <div class="kt-buys"><button class="buy" data-kt="up:" data-cost="${cost}">${coin()}${short(cost)}</button>
      <button class="buy star lg-btn" data-kt="starlvl:" aria-label="Уровень за ${starLvlPrice()} звёзд">${ic('starf')}${starLvlPrice()}</button></div>
    </div>`;
    refreshAfford();
  }
  function renderFood() {
    $('#ktFood', root).innerHTML = FOODS.map((f) => {
      const p = foodPrice(f);
      return `<div class="upg glass">
        <div class="em" style="--c:${f.col}">${ic(f.i)}</div>
        <div class="t"><b>${f.name}</b><span>${f.d}</span></div>
        <button class="buy" data-kt="food:${f.id}" data-cost="${p}">${coin()}${short(p)}</button>
      </div>`;
    }).join('');
    refreshAfford();
  }
  const bonusText = (b) => [b.inc && `+${b.inc}% к доходу`, b.tap && `+${b.tap}% к мультитапу`, b.luck && `+${b.luck}% удачи`].filter(Boolean).join(' · ');
  function renderItems(anim) {
    const sl = SLOTS.find((x) => x[0] === slot);
    $('#ktSlotHint', root).textContent = `${sl[1]}: ${sl[2].toLowerCase()}. Надета может быть одна вещь. Нажми на вещь, чтобы примерить.`;
    // секретные вещи (шапка Стрыкало) не видны, пока не получены
    const grp = (x) => (x.star ? 1 : x.ach ? 2 : 0);
    const list = ITEMS.filter((x) => x.slot === slot && !(x.secret && !K.own[x.id])).sort((a, b) => grp(a) - grp(b) || (a.lvl || 0) - (b.lvl || 0));
    const box = $('#ktItems', root);
    box.innerHTML = list.map((it) => {
      const own = !!K.own[it.id], on = K.eq[it.slot] === it.id;
      const locked = !own && !it.star && (it.ach || K.lvl < it.lvl);
      let btn;
      if (own) btn = `<button class="buy ${on ? 'worn' : ''}" data-kt="wear:${it.id}">${on ? 'Снять' : 'Надеть'}</button>`;
      else if (it.star) btn = `<button class="buy star lg-btn" data-kt="star:${it.id}" aria-label="Купить за звёзды">${ic('starf')}${(N.stars && N.stars.itemPrice(it.id)) || ''}</button>`;
      else if (it.ach) btn = `<button class="buy" disabled>${ic('trophy')}</button>`;
      else btn = `<button class="buy" data-kt="buy:${it.id}" data-cost="${price(it)}" ${locked ? 'disabled' : ''}>${coin()}${short(price(it))}</button>`;
      const sub = own ? (on ? 'Надето' : 'Куплено') : it.star ? 'Эксклюзив за звёзды Telegram' : it.ach ? `За достижение «${esc((N.ach && N.ach.name(it.ach)) || '')}»` : locked ? `Откроется на ${it.lvl} уровне` : 'Можно купить';
      const th = artUrl(it.id, true);
      return `<div class="upg glass kt-item ${locked ? 'locked' : ''} ${on ? 'on' : ''} ${it.star ? 'is-star' : ''}" data-pv-id="${it.id}" role="button" tabindex="0" aria-label="Примерить: ${esc(it.name)}">
        ${th ? `<div class="em kt-thumb"><img src="${th}" alt="" loading="lazy" decoding="async"></div>`
          : `<div class="em" style="--c:${it.star ? '#ffd27a' : '#ffb340'}">${ic(it.star ? 'star' : 'cat')}</div>`}
        <div class="t"><b>${esc(it.name)}</b><span><span class="gain">${bonusText(it.b)}</span></span><span class="lv">${sub}</span></div>
        ${btn}
      </div>`;
    }).join('');
    if (anim) box.classList.remove('swap'), void box.offsetWidth, box.classList.add('swap');
    refreshAfford();
  }
  function refreshAfford() {
    if (!root) return;
    $$('[data-cost]', root).forEach((b) => b.classList.toggle('cant', +b.dataset.cost > S.balance));
  }

  setInterval(trackDay, 60e3);

  N.kotek = { incomeMult, incomeMultOver, tapMult, luck, totals, fed, satAt, grant, starLevel, starLvlPrice, rerender: render, ITEMS, ITEM, get lvl() { return K.lvl; } };
  N.view('kotek', { title: 'Котэк', mount, unmount });
})();
