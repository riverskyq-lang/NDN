/* Рынок: игроки продают друг другу вещи котэка за НДН коины. Показ — вкладка «Кейсы» → «Рынок», продажа —
   из карточки вещи во вкладке «Котэк». Всё решает сервер (netlify/functions/api/market.mjs): кто успел купить,
   комиссия, лимиты и доступ. Правила (комиссия 10%, 10 лотов, 7 дней, 10 покупок в день, котэк от 10-го уровня,
   аккаунт старше недели) приходят с сервера в rules. */
(() => {
  'use strict';
  const N = NDN;
  const { $, $$, esc, ic, fmt } = N;
  const I = () => N.inv;

  let data = null;            // ответ GET /api/market
  let loading = null;
  let root = null;
  const F = { slot: '', q: -1, it: '', sort: 'cheap' };     // фильтры

  /* ---------- данные ---------- */
  async function load() {
    if (loading) return loading;
    loading = (async () => {
      try {
        const r = await N.account.api('GET', 'market');
        data = r;
        if (r.me && r.me.inv) I().setInv(r.me.inv);
        if (r.me && r.me.sold && r.me.sold.length) soldToast(r.me.sold);
      } catch (e) { if (!data) data = { list: [], avg: {}, rules: null, err: true }; }
      finally { loading = null; }
      if (root) render();
      return data;
    })();
    return loading;
  }
  const rules = () => (data && data.rules) || (I().cat && I().cat.market) || { fee: 0.1, maxMine: 10, days: 7, buysPerDay: 10, minLvl: 10, minAgeDays: 7, maxPrice: 1000000 };
  const lotOf = (id) => (data && data.list.find((x) => x.id === id)) || null;
  const avgOf = (it, q) => (data && data.avg && data.avg[it + ':' + q]) || null;
  const access = () => (data && data.me && data.me.access) || null;
  const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? few : many);
  function leftText(exp) {
    const ms = exp - Date.now();
    if (ms <= 0) return 'сейчас';
    const h = Math.ceil(ms / 3600e3);
    if (h >= 48) { const d = Math.ceil(h / 24); return `через ${d} ${plural(d, 'день', 'дня', 'дней')}`; }
    return `через ${h} ${plural(h, 'час', 'часа', 'часов')}`;
  }
  function accessText(a) {
    if (!a || a.ok) return '';
    if (a.why === 'flag') return 'Модераторы проверяют твоё сохранение, рынок пока закрыт.';
    if (a.why === 'lvl') return `Рынок открывается с ${a.need} уровня котэка (сейчас ${a.lvl || 1}).`;
    return `Рынок откроется через ${a.days} ${plural(a.days, 'день', 'дня', 'дней')}: аккаунту должна быть неделя.`;
  }
  function soldToast(sold) {
    const sum = sold.reduce((t, x) => t + x.got, 0);
    N.audio.coin();
    N.toast(`Продано: ${sold.length === 1 ? `<b style="color:${I().qual(sold[0].q).color}">${esc((I().item(sold[0].it) || {}).name || '')}</b>` : `${sold.length} вещи`} · ${I().ndn('ti')}<b>+${sum}</b>`, 'win long');
  }

  /* ---------- вкладка ---------- */
  function mount(el) {
    root = el;
    el.innerHTML = `<div id="mkHead"></div>
      <div class="mk-filters">
        <div class="seg" id="mkSlot"><button data-s="" class="on">Все</button><button data-s="skin">Окрасы</button><button data-s="body">Одежда</button></div>
        <button class="icon-btn glass mk-fbtn" id="mkF" type="button" aria-label="Фильтры и порядок">${ic('filter')}<i class="mk-fbtn__n" id="mkFn" hidden></i></button>
      </div>
      <div class="mk-grid" id="mkGrid"></div>
      <div id="mkMine"></div>`;
    $('#mkSlot', el).addEventListener('click', (e) => {
      const b = e.target.closest('[data-s]');
      if (!b) return;
      F.slot = b.dataset.s; F.it = '';
      $$('#mkSlot button', el).forEach((x) => x.classList.toggle('on', x === b));
      N.haptic('light'); renderList();
    });
    $('#mkF', el).addEventListener('click', filterSheet);
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-login]')) { N.account.openAuth(); return; }
      if (e.target.closest('[data-mk-reload]')) { N.haptic('light'); load(); return; }
      if (e.target.closest('[data-mk-rules]')) { rulesSheet(); return; }
      if (e.target.closest('[data-mk-sell]')) { sellPicker(); return; }
      const l = e.target.closest('[data-lot]');
      if (l) { openLot(l.dataset.lot); return; }
      const c = e.target.closest('[data-cancel]');
      if (c) { cancel(c.dataset.cancel); }
    });
    render();
    load();
  }
  function unmount() { root = null; }

  function render() {
    if (!root || !I().cat) return;
    renderHead(); renderList(); renderMine();
  }
  function renderHead() {
    const box = $('#mkHead', root), st = I().state, a = access();
    if (!I().user()) {
      box.innerHTML = `<section class="cs-bal glass"><div class="cs-bal__row"><span class="cs-bal__ico">${I().ndn()}</span>
        <div class="cs-bal__t"><b>Рынок вещей</b><span>Покупать и продавать можно с аккаунтом</span></div></div>
        <button class="btn btn-primary block" data-login>Войти или создать аккаунт</button></section>`;
      return;
    }
    const buys = data && data.me ? data.me.buys : 0;
    box.innerHTML = `<div class="mk-line"><span>Покупок сегодня <b>${buys} из ${rules().buysPerDay}</b></span>
        <button class="icon-btn glass" data-mk-reload aria-label="Обновить">${ic('refresh')}</button></div>
      ${a && !a.ok ? `<p class="mk-warn">${esc(accessText(a))}</p>` : ''}`;
  }
  /* ---------- фильтры: редкость, вещь и порядок — в окне, на экране один ряд ---------- */
  const SORTS = [['cheap', 'Сначала дешёвые'], ['dear', 'Сначала дорогие'], ['new', 'Сначала новые'], ['lvl', 'Выше уровень'], ['q', 'Лучше качество']];
  const qChips = () => `<button data-q="-1" class="mk-q${F.q < 0 ? ' on' : ''}" type="button">Любое</button>` + I().cat.qualities.map((q, i) =>
    `<button data-q="${i}" class="mk-q${F.q === i ? ' on' : ''}" style="--q:${q.color}" type="button"><i></i>${esc(q.name)}</button>`).join('');
  const itemOpts = () => {
    const ids = [...new Set(((data && data.list) || []).map((x) => x.item.it))]
      .filter((id) => I().item(id) && (!F.slot || I().item(id).slot === F.slot))
      .sort((a, b) => I().item(a).name.localeCompare(I().item(b).name, 'ru'));
    return `<option value="">Любая вещь</option>` + ids.map((id) => `<option value="${id}"${F.it === id ? ' selected' : ''}>${esc(I().item(id).name)}</option>`).join('');
  };
  function filterSheet() {
    N.haptic('light');
    N.sheet({
      html: `<h2>Фильтры</h2>
        <div class="field-label"><span>Редкость</span></div><div class="mk-qs" id="mkQ">${qChips()}</div>
        <div class="field-label" style="margin-top:14px"><span>Вещь</span></div>
        <div class="mk-sels"><select id="mkIt" aria-label="Вещь">${itemOpts()}</select></div>
        <div class="field-label" style="margin-top:14px"><span>Порядок</span></div>
        <div class="mk-sels"><select id="mkSort" aria-label="Порядок">${SORTS.map(([k, n]) => `<option value="${k}"${F.sort === k ? ' selected' : ''}>${n}</option>`).join('')}</select></div>`,
      actions: [{ label: 'Сбросить', value: 'reset' }, { label: 'Готово', cls: 'btn-primary' }],
      onOpen(wrap) {
        $('#mkQ', wrap).addEventListener('click', (e) => {
          const b = e.target.closest('[data-q]');
          if (!b) return;
          F.q = +b.dataset.q; N.haptic('light');
          $('#mkQ', wrap).innerHTML = qChips(); renderList();
        });
        $('#mkIt', wrap).addEventListener('change', (e) => { F.it = e.target.value; renderList(); });
        $('#mkSort', wrap).addEventListener('change', (e) => { F.sort = e.target.value; renderList(); });
      },
    }).then((v) => { if (v === 'reset') { F.q = -1; F.it = ''; F.sort = 'cheap'; renderList(); } });
  }
  /** Сколько фильтров из окна включено — цифра на кнопке. */
  function renderFbadge() {
    const n = (F.q >= 0 ? 1 : 0) + (F.it ? 1 : 0) + (F.sort !== 'cheap' ? 1 : 0), b = $('#mkFn', root);
    if (b) { b.hidden = !n; b.textContent = n; }
  }
  function filtered() {
    let list = ((data && data.list) || []).filter((x) => {
      const it = I().item(x.item.it);
      return it && (!F.slot || it.slot === F.slot) && (F.q < 0 || x.item.q === F.q) && (!F.it || x.item.it === F.it);
    });
    const by = {
      cheap: (a, b) => a.price - b.price || b.at - a.at,
      dear: (a, b) => b.price - a.price || b.at - a.at,
      new: (a, b) => b.at - a.at,
      lvl: (a, b) => (b.item.lvl || 0) - (a.item.lvl || 0) || a.price - b.price,
      q: (a, b) => b.item.q - a.item.q || a.price - b.price,
    }[F.sort];
    return list.sort(by);
  }
  function lotCard(x) {
    const it = I().item(x.item.it), q = I().qual(x.item.q), w = I().wear(x.item.w);
    const th = N.kotek && N.kotek.artUrl(x.item.it, true);
    const mine = data && data.me && data.me.lots.includes(x.id);
    const avg = avgOf(x.item.it, x.item.q), cheap = !mine && avg && x.price <= avg[0] * 0.9;   // заметно дешевле средней цены продаж
    return `<button class="iv-card mk-lot" style="--q:${q.color}" data-lot="${x.id}" data-art="${x.item.it}" type="button" aria-label="${esc(it.name)}, ${esc(q.name)}, ${x.price} НДН коинов">
      <span class="iv-card__img">${th ? `<img src="${th}" alt="" decoding="async">` : ic('cat')}</span>
      ${x.item.lvl ? `<span class="iv-card__lvl">+${x.item.lvl}</span>` : ''}${mine ? '<span class="mk-lot__mine">твой</span>' : cheap ? '<span class="mk-lot__mine mk-lot__deal">ниже средней</span>' : ''}
      ${I().pips(x.item.q)}<span class="iv-card__n">${esc(it.name)}</span>
      <span class="mk-lot__w">${esc(w.name)}</span>
      <span class="mk-lot__p">${I().ndn()}${fmt(x.price)}</span>
    </button>`;
  }
  function renderList() {
    if (!root) return;
    renderFbadge();
    const g = $('#mkGrid', root);
    if (!data) { g.innerHTML = '<p class="iv-none">Загружаю рынок…</p>'; return; }
    if (data.err) { g.innerHTML = '<p class="iv-none">Рынок не загрузился. <button class="linkish" type="button" data-mk-reload>Ещё раз</button></p>'; return; }
    const list = filtered();
    g.innerHTML = list.length ? list.map(lotCard).join('')
      : `<p class="iv-none">${data.list.length ? 'Под фильтр ничего не подходит' : 'На рынке пока пусто'}</p>`;
  }
  function renderMine() {
    const box = $('#mkMine', root);
    if (!I().user() || !data || !data.me) { box.innerHTML = ''; return; }
    const mine = data.list.filter((x) => data.me.lots.includes(x.id));
    const sales = ((I().state && I().state.sales) || []).slice(0, 5);
    box.innerHTML = `<h2 class="section-title">Мои лоты · ${mine.length} из ${rules().maxMine}</h2>
      ${mine.length ? `<div class="upg-list">${mine.map((x) => {
        const it = I().item(x.item.it), q = I().qual(x.item.q);
        const th = N.kotek && N.kotek.artUrl(x.item.it, true);
        return `<div class="upg glass mk-mine"><span class="mk-mine__img" style="--q:${q.color}">${th ? `<img src="${th}" alt="" decoding="async">` : ''}</span>
          <div class="t"><b style="color:${q.color}">${esc(it.name)}${x.item.lvl ? ` +${x.item.lvl}` : ''}</b><span>${I().ndn()}${fmt(x.price)} · снимется ${leftText(x.exp)}</span></div>
          <button class="buy" data-cancel="${x.id}">Снять</button></div>`;
      }).join('')}</div>` : ''}
      ${mine.length < rules().maxMine ? `<button class="btn btn-glass block mk-sellbtn" data-mk-sell type="button">${ic('plus')} Продать вещь</button>` : ''}
      ${sales.length ? `<h2 class="section-title">Мои продажи</h2><div class="mk-sales glass">${sales.map((x) => {
        const it = I().item(x.it) || { name: '?' }, q = I().qual(x.q);
        return `<div><span style="color:${q.color}">${esc(it.name)}</span><b>${I().ndn()}+${fmt(x.got)}</b><small>${fmt(x.price)} − ${fmt(x.price - x.got)} комиссия</small></div>`;
      }).join('')}</div>` : ''}`;
  }

  /* ---------- лот ---------- */
  function openLot(id) {
    const x = lotOf(id);
    if (!x) return;
    const it = I().item(x.item.it), q = I().qual(x.item.q);
    const mine = data.me && data.me.lots.includes(id);
    const avg = avgOf(x.item.it, x.item.q);
    const a = access(), st = I().state;
    const cant = !mine && st && st.coins < x.price;
    N.haptic('light');
    N.sheet({
      html: `<div class="kt-prev iv-reveal" style="--q:${q.color}">${N.kotek.catHtml({ ...I().wornIds(), [it.slot]: x.item.it })}<i class="iv-glint"></i></div>
        ${I().titleHtml(x.item)}
        ${I().statsHtml(x.item, false)}
        <div class="mk-info">
          <div><span>Продавец</span><b>${esc(x.n)}</b></div>
          <div><span>Средняя цена</span><b>${avg ? `${I().ndn()}${fmt(avg[0])} · ${avg[1]} ${avg[1] === 1 ? 'продажа' : avg[1] < 5 ? 'продажи' : 'продаж'}` : 'таких ещё не продавали'}</b></div>
          <div><span>Лот снимется</span><b>${leftText(x.exp)}</b></div>
        </div>
        ${mine ? `<button class="btn btn-glass block" data-a="cancel">Снять с продажи</button>`
          : !I().user() ? `<button class="btn btn-primary block" data-a="login">Войти, чтобы купить</button>`
          : a && !a.ok ? `<p class="mk-warn">${esc(accessText(a))}</p>`
          : `<button class="btn btn-primary block mk-buy${cant ? ' cant' : ''}" data-a="buy">Купить за ${I().ndn()}${fmt(x.price)}</button>
             ${cant ? `<p class="mk-warn">Не хватает ${fmt(x.price - st.coins)} НДН коинов</p>` : ''}`}`,
      actions: [{ label: 'Закрыть' }],
      onOpen(wrap, close) {
        wrap.addEventListener('click', async (e) => {
          const b = e.target.closest('[data-a]');
          if (!b || b.disabled) return;
          if (b.dataset.a === 'login') { close(null); N.account.openAuth(); }
          else if (b.dataset.a === 'cancel') { close(null); cancel(id); }
          else if (b.dataset.a === 'buy') {
            b.disabled = true;
            const ok = await buy(x);
            if (ok) close(true); else b.disabled = false;
          }
        });
      },
    });
  }
  async function buy(x) {
    const st = I().state;
    if (st && st.coins < x.price) { N.haptic('error'); N.toast(`Не хватает ${fmt(x.price - st.coins)} НДН коинов`, 'lose'); return false; }
    await N.account.syncNow();                 // сервер берёт уровень котэка из облачного сохранения
    const r = await I().call('market/buy', { id: x.id });
    load();
    if (!r) return false;
    const it = I().item(x.item.it), q = I().qual(x.item.q);
    N.haptic('success'); N.audio.reveal(x.item.q);
    N.fx.burst(innerWidth / 2, innerHeight * 0.4, 90);
    N.toast(`Куплено: <b style="color:${q.color}">${esc(it.name)}</b>, уже в инвентаре`, 'win long');
    return true;
  }
  async function cancel(id) {
    const r = await I().call('market/cancel', { id });
    load();
    if (!r) return false;
    N.haptic('light');
    N.toast('Снято с продажи, вещь снова в инвентаре');
    return true;
  }

  /* ---------- продать вещь (из карточки в инвентаре) ---------- */
  function sell(x) {
    if (!I().user()) { N.account.openAuth(); return; }
    const a = access();
    if (a && !a.ok) { N.haptic('error'); N.toast(esc(accessText(a)), 'lose long'); return; }
    const it = I().item(x.it), q = I().qual(x.q), R = rules();
    if (!data) load();
    const avg = () => avgOf(x.it, x.q);
    const hints = () => {
      const v = avg();
      const base = v ? v[0] : 0;
      return base ? [Math.max(1, Math.round(base * 0.9)), base, Math.round(base * 1.2)] : [];
    };
    N.haptic('light');
    N.sheet({
      html: `<h2>Продать «${esc(it.name)}»</h2>
        <p><b style="color:${q.color}">${esc(q.name)}${x.lvl ? ' +' + x.lvl : ''}</b> · ${esc(I().wear(x.w).name)}. <span id="mkAvg">${avg() ? `Средняя цена таких ${I().ndn()}<b>${fmt(avg()[0])}</b>.` : 'Таких на рынке ещё не продавали, цену выбираешь ты.'}</span></p>
        <form id="mkSell" class="auth-form" novalidate>
          <label class="fld"><span>Цена, НДН коинов</span><input id="mkPrice" inputmode="numeric" autocomplete="off" placeholder="например, ${avg() ? avg()[0] : 50}" enterkeyhint="done"></label>
          <div class="gv-quick" id="mkHints">${hints().map((v) => `<button type="button" class="chip" data-v="${v}">${fmt(v)}</button>`).join('')}</div>
          <p class="mk-fee" id="mkFee">Комиссия ${Math.round(R.fee * 100)}% сгорает. Лот висит ${R.days} дней, потом вещь вернётся.</p>
          <button class="btn btn-primary block" type="submit" id="mkGo" disabled>Выставить</button>
        </form>`,
      actions: [{ label: 'Отмена' }],
      onOpen(wrap, close) {
        const inp = $('#mkPrice', wrap), go = $('#mkGo', wrap), fee = $('#mkFee', wrap);
        const price = () => Math.floor(Number(String(inp.value).replace(/[\s  ]/g, '')));
        const upd = () => {
          const p = price();
          const ok = p >= 1 && p <= R.maxPrice;
          go.disabled = !ok;
          go.textContent = ok ? `Выставить за ${fmt(p)}` : 'Выставить';
          fee.innerHTML = ok ? `Получишь ${I().ndn()}<b>${fmt(p - Math.floor(p * R.fee))}</b>, комиссия ${Math.round(R.fee * 100)}% сгорает. Лот висит ${R.days} дней, потом вещь вернётся.`
            : `Комиссия ${Math.round(R.fee * 100)}% сгорает. Лот висит ${R.days} дней, потом вещь вернётся.`;
        };
        inp.addEventListener('input', upd);
        $('#mkHints', wrap).addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) { inp.value = b.dataset.v; upd(); N.haptic('light'); } });
        setTimeout(() => inp.focus(), 380);
        $('#mkSell', wrap).addEventListener('submit', async (e) => {
          e.preventDefault();
          const p = price();
          if (!(p >= 1 && p <= R.maxPrice) || go.dataset.busy) return;
          go.dataset.busy = '1'; go.disabled = true;
          await N.account.syncNow();
          const r = await I().call('market/sell', { u: x.u, price: p });
          delete go.dataset.busy; upd();
          if (!r) return;
          close(true);
          N.haptic('success'); N.audio.coin();
          N.toast(`Выставлено за ${I().ndn('ti')}<b>${fmt(p)}</b>`, 'win long');
          load();
        });
      },
    });
  }

  /** «Продать вещь»: выбор из инвентаря того, что можно выставить, дальше обычное окно продажи. */
  function sellPicker() {
    if (!I().user()) { N.account.openAuth(); return; }
    const a = access();
    if (a && !a.ok) { N.haptic('error'); N.toast(esc(accessText(a)), 'lose long'); return; }
    const st = I().state, wornU = new Set(Object.values((st && st.eq) || {}));
    const ok = (x) => { const it = I().item(x.it); return it && (!it.bound || x.tr) && !x.listed && !x.lock && !wornU.has(x.u); };
    const list = ((st && st.items) || []).filter(ok).sort((p, q) => q.q - p.q || (q.lvl || 0) - (p.lvl || 0));
    N.haptic('light');
    N.sheet({
      html: `<h2>Что продаём?</h2>${list.length ? `<div class="iv-grid mk-pick">${list.map((x) => I().itemCard(x, { attr: `data-pick="${x.u}"`, plain: true })).join('')}</div>`
        : '<p>Продавать нечего: надетое, вещи под замком, эксклюзивы и награды на рынок не выставить.</p>'}`,
      actions: [{ label: 'Закрыть' }],
      onOpen(wrap, close) {
        wrap.addEventListener('click', (e) => {
          const p = e.target.closest('[data-pick]');
          if (!p) return;
          const x = list.find((i) => i.u === p.dataset.pick);
          close(null);
          if (x) setTimeout(() => sell(x), 300);
        });
      },
    });
  }
  function rulesSheet() {
    const R = rules();
    N.haptic('light');
    N.sheet({
      html: `<h2>Как устроен рынок</h2>
        <p><b>Валюта</b>: НДН коины. Цену ставит продавец, у каждой вещи видна средняя цена последних продаж.</p>
        <p><b>Комиссия ${Math.round(R.fee * 100)}%</b> с каждой продажи сгорает, чтобы НДН коины не копились бесконечно.</p>
        <p><b>Лоты.</b> До ${R.maxMine} лотов у одного игрока, каждый висит ${R.days} дней, потом вещь возвращается. Пока вещь на рынке, её нельзя надеть, прокачать или разобрать.</p>
        <p><b>Покупки.</b> До ${R.buysPerDay} в день, чтобы не было перекупщиков. Купленная вещь приходит со своим качеством, состоянием, уровнем и подстатами.</p>
        <p><b>Кто может торговать.</b> Котэк от ${R.minLvl} уровня и аккаунт старше ${R.minAgeDays} дней. Эксклюзивы за звёзды и награды за достижения не продаются.</p>`,
      actions: [{ label: 'Понятно', cls: 'btn-primary' }],
    });
  }

  // свежие данные о моих лотах нужны и карточке вещи в «Котэке»
  N.market = { mount, unmount, load, sell, cancel, lotOf, leftText, rules: rulesSheet, rerender: () => { if (root) render(); }, get data() { return data; } };
})();
