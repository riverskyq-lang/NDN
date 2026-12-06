/* Котэк «Хината» — тамагочи казино.
   Уровень 1–100 качается за монеты казино и даёт +0,5% к доходу и мультитапу за уровень.
   Вещи (окрас и одежда) выпадают из кейсов, хранятся на сервере и показываются в инвентаре — это inv.js.
   Бонусы работают, только пока котэк сыт: корм добавляет сытость, игрушки вдвое замедляют голод. */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  const { $, $$, fmt, short, coin, ic, esc } = N;

  const MAX_LVL = 100;
  const SAT_MAX = 72;               // часов сытости в запасе, не больше
  const TOY_MAX = 72;               // часов игры в запасе, не больше
  const HOUR = 36e5;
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
  if (typeof K.name !== 'string') K.name = '';
  /** Имя котэка: его можно поменять в профиле. Тексты написаны так, чтобы подходили к любому имени. */
  const NAME_MAX = 20;
  const kname = () => K.name.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, NAME_MAX) || 'Хината';

  function nice(n) {
    if (n < 100) return Math.round(n);
    const m = Math.pow(10, Math.floor(Math.log10(n)) - 1);
    return Math.round(n / m) * m;
  }
  /** Цена перехода с уровня L на L+1: от 400 000, каждый следующий на 12% дороже. */
  const lvlCost = (L) => nice(400000 * Math.pow(1.12, L - 1));

  /* ---------- картинки: слои 640×640 на одном холсте, просто накладываются (kotek-art.js делает dev/kotek_art.py) ---------- */
  const ART = self.NDN_KOTEK_ART || {};
  /** Адрес картинки вещи. size: не задан — слой 640×640, true — миниатюра вещи, 'm' — тот же слой 256×256 (маленький котик). */
  const artUrl = (id, size) => {
    const a = ART[id];
    if (!a) return '';
    return '/casino/assets/img/kotek/' + (size === 'm' ? a[2] || a[0] : a[size ? 1 : 0]);
  };
  /** Кошка в наряде: eq — { skin, head, body, acc } (id вещей). Без окраса — белая графика как на кнопках.
      size 'm' — для котиков меньше ~120 px (карточка игрока): слои 256×256 грузятся в разы быстрее. */
  function catHtml(eq, size) {
    const big = size === 'm' ? 'm' : undefined;
    const skin = artUrl(eq.skin, big);
    const base = artUrl('_base', big);
    const layer = (u) => (u ? `<img class="kt-layer" src="${u}" alt="" draggable="false" decoding="async">` : '');
    return `<span class="kt-cat${skin ? ' has-skin' : ''}">${skin ? layer(skin)
      : `<span class="kt-art__fill"${base ? ` style="--base:url(${base})"` : ''}></span><span class="kt-art__sheen"${base ? ` style="--base:url(${base})"` : ''}></span>`}${
      ['body'].map((s) => layer(artUrl(eq[s], big))).join('')}</span>`;
  }

  /* ---------- картинки заранее: чтобы котэк, вещи и кейсы показывались сразу, а не догружались на глазах ----------
     Скачанное держит офлайн-кеш sw.js (кеш 'ndn-art' живёт между деплоями), браузер — в памяти. */
  const warmed = new Map();
  /** Скачать картинки вещей заранее. full — большой слой (и сразу раскодировать), иначе миниатюра. */
  function warm(ids, full) {
    const wait = [];
    for (const id of ids) {
      const u = artUrl(id, full ? undefined : true);
      if (!u || warmed.has(u)) continue;
      const img = new Image();
      if (id === '_base') img.crossOrigin = 'anonymous';   // базовая кошка рисуется CSS-маской, а маски грузятся так
      img.decoding = 'async';
      img.src = u;
      warmed.set(u, img);
      if (full && img.decode) wait.push(img.decode().catch(() => {}));
    }
    return Promise.all(wait);
  }
  /** Что надето сейчас — большими слоями (вкладка «Котэк», окна вещей). */
  const warmWorn = () => { const w = wornNow(); return warm(['_base', w.skin, w.body].filter(Boolean), true); };
  const idle = (fn, t) => (self.requestIdleCallback ? requestIdleCallback(fn, { timeout: t }) : setTimeout(fn, Math.min(t, 1500)));
  /** Перерисованные картинки получают новое имя — старые убираем из кеша, чтобы он не рос. Имя кеша — как ART в sw.js. */
  function pruneArtCache() {
    if (!self.caches || !Object.keys(ART).length) return;
    const keep = new Set(Object.values(ART).flat());
    caches.open('ndn-art')
      .then((c) => c.keys().then((keys) => Promise.all(keys.filter((r) => !keep.has(r.url.split('/').pop())).map((r) => c.delete(r)))))
      .catch(() => {});
  }
  function warmAll() {
    const c = navigator.connection;
    const slow = !!c && (c.saveData || /2g/.test(c.effectiveType || ''));
    warmWorn();
    if (!slow) idle(() => warm(Object.keys(ART).filter((id) => id !== '_base')), 5000);   // миниатюры всех вещей ~170 КБ
    idle(pruneArtCache, 9000);
  }
  if (document.readyState === 'complete') idle(warmAll, 3000);
  else addEventListener('load', () => idle(warmAll, 3000), { once: true });
  // палец коснулся вещи — пока он поднимается, большой слой уже качается (окно вещи откроется с картинкой)
  document.addEventListener('pointerdown', (e) => {
    const el = e.target.closest && e.target.closest('[data-art]');
    if (el) warm([el.dataset.art], true);
  }, { capture: true, passive: true });
  /** Что сейчас надето — id вещей по слотам (из инвентаря). */
  const wornNow = () => (N.inv ? N.inv.wornIds() : {});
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
  const foodPrice = (f) => nice(foodBase() * f.k * (1 - totals().food / 100));

  /* ---------- сытость ---------- */
  /** Во сколько раз медленнее голод из-за вещей с подстатом «Сытость дольше». */
  const slow = () => 1 / (1 + totals(true).sat / 100);
  /** Сытость в часах на момент t: голод — 1 ч за час, во время игры с игрушкой — 0,5 ч за час (и медленнее с вещами). */
  function satAt(t = Date.now()) {
    const from = K.satAt;
    if (t <= from) return Math.max(0, K.sat);
    const toyEnd = Math.min(t, Math.max(from, K.toyUntil));
    const drain = ((toyEnd - from) / HOUR * 0.5 + (t - toyEnd) / HOUR) * slow();
    return Math.max(0, K.sat - drain);
  }
  /** Когда сытость кончится. */
  function zeroAt() {
    const from = K.satAt, sat = Math.max(0, K.sat), d = slow();
    const toyH = Math.max(0, (K.toyUntil - from) / HOUR);
    if (sat <= toyH * 0.5 * d) return from + sat / (0.5 * d) * HOUR;
    return from + (toyH + (sat - toyH * 0.5 * d) / d) * HOUR;
  }
  const fed = (t = Date.now()) => satAt(t) > 0;
  const toyLeft = () => Math.max(0, K.toyUntil - Date.now());
  function settleSat() { K.sat = satAt(); K.satAt = Date.now(); }

  /* ---------- бонусы ---------- */
  /** Бонусы в процентах: уровень котэка (+0,5% к доходу и мультитапу за уровень) плюс надетые вещи, с потолками. */
  function totals() {
    const b = N.inv ? N.inv.bonus() : {};
    const cap = N.inv ? N.inv.caps() : {};
    const r = { inc: LVL_INC * K.lvl, tap: LVL_INC * K.lvl, luck: 0, sat: 0, food: 0, dbl: 0 };
    for (const k of Object.keys(r)) r[k] = Math.min(cap[k] || Infinity, r[k] + (b[k] || 0));
    return r;
  }
  const incomeMult = () => (fed() ? 1 + totals().inc / 100 : 1);
  const tapMult = () => (fed() ? 1 + totals().tap / 100 : 1);
  const luck = () => (fed() ? totals().luck / 100 : 0);
  /** Шанс двойного тапа (тапалка). */
  const dbl = () => (fed() ? totals().dbl / 100 : 0);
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
    N.toast(`${esc(kname())} — ур. ${K.lvl}`, 'win');
    if (N.inv) N.inv.syncSoon();
    N.haptic('success'); N.audio.win();
    burstCat(60);
    render();
  }
  function buyFood(id) {
    const f = FOODS.find((x) => x.id === id);
    if (!f) return;
    settleSat();
    if (f.kind === 'food' && K.sat + f.h > SAT_MAX + 0.5) { N.toast(`Миска полная: запас сытости — не больше ${SAT_MAX} ч`); return; }
    if (f.kind === 'toy' && toyLeft() / HOUR + f.h > TOY_MAX + 0.5) { N.toast(`Игрушек хватает: запас игры — не больше ${TOY_MAX} ч`); return; }
    if (!spend(foodPrice(f))) return;
    if (f.kind === 'food') { K.sat += f.h; K.feeds = (K.feeds || 0) + 1; }
    else K.toyUntil = Math.max(Date.now(), K.toyUntil) + f.h * HOUR;
    N.save();
    trackDay();
    if (N.inv) N.inv.fed(f.kind);
    N.toast(f.kind === 'food' ? `${esc(kname())}: <b>+${f.h} ч</b> сытости` : `${esc(kname())} играет: <b>${f.name}</b>`, 'win');
    N.haptic('success'); N.audio.coin();
    purr();
    render();
  }
  /** Бесплатный корм (награда батлпасса): +h часов сытости, но не больше запаса. */
  function freeFood(h) {
    settleSat();
    K.sat = Math.min(SAT_MAX, K.sat + h);
    N.save();
    if (root) render();
  }
  /** Уровень за звёзды (покупка пришла с сервера, вызывает stars.js). */
  function starLevel() {
    if (K.lvl >= MAX_LVL) return false;
    K.lvl++;
    N.save();
    if (N.inv) N.inv.syncSoon();
    if (root) { burstCat(60); render(); }
    return true;
  }
  /* ---------- имя ---------- */
  function renameSheet() {
    N.haptic('light');
    N.sheet({
      html: `<h2>Имя котэка</h2><p>Видно в «Котэке» и в твоей карточке в рейтинге. Пустое поле — снова «Хината».</p>
        <form id="ktNameForm" class="auth-form" novalidate>
          <label class="fld"><span>Имя, до ${NAME_MAX} символов</span><input id="ktNameIn" maxlength="${NAME_MAX}" value="${esc(K.name)}" placeholder="Хината" autocomplete="off" spellcheck="false" enterkeyhint="done"></label>
          <button class="btn btn-primary block" type="submit">Сохранить</button>
        </form>`,
      actions: [{ label: 'Отмена' }],
      onOpen(wrap, close) {
        const inp = $('#ktNameIn', wrap);
        setTimeout(() => { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }, 380);
        $('#ktNameForm', wrap).addEventListener('submit', (e) => { e.preventDefault(); setName(inp.value); close(true); });
      },
    });
  }
  function setName(v) {
    const next = String(v || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, NAME_MAX);
    if (next === K.name) return;
    K.name = next === 'Хината' ? '' : next;
    N.save(true);
    if (N.account && N.account.syncNow) N.account.syncNow();
    N.toast(`Теперь котэка зовут <b>${esc(kname())}</b>`, 'win');
    const pn = document.getElementById('pKotekName');     // строка в настройках профиля
    if (pn) pn.textContent = kname();
    if (root) live();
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
    if (K.pets % 25 === 0) N.toast(fed() ? `Мур-мур. ${esc(kname())} мурчит` : `${esc(kname())} мурчит, но очень хочет есть`);
  }

  /* ---------- вид ---------- */
  let root = null, timer = 0, offBal = null, offInv = null, foodOpen = false;
  const pct = (v) => (Math.round(v * 10) / 10).toString().replace('.', ',') + '%';
  function hoursText(h) {
    if (h <= 0) return '0 ч';
    if (h < 1) return Math.max(1, Math.round(h * 60)) + ' мин';
    const hh = Math.floor(h), mm = Math.round((h - hh) * 60);
    return hh + ' ч' + (mm && hh < 10 ? ' ' + mm + ' мин' : '');
  }
  function mood() {
    const s = satAt();
    if (s <= 0) return { t: 'Голод — бонусы на паузе. Пора покормить', c: 'bad' };
    if (s <= 6) return { t: 'Скоро проголодается — бонусы встанут на паузу', c: 'warn' };
    if (toyLeft() > 0) return { t: 'Сытость в норме, играет', c: 'ok' };
    return { t: 'Сытость в норме, всё хорошо', c: 'ok' };
  }

  function mount(el) {
    root = el;
    trackDay();
    el.innerHTML = `
      <div class="ghead"><h1>Котэк</h1><button class="icon-btn glass" data-rules aria-label="Как это работает">${ic('info')}</button></div>
      <section class="kt-hero glass">
        <button class="kt-art" id="ktArt" type="button" aria-label="Погладить котэка"></button>
        <div class="kt-name"><button class="kt-name__b" id="ktName" type="button" aria-label="Переименовать котэка"></button><span id="ktLvl"></span></div>
        <div class="kt-chips" id="ktChips"></div>
        <div class="kt-mood" id="ktMood"></div>
        <div class="kt-sat">
          <div class="kt-sat__row"><span>Сытость</span><b id="ktSat"></b></div>
          <div class="bar"><i id="ktSatBar"></i></div>
          <p class="kt-toy" id="ktToy"></p>
        </div>
      </section>
      <div class="kt-bonus glass" id="ktBonus"></div>
      <h2 class="section-title">Прокачка</h2>
      <div id="ktUp"></div>
      <div class="kt-drawer glass${foodOpen ? ' open' : ''}" id="ktDrawer">
        <button class="kt-drawer__h" id="ktFoodBtn" type="button" aria-expanded="${foodOpen}" aria-controls="ktFoodBody">
          <span class="em" style="--c:#ffb340">${ic('dish')}</span>
          <span class="t"><b>Еда и игрушки</b><span id="ktFoodSum"></span></span>
          <span class="kt-drawer__chev">${ic('chev')}</span>
        </button>
        <div class="kt-drawer__body" id="ktFoodBody"><div><div class="upg-list" id="ktFood"></div></div></div>
      </div>
      <div id="ktInv">${N.inv ? N.inv.sectionHtml() : ''}</div>
      <p class="footnote">Бонусы котэка работают, только пока котэк сыт. Голод идёт, даже когда сайт закрыт.</p>`;
    $('#ktArt', el).addEventListener('click', pet);
    $('#ktName', el).addEventListener('click', renameSheet);
    $('#ktFoodBtn', el).addEventListener('click', () => {
      foodOpen = !foodOpen;
      const d = $('#ktDrawer', el);
      d.classList.toggle('open', foodOpen);
      $('#ktFoodBtn', el).setAttribute('aria-expanded', String(foodOpen));
      N.haptic('light');
    });
    if (N.inv) N.inv.bind($('#ktInv', el));
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-kt]');
      if (!b || b.disabled) return;
      const [a, id] = b.dataset.kt.split(':');
      if (a === 'up') levelUp();
      else if (a === 'food') buyFood(id);
      else if (a === 'starlvl') N.stars && N.stars.buy('kotek_lvl');
    });
    const CAP = N.inv ? N.inv.caps() : { inc: 150, tap: 150, luck: 80 };
    N.onRules(el, `<h2>Как устроен котэк</h2>
      <p><b>Уровни.</b> Котэка можно прокачать до 100 уровня. Каждый уровень даёт +${String(LVL_INC).replace('.', ',')}% к доходу в час и к мультитапу.</p>
      <p><b>Вещи.</b> Окрасы и одежда выпадают из кейсов — вкладка «Кейсы». У каждой вещи своё качество (от Обычного до Легендарного) и состояние: чем лучше, тем сильнее основной стат. Окрас даёт доход в час, одежда — удачу, подстаты — мультитап, сытость, скидку на корм и двойной тап. Надеть можно один окрас и одну вещь одежды.</p>
      <p><b>Прокачка.</b> Нажми на вещь в инвентаре: её можно прокачать за осколки и монеты казино, перековать подстат или разобрать на осколки. Ненужное удобно разобрать разом — кнопка с корзиной.</p>
      <p><b>Удача.</b> Казино забирает меньше: преимущество казино в слотах, краше, минёре, плинко и дайсе уменьшается. Но не ниже 0,5% — в долгую казино всё равно чуть в плюсе. На дурака и блэкджек удача не действует: там игра с людьми.</p>
      <p><b>Имя.</b> Котэка можно переименовать: нажми на имя или зайди в настройки профиля.</p>
      <p><b>Еда.</b> Еда и игрушки спрятаны под кнопкой «Еда и игрушки». Миска даёт 24 ч сытости, запас — до ${SAT_MAX} ч. Игрушка вдвое замедляет голод. Сытость кончилась — все бонусы котэка на паузе, пока не покормишь.</p>
      <p><b>Потолки:</b> доход в час до +${CAP.inc}%, мультитап до ×${1 + CAP.tap / 100}, удача до ${CAP.luck}%.</p>`.replace('×2.5', '×2,5'));
    offBal = N.onBalance(() => refreshAfford());
    offInv = N.inv ? N.inv.onChange(() => { if (root) { N.inv.render($('#ktInv', root)); live(); refreshAfford(); } }) : null;
    render();
    timer = setInterval(live, 1000);
  }
  function unmount() { clearInterval(timer); if (offBal) offBal(); if (offInv) offInv(); offBal = offInv = null; root = null; catKey = ''; }

  function render() {
    if (!root) return;
    live();
    renderUp();
    renderFood();
    if (N.inv) N.inv.render($('#ktInv', root));
  }
  function live() {
    if (!root) return;
    const s = satAt(), m = mood(), t = totals(), on = s > 0;
    $('#ktLvl', root).textContent = `уровень ${K.lvl} из ${MAX_LVL}`;
    const nm = $('#ktName', root);
    if (nm.textContent !== kname()) nm.textContent = kname();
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
    $('#ktFoodSum', root).textContent = on ? `Сытость ещё ${hoursText(s)}${tl > 0 ? ` · играет ${hoursText(tl)}` : ''}` : 'Голод — пора покормить';
    $('#ktDrawer', root).classList.toggle('hungry', !on);
    paintCat();
    const w = N.inv ? N.inv.worn() : {};
    $('#ktChips', root).innerHTML = ['skin', 'body'].map((sl) => {
      const x = w[sl], it = x && N.inv.item(x.it);
      return it ? `<span class="kt-chip" style="color:${N.inv.qual(x.q).color}">${esc(it.name)}${x.lvl ? ' +' + x.lvl : ''}</span>` : '';
    }).join('') || '<span class="kt-chip muted">Пока без нарядов</span>';
    const main = [
      ['Доход', '+' + pct(t.inc)],
      ['Мультитап', '×' + (1 + t.tap / 100).toFixed(2).replace(/\.?0+$/, '').replace('.', ',')],
      ['Удача', '+' + pct(t.luck)],
    ];
    const extra = [['сытость дольше', t.sat], ['скидка на корм', t.food], ['двойной тап', t.dbl]].filter((x) => x[1] > 0);
    const html = `<div class="kt-bonus__row">${main.map(([k, v]) => `<div><b>${v}</b><span>${k}</span></div>`).join('<i></i>')}</div>
      ${extra.length ? `<p class="kt-bonus__x">${extra.map(([k, v]) => `+${pct(v)} ${k}`).join(' · ')}</p>` : ''}
      ${on ? '' : '<p class="kt-bonus__p">На паузе, пока котэк голодный</p>'}`;
    const bx = $('#ktBonus', root);
    if (bx.dataset.h !== html) { bx.innerHTML = html; bx.dataset.h = html; }
    bx.classList.toggle('paused', !on);
  }
  let catKey = '';
  function paintCat() {
    const eq = wornNow();
    const key = JSON.stringify(eq);
    if (key === catKey) return;
    catKey = key;
    $('#ktArt', root).innerHTML = catHtml(eq);
  }

  function renderUp() {
    const box = $('#ktUp', root);
    if (K.lvl >= MAX_LVL) {
      box.innerHTML = '<div class="upg glass"><div class="em" style="--c:#ffd27a">' + ic('trophy') + '</div><div class="t"><b>Максимальный уровень</b><span>Дальше некуда — все 100 уровней взяты</span></div></div>';
      return;
    }
    const cost = lvlCost(K.lvl);
    box.innerHTML = `<div class="upg glass">
      <div class="em" style="--c:#ffb340">${ic('rocket')}</div>
      <div class="t"><b>Уровень ${K.lvl + 1}</b><span><span class="gain">+${String(LVL_INC).replace('.', ',')}% к доходу и мультитапу</span></span></div>
      <div class="kt-buys"><button class="buy" data-kt="up:" data-cost="${cost}">${coin()}${short(cost)}</button>
      <button class="buy star lg-btn" data-kt="starlvl:" aria-label="Уровень за ${starLvlPrice()} звёзд">${ic('starf')}${starLvlPrice()}</button></div>
    </div>`;
    refreshAfford();
  }
  function renderFood() {
    $('#ktFood', root).innerHTML = FOODS.map((f) => {
      const p = foodPrice(f);
      return `<div class="upg">
        <div class="em" style="--c:${f.col}">${ic(f.i)}</div>
        <div class="t"><b>${f.name}</b><span>${f.d}</span></div>
        <button class="buy" data-kt="food:${f.id}" data-cost="${p}">${coin()}${short(p)}</button>
      </div>`;
    }).join('');
    refreshAfford();
  }
  function refreshAfford() {
    if (!root) return;
    $$('[data-cost]', root).forEach((b) => b.classList.toggle('cant', +b.dataset.cost > S.balance));
  }

  setInterval(trackDay, 60e3);

  N.kotek = {
    incomeMult, incomeMultOver, tapMult, luck, dbl, totals, fed, satAt, settle: settleSat, starLevel, starLvlPrice, freeFood,
    rerender: render, catHtml, artUrl, warm, warmWorn, renameSheet, get lvl() { return K.lvl; }, get name() { return kname(); },
  };
  N.view('kotek', { title: 'Котэк', mount, unmount });
})();
