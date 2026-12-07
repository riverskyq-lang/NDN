/* Инвентарь Хинаты и НДН коины (сайтовая часть).
   Всё хранит и считает сервер (netlify/functions/api/inv.mjs), каталог вещей и кейсов — тоже с сервера
   (catalog.mjs). Здесь — состояние, заработок, бонусы надетых вещей и инвентарь во вкладке «Котэк»:
   карточка вещи с прокачкой, перековкой и разбором. Кейсы и их открытие — cases.js.
   Последний инвентарь лежит в localStorage, чтобы бонусы работали сразу и без сети. Без аккаунта инвентаря нет. */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  const { $, $$, esc, ic, short, fmt } = N;

  const CAT_KEY = 'ndn.cat.v1', INV_KEY = 'ndn.inv.v1';
  const readLS = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
  const writeLS = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };

  let cat = readLS(CAT_KEY);            // каталог
  let cache = readLS(INV_KEY);          // { user, inv }
  let inv = cache && cache.inv ? cache.inv : null;
  const subs = new Set();
  const changed = () => subs.forEach((f) => { try { f(); } catch (e) { console.error(e); } });
  const user = () => (N.account && N.account.user) || null;

  let itemMap = {};
  const indexCat = () => { itemMap = cat ? Object.fromEntries(cat.items.map((x) => [x.id, x])) : {}; };
  indexCat();
  const item = (id) => itemMap[id] || null;
  const qual = (q) => (cat && cat.qualities[q]) || { name: '', color: '#9aa4b2', maxLvl: 0, shards: 0 };
  const wear = (w) => (cat && cat.wear[w]) || { name: '', k: 0 };
  const num1 = (v) => String(Math.round(v * 10) / 10).replace('.', ',');

  /* ---------- значки ---------- */
  const ndn = (cls = '') => `<svg class="coin ndn ${cls}" aria-hidden="true"><use href="#i-ndn"/></svg>`;
  const shard = (cls = '') => `<svg class="coin shard ${cls}" aria-hidden="true"><use href="#i-shard"/></svg>`;

  /* ---------- загрузка ---------- */
  async function loadCatalog(force) {
    if (cat && !force) return cat;
    try {
      const c = await N.account.api('GET', 'inv/catalog');
      cat = c; indexCat(); writeLS(CAT_KEY, c);
    } catch (e) {}
    return cat;
  }
  function setInv(next) {
    inv = next;
    if (inv && N.kotek && N.kotek.warmWorn) N.kotek.warmWorn();   // надетое — заранее большими слоями
    cache = { user: user(), inv };
    writeLS(INV_KEY, cache);
    if (inv && (!cat || inv.cv !== cat.v)) loadCatalog(true).then(changed);
    changed();
  }
  let loading = null;
  function refresh() {
    if (!user()) { inv = null; writeLS(INV_KEY, null); loadCatalog().then(changed); changed(); return Promise.resolve(null); }
    if (loading) return loading;
    loading = (async () => {
      try {
        await loadCatalog();
        const r = await N.account.api('GET', 'inv');
        setInv(r.inv);
        marketNews(r);
        dailyLogin();
        syncSoon(1500);
        return inv;
      } catch (e) { return null; } finally { loading = null; }
    })();
    return loading;
  }
  /** Новости рынка: что продалось, пока игрока не было, что вернулось с рынка, что пришло из покупок. */
  const SEEN_KEY = 'ndn.market.seen';
  function marketNews(r) {
    if (!r || !r.inv) return;
    const seen = +(readLS(SEEN_KEY) || 0);
    const fresh = (r.inv.sales || []).filter((x) => x.at > seen);
    if (fresh.length) {
      writeLS(SEEN_KEY, Math.max(...fresh.map((x) => x.at)));
      const sum = fresh.reduce((t, x) => t + x.got, 0);
      if (seen) {                    // в первый раз просто запоминаем, без старых новостей
        N.audio.coin();
        N.toast(fresh.length === 1
          ? `Продано: <b style="color:${qual(fresh[0].q).color}">${esc((item(fresh[0].it) || {}).name || '')}</b> · ${ndn('ti')}<b>+${fresh[0].got}</b>`
          : `Продано вещей: ${fresh.length} · ${ndn('ti')}<b>+${sum}</b>`, 'win long');
      }
    } else if (!seen) writeLS(SEEN_KEY, Date.now());
    if (r.returned) N.toast(`С рынка вернулось вещей: ${r.returned} — срок лота вышел`, 'long');
  }
  /** Запрос к инвентарю: ответ с inv сразу становится новым состоянием. quiet — не показывать ошибку. */
  async function call(path, b, { quiet = false } = {}) {
    try {
      const r = await N.account.api('POST', path, b);
      if (r.inv) setInv(r.inv);
      return r;
    } catch (e) {
      if (!quiet) N.toast(errText(e), 'lose');
      return null;
    }
  }
  function errText(e) {
    const need = e && e.data && e.data.need;
    const T = {
      no_coins: `Не хватает ${need || ''} НДН коинов`, no_shards: `Не хватает ${need || ''} осколков`, inv_full: 'Инвентарь полон — разбери лишнее',
      case_limit: 'Этот кейс больше не открыть', max_lvl: 'Вещь уже прокачана до предела', equipped: 'Сначала сними вещь',
      locked: 'Вещь под замком', exchange_limit: 'Обмен на сегодня закончился',
      listed: 'Вещь выставлена на рынок — сначала сними её с продажи', bound: 'Эту вещь нельзя продать',
      market_lvl: `Рынок открывается с ${(e && e.data && e.data.need) || 10} уровня котэка`,
      market_age: `Рынок откроется через ${(e && e.data && e.data.days) || 7} дн.: аккаунту нужна неделя`,
      market_mine: `Не больше ${(e && e.data && e.data.max) || 10} лотов сразу`, market_full: 'Рынок переполнен, попробуй позже',
      bad_price: 'Цена — целое число НДН коинов', gone: 'Этот лот уже купили или сняли', own_lot: 'Это твой лот',
      buy_limit: `Сегодня уже ${(e && e.data && e.data.max) || 10} покупок — завтра снова`, sold: 'Пока ты думал, лот купили',
      flagged: 'Модераторы проверяют твоё сохранение — пока это недоступно',
      no_ticket: 'Этот кейс открывается только бесплатно — из батлпасса', bad_slot: 'Выбери: окрас или одежда',
      bp_off: 'Сезон батлпасса ещё не начался', bp_paid: 'Платный батлпасс уже куплен', bp_nothing: 'Забирать пока нечего',
      bp_locked: 'Этот уровень ещё не открыт', bp_not_paid: 'Это награда платного батлпасса',
      bp_level_limit: `Купить можно не больше ${(e && e.data && e.data.max) || 10} уровней за сезон`, bp_max: 'Все уровни уже пройдены',
    };
    return T[e && e.code] || N.account.errText(e);
  }

  /* ---------- бонусы надетых вещей ---------- */
  function worn() {
    if (!inv || !user()) return {};
    const out = {};
    for (const [slot, u] of Object.entries(inv.eq || {})) {
      const x = u && inv.items.find((i) => i.u === u);
      if (x) out[slot] = x;
    }
    return out;
  }
  /** Сумма статов надетых вещей, в процентах: основной стат слота плюс подстаты. */
  function bonus() {
    const r = { inc: 0, tap: 0, luck: 0, sat: 0, food: 0, dbl: 0 };
    if (!cat) return r;
    for (const [slot, x] of Object.entries(worn())) {
      const main = cat.slots[slot] && cat.slots[slot].main;
      if (main) r[main] += x.m || 0;
      for (const [st, v] of x.subs || []) if (st in r) r[st] += v;
    }
    return r;
  }
  const caps = () => (cat ? Object.fromEntries(Object.entries(cat.stats).map(([k, v]) => [k, v.cap])) : { inc: 150, tap: 150, luck: 80, sat: 50, food: 50, dbl: 25 });
  /** Что надето — id вещей по слотам, для картинки Хинаты. */
  const wornIds = () => Object.fromEntries(Object.entries(worn()).map(([s, x]) => [s, x.it]));

  /* ---------- заработок ---------- */
  const toastGot = (n, why) => { if (n > 0) N.toast(`${ndn('ti')} <b>+${n} НДН коинов</b>${why ? ' · ' + why : ''}`, 'win'); };
  async function earn(kind, n) {
    if (!user() || !inv) return 0;
    const r = await call('inv/earn', n != null ? { kind, n } : { kind }, { quiet: true });
    return (r && r.got) || 0;
  }
  async function dailyLogin() {
    if (!inv || inv.login.today) return;
    const got = await earn('login');
    if (got) toastGot(got, `вход, серия ${inv.login.streak} дн.`);
  }
  /** Корм и игрушки (вызывает kotek.js после покупки). */
  async function fed(kind) {
    const k = kind === 'food' ? 'feed' : 'toy';
    if (!cat || !inv || inv.day[k] >= cat.earn[k].perDay) return;
    toastGot(await earn(k), k === 'feed' ? 'корм' : 'игрушка');
  }
  /* тапы копятся и отправляются пачкой, пока не взят дневной лимит */
  let taps = 0, tapT = 0;
  function tapped() {
    if (!user() || !cat || !inv || inv.day.tapGot >= cat.earn.tap.perDay) return;
    taps++;
    if (!tapT) tapT = setTimeout(flushTaps, 15000);
  }
  async function flushTaps() {
    clearTimeout(tapT); tapT = 0;
    if (!taps) return;
    const n = taps; taps = 0;
    const got = await earn('tap', n);
    if (got) toastGot(got, 'тапалка');
  }
  addEventListener('visibilitychange', () => { if (document.hidden) flushTaps(); });
  /* уровни котэка и достижения: сервер смотрит в облачное сохранение, поэтому сначала отправляем его */
  let syncT = 0;
  function syncSoon(ms = 3000) {
    if (!user()) return;
    clearTimeout(syncT);
    syncT = setTimeout(async () => {
      try {
        await N.account.syncNow();
        const r = await call('inv/sync', null, { quiet: true });
        if (!r) return;
        if (r.got) toastGot(r.got, 'уровни и достижения');
        for (const x of r.items || []) N.toast(`Новая вещь: <b style="color:${qual(x.q).color}">${esc((item(x.it) || {}).name || '')}</b>`, 'win long');
      } catch (e) {}
    }, ms);
  }
  /** Обмен монет казино на НДН коины: цена растёт с каждым обменом за день, монеты списывает сайт. */
  const exPrice = () => (cat && inv ? cat.earn.exchange.base * cat.earn.exchange.mult ** inv.day.ex : 0);
  async function exchange() {
    if (!cat || !inv) return;
    const e = cat.earn.exchange;
    if (inv.day.ex >= e.perDay) { N.toast('Обмен на сегодня закончился'); return; }
    const p = exPrice();
    if (S.balance < p) { N.haptic('error'); N.toast(`Не хватает ${short(p - S.balance)} монет`, 'lose'); return; }
    const r = await call('inv/exchange');
    if (!r) return;
    S.balance = Math.max(0, S.balance - r.price);
    N.emitBalance();
    N.save(true);
    N.haptic('success'); N.audio.coin();
    toastGot(r.got, 'обмен');
  }
  /** Сколько НДН коинов сегодня уже получено и сколько можно получить за день всего. */
  function today() {
    if (!cat || !inv) return { got: 0, max: 0 };
    const e = cat.earn, d = inv.day, st = inv.login.streak || 0;
    const loginAt = (s) => Math.min(e.login.max, e.login.base + e.login.step * Math.max(0, s - 1));
    const login = inv.login.today ? loginAt(st) : 0;
    const exEach = e.exchange.each * (inv.ex2 > Date.now() ? (cat.exrate ? cat.exrate.mult : 2) : 1);   // курс ×2 за звёзды
    const got = login + d.feed * e.feed.each + d.toy * e.toy.each + d.tapGot + d.ex * exEach;
    const max = (inv.login.today ? loginAt(st) : loginAt(st + 1)) + e.feed.perDay * e.feed.each + e.toy.perDay * e.toy.each
      + e.tap.perDay + e.exchange.perDay * exEach;
    return { got, max };
  }

  /* ---------- вещь: карточка в сетке и описание ---------- */
  const isWorn = (u) => !!(inv && Object.values(inv.eq || {}).includes(u));
  function itemCard(x, opts = {}) {
    const it = item(x.it) || { name: '?' };
    const q = qual(x.q);
    const on = !opts.plain && isWorn(x.u);
    const th = N.kotek && N.kotek.artUrl(x.it, true);
    return `<button class="iv-card${on ? ' on' : ''}" style="--q:${q.color}" ${opts.attr || `data-iv="${x.u}"`} data-art="${x.it}" type="button" aria-label="${esc(it.name)}, ${esc(q.name)}">
      <span class="iv-card__img">${th ? `<img src="${th}" alt="" decoding="async">` : ic('cat')}</span>
      ${x.lvl ? `<span class="iv-card__lvl">+${x.lvl}</span>` : ''}${x.lock ? `<span class="iv-card__lock">${ic('lock')}</span>` : ''}
      <span class="iv-card__n">${esc(it.name)}</span>${on ? '<span class="iv-card__on">надето</span>' : ''}${x.listed && !opts.plain ? '<span class="iv-card__on iv-card__mk">на рынке</span>' : ''}
    </button>`;
  }
  /** Строки статов: основной и подстаты. withReroll — кнопки перековки у подстатов. */
  function statsHtml(x, withReroll) {
    const it = item(x.it), sl = cat.slots[it.slot];
    const subsHtml = (x.subs || []).map(([st, v, n], i) => `<div class="iv-row">
        <span>${esc(cat.stats[st].name)}${n > 1 ? ` <i class="iv-n">×${n}</i>` : ''}</span><b>+${num1(v)}%</b>
        ${withReroll ? `<button class="iv-rr" data-a="reroll" data-i="${i}" aria-label="Перековать: ${esc(cat.stats[st].name)}">${ic('refresh')}</button>` : ''}
      </div>`).join('');
    const left = cat.maxSubs - (x.subs || []).length;
    return `<div class="iv-stats">
      <div class="iv-row iv-main"><span>${esc(cat.stats[sl.main].name)}</span><b>+${num1(x.m)}%</b></div>
      ${subsHtml}
      ${left > 0 ? `<p class="iv-none">${(x.subs || []).length ? 'Ещё' : 'Пока без подстатов:'} ${left} ${left === 1 ? 'подстат откроется' : 'подстата откроются'} при прокачке</p>` : ''}
    </div>`;
  }
  function titleHtml(x) {
    const it = item(x.it), q = qual(x.q);
    return `<div class="iv-q" style="--q:${q.color}">${esc(q.name)}</div>
      <h2 class="iv-title" style="color:${q.color}">${esc(it.name)}${x.lvl ? ` <span>+${x.lvl}</span>` : ''}</h2>
      <p class="iv-sub">${esc(wear(x.w).name)} · ${esc(cat.slots[it.slot].name.toLowerCase())}${it.bound && !x.tr ? ' · не продаётся' : ''}</p>`;
  }
  /** Осколки, которые даст разбор (как на сервере). */
  const dismantleValue = (x) => qual(x.q).shards + Math.floor((x.spent || 0) * cat.upgrade.refund);
  const upCost = (lvl) => ({ shards: Math.round(cat.upgrade.base * cat.upgrade.growth ** lvl), coins: cat.upgrade.coins * (lvl + 1) });

  /* ---------- карточка вещи из инвентаря: надеть, прокачать, перековать, разобрать ---------- */
  function sheetHtml(x) {
    const it = item(x.it), q = qual(x.q);
    const on = isWorn(x.u), max = x.lvl >= q.maxLvl;
    const c = max ? null : upCost(x.lvl);
    const canUp = c && (inv.shards || 0) >= c.shards && S.balance >= c.coins;
    const nextSub = !max && (x.lvl + 1) % cat.upgrade.subEvery === 0;
    if (x.listed) {
      // вещь на рынке заперта: её можно только снять с продажи
      const lot = N.market && N.market.lotOf(x.listed);
      return `<div class="kt-prev iv-reveal" style="--q:${q.color}">${N.kotek.catHtml({ ...wornIds(), [it.slot]: x.it })}<i class="iv-glint"></i></div>
        ${titleHtml(x)}
        ${statsHtml(x, false)}
        <div class="iv-market glass"><b>Выставлено на рынок${lot ? ` за ${ndn()}${fmt(lot.price)}` : ''}</b>
          <span>Пока вещь на рынке, её нельзя надеть, прокачать или разобрать.${lot ? ` Лот снимется сам ${N.market.leftText(lot.exp)}.` : ''}</span></div>
        <button class="btn btn-glass block" data-a="unlist">Снять с продажи</button>`;
    }
    const canSell = (!it.bound || !!x.tr) && !on && !!(N.market);
    return `<div class="kt-prev iv-reveal" style="--q:${q.color}">${N.kotek.catHtml({ ...wornIds(), [it.slot]: x.it })}<i class="iv-glint"></i></div>
      ${titleHtml(x)}
      ${statsHtml(x, true)}
      <div class="iv-lvl"><span>Уровень</span><div class="bar"><i style="width:${(x.lvl / q.maxLvl) * 100}%"></i></div><b>+${x.lvl} / ${q.maxLvl}</b></div>
      <div class="iv-act">
        <button class="btn ${on ? 'btn-glass' : 'btn-primary'}" data-a="wear">${on ? 'Снять' : 'Надеть'}</button>
        <button class="btn btn-glass iv-sq" data-a="lock" aria-label="${x.lock ? 'Снять замок' : 'Поставить замок'}">${ic(x.lock ? 'lock' : 'unlock')}</button>
      </div>
      ${max ? '<div class="iv-max">Прокачано до предела</div>' : `<button class="btn iv-upbtn${canUp ? '' : ' cant'}" data-a="up">
          <span class="iv-upbtn__t">${ic('up')}Прокачать до +${x.lvl + 1}${nextSub ? '<small>и подстат</small>' : ''}</span>
          <span class="iv-upbtn__c">${shard()}${c.shards}<i></i>${N.coin()}${short(c.coins)}</span>
        </button>`}
      <p class="iv-have">У тебя ${shard()}<b>${fmt(inv.shards || 0)}</b> осколков. Перековка подстата — ${cat.upgrade.reroll}.</p>
      ${canSell ? `<button class="btn btn-glass block iv-sell" data-a="sell">${ndn()} Продать на рынке</button>` : ''}
      <button class="btn btn-glass block iv-dis" data-a="dis" ${on || x.lock ? 'disabled' : ''}>${on ? 'Надетое не разобрать' : x.lock ? 'Под замком — не разобрать' : `Разобрать на ${dismantleValue(x)} осколков`}</button>`;
  }
  function openItem(u) {
    if (!inv || !cat || !inv.items.some((i) => i.u === u)) return;
    N.haptic('light');
    N.sheet({
      html: `<div class="iv-sheet">${sheetHtml(inv.items.find((i) => i.u === u))}</div>`,
      actions: [{ label: 'Закрыть' }],
      onOpen(wrap, close) {
        const box = $('.iv-sheet', wrap);
        const cur = () => inv && inv.items.find((i) => i.u === u);
        // вещь на рынке: подтянем её лот (цена, срок), если рынок ещё не открывали
        const x0 = cur();
        if (x0 && x0.listed && N.market && !N.market.lotOf(x0.listed)) N.market.load().then(() => { if (cur()) box.innerHTML = sheetHtml(cur()); });
        const redraw = (flash) => {
          const x = cur();
          if (!x) { close(null); return; }
          box.innerHTML = sheetHtml(x);
          const el = flash && $(flash, box);
          if (el) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
        };
        let busy = false;
        box.addEventListener('click', async (e) => {
          const b = e.target.closest('[data-a]');
          if (!b || busy || b.disabled) return;
          const x = cur();
          if (!x) return;
          const it = item(x.it);
          const a = b.dataset.a;
          busy = true;
          try {
            if (a === 'wear') { close(null); await equip(it.slot, isWorn(u) ? null : u); }
            else if (a === 'sell') { close(null); N.market.sell(x); }
            else if (a === 'unlist') { if (await N.market.cancel(x.listed)) redraw(); }
            else if (a === 'lock') { const r = await call('inv/lock', { u }); if (r) { N.haptic('light'); redraw(); } }
            else if (a === 'up') await upgrade(x, redraw);
            else if (a === 'reroll') await reroll(x, +b.dataset.i, redraw);
            else if (a === 'dis') {
              const v = dismantleValue(x);
              const big = x.q >= 2 || x.lvl > 0 || it.bound;
              if (big && !(await N.confirm(`Разобрать «${esc(it.name)}»?`, `${esc(qual(x.q).name)}${x.lvl ? ' +' + x.lvl : ''}. Вещь пропадёт, взамен — ${v} осколков. Вернуть нельзя.`, 'Разобрать'))) return;
              const r = await call('inv/dismantle', { u });
              if (r) { close(null); N.haptic('success'); N.audio.coin(); N.toast(`${shard('ti')} <b>+${r.shards} осколков</b>`, 'win'); }
            }
          } finally { busy = false; }
        });
      },
    });
  }
  async function equip(slot, u) {
    if (N.kotek) N.kotek.settle();
    const r = await call('inv/equip', { slot, u });
    if (r) { N.haptic('light'); N.audio.click(); }
    return r;
  }
  async function upgrade(x, redraw) {
    const c = upCost(x.lvl);
    if ((inv.shards || 0) < c.shards) { N.haptic('error'); N.toast(`Не хватает ${c.shards - (inv.shards || 0)} осколков — их дают за разбор вещей`, 'lose'); return; }
    if (S.balance < c.coins) { N.haptic('error'); N.toast(`Не хватает ${short(c.coins - S.balance)} монет`, 'lose'); return; }
    const before = x.m;
    const r = await call('inv/upgrade', { u: x.u });
    if (!r) return;
    S.balance = Math.max(0, S.balance - r.coins);
    N.emitBalance();
    N.save(true);
    N.haptic('success');
    N.audio.gem(r.item.lvl);
    redraw('.iv-main');
    const st = cat.stats[cat.slots[item(x.it).slot].main].name;
    let msg = `+${r.item.lvl}: ${esc(st)} ${num1(before)}% → <b>${num1(r.item.m)}%</b>`;
    if (r.gain) msg += `<br>${r.gain.isNew ? 'Новый подстат' : 'Усилен'}: ${esc(cat.stats[r.gain.st].name)} <b>+${num1(r.gain.v)}%</b>`;
    N.toast(msg, 'win long');
    if (r.gain) N.fx.burst(innerWidth / 2, innerHeight * 0.45, 40);
  }
  async function reroll(x, i, redraw) {
    const sub = x.subs[i];
    if (!sub) return;
    const [lo, hi] = cat.stats[sub[0]].sub, n = sub[2] || 1;
    if ((inv.shards || 0) < cat.upgrade.reroll) { N.haptic('error'); N.toast(`Перековка стоит ${cat.upgrade.reroll} осколков`, 'lose'); return; }
    const ok = await N.confirm(`Перековать «${esc(cat.stats[sub[0]].name)}»?`,
      `Сейчас +${num1(sub[1])}%. Выпадет новое значение от ${num1(lo * n)} до ${num1(hi * n)}% — может стать и хуже. Цена: ${cat.upgrade.reroll} осколков.`, 'Перековать', 'btn-primary');
    if (!ok) return;
    const r = await call('inv/reroll', { u: x.u, i });
    if (!r) return;
    const now = inv.items.find((k) => k.u === x.u).subs[i][1];
    const up = now >= sub[1];
    N.haptic(up ? 'success' : 'error'); N.audio[up ? 'win' : 'lose']();
    N.toast(`${esc(cat.stats[sub[0]].name)}: ${num1(sub[1])}% → <b>${num1(now)}%</b>`, up ? 'win' : 'lose');
    redraw();
  }

  /* ---------- разобрать разом ---------- */
  function bulkSheet() {
    if (!inv || !cat) return;
    const wornSet = new Set(Object.values(inv.eq || {}).filter(Boolean));
    const free = (maxQ) => inv.items.filter((x) => x.q <= maxQ && !x.lock && !wornSet.has(x.u) && !(item(x.it) || {}).bound);
    const opts = [0, 1, 2, 3].map((q) => {
      const list = free(q), v = list.reduce((s, x) => s + dismantleValue(x), 0);
      return `<button class="iv-bulk" data-q="${q}" ${list.length ? '' : 'disabled'} style="--q:${qual(q).color}">
        <span><b>${q ? `${esc(qual(q).name)} и хуже` : 'Все Обычные'}</b><small>${list.length} шт.</small></span>
        <span class="iv-bulk__v">${shard()}+${v}</span></button>`;
    }).join('');
    N.sheet({
      html: `<h2>Разобрать разом</h2><p>Надетые вещи, вещи под замком, эксклюзивы и награды не трогаются.</p><div class="iv-bulks">${opts}</div>`,
      actions: [{ label: 'Отмена' }],
      onOpen(wrap, close) {
        wrap.addEventListener('click', async (e) => {
          const b = e.target.closest('[data-q]');
          if (!b || b.disabled) return;
          const q = +b.dataset.q;
          const n = free(q).length;
          if (q >= 2 && !(await N.confirm('Точно?', `Разобрать ${n} шт., включая ${esc(qual(q).name)}. Вернуть нельзя.`, 'Разобрать'))) return;
          close(null);
          const r = await call('inv/dismantle', { maxQ: q });
          if (r && r.n) { N.haptic('success'); N.audio.coin(); N.toast(`Разобрано ${r.n} шт. · ${shard('ti')} <b>+${r.shards} осколков</b>`, 'win'); }
        });
      },
    });
  }

  /* ---------- раздел «Инвентарь» во вкладке «Котэк» ---------- */
  let filter = 'all', sort = 'q';
  function sectionHtml() {
    return `<div id="ivLink"></div>
      <div class="iv-head"><h2 class="section-title">Инвентарь <span class="iv-count" id="ivCount"></span></h2><span class="iv-shards" id="ivShards"></span></div>
      <div class="iv-tools"><div class="seg kt-seg" id="ivSeg">${[['all', 'Все'], ['skin', 'Окрасы'], ['body', 'Одежда']].map(([k, n]) => `<button data-f="${k}" class="${k === filter ? 'on' : ''}">${n}</button>`).join('')}</div>
        <button class="icon-btn glass" id="ivSort" aria-label="Сортировка">${ic('sort')}</button>
        <button class="icon-btn glass" id="ivBulk" aria-label="Разобрать разом">${ic('trash')}</button></div>
      <div id="ivGrid"></div>`;
  }
  function bind(el) {
    el.addEventListener('click', (e) => {
      const f = e.target.closest('#ivSeg [data-f]');
      if (f) { filter = f.dataset.f; $$('#ivSeg button', el).forEach((b) => b.classList.toggle('on', b === f)); N.haptic('light'); renderGrid(el); return; }
      if (e.target.closest('#ivSort')) { sort = sort === 'q' ? 'new' : 'q'; N.toast(sort === 'q' ? 'Сначала лучшие' : 'Сначала новые'); renderGrid(el); return; }
      if (e.target.closest('#ivBulk')) { bulkSheet(); return; }
      if (e.target.closest('[data-login]')) { N.account.openAuth(); return; }
      const card = e.target.closest('[data-iv]');
      if (card) openItem(card.dataset.iv);
    });
  }
  function render(el) {
    if (!el || !$('#ivLink', el)) return;
    const link = $('#ivLink', el);
    if (!user()) {
      // у тех, кто покупал вещи в старом гардеробе без аккаунта, они перенесутся в инвентарь после регистрации
      const old = N.S.kotek && N.S.kotek.own && Object.keys(N.S.kotek.own).some((id) => item(id));
      link.innerHTML = `<div class="upg glass"><div class="em" style="--c:#4d8dff">${ndn()}</div><div class="t"><b>Нужен аккаунт</b>
        <span>${old ? 'Твои старые вещи перенесутся в инвентарь, как только войдёшь или зарегистрируешься' : 'Вещи, кейсы и НДН коины хранятся на сервере — войди, чтобы их собирать'}</span></div><button class="buy" data-login>Войти</button></div>`;
      $('#ivGrid', el).innerHTML = '';
      $('#ivShards', el).innerHTML = '';
      $('#ivCount', el).textContent = '';
      return;
    }
    link.innerHTML = `<a class="upg glass iv-golink" href="#/cases"><div class="em" style="--c:#5aa8ff">${ic('case')}</div>
      <div class="t"><b>Кейсы</b><span>${inv ? `${ndn()}${fmt(inv.coins)} НДН коинов — открой и собери наряд` : 'Новые окрасы и одежда'}</span></div>${ic('chev')}</a>`;
    renderGrid(el);
  }
  function renderGrid(el) {
    const grid = $('#ivGrid', el);
    if (!grid) return;
    if (!inv || !cat) { grid.className = ''; grid.innerHTML = '<p class="iv-none">Загружаю инвентарь…</p>'; return; }
    let list = inv.items.filter((x) => item(x.it) && (filter === 'all' || item(x.it).slot === filter));
    list = list.sort(sort === 'q' ? (a, b) => b.q - a.q || b.lvl - a.lvl || b.m - a.m : (a, b) => b.at - a.at);
    grid.className = 'iv-grid';
    grid.innerHTML = list.length ? list.map((x) => itemCard(x)).join('')
      : `<p class="iv-none">${inv.items.length ? 'Здесь пусто' : 'Пока пусто — <a href="#/cases">открой кейс</a>'}</p>`;
    $('#ivCount', el).textContent = `${inv.items.length} / ${cat.invMax}`;
    $('#ivShards', el).innerHTML = `${shard()}<b>${fmt(inv.shards || 0)}</b><span>осколков</span>`;
  }

  function init() {
    if (N.account && N.account.onChange) {
      let last = user();
      N.account.onChange(() => { const u = user(); if (u !== last) { last = u; inv = null; writeLS(INV_KEY, null); refresh(); changed(); } });
    }
    // кеш от другого аккаунта не подходит
    if (cache && cache.user !== user()) { inv = null; writeLS(INV_KEY, null); }
    refresh();
  }

  N.inv = {
    init, refresh, call, setInv, bonus, caps, worn, wornIds, fed, tapped, syncSoon, exchange, exPrice, today, equip, errText,
    ndn, shard, itemCard, statsHtml, titleHtml, openItem, sectionHtml, bind, render, num1, toastGot,
    onChange: (f) => { subs.add(f); return () => subs.delete(f); },
    item, qual, wear, user, get cat() { return cat; }, get state() { return inv; },
  };
})();
