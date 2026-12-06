/* Покупки за звёзды Telegram: мультитап на время, уровень котэка, эксклюзивные вещи котэка.
   Цены и проверка оплаты — на сервере (netlify/functions/api/tg.mjs). Оплаченное лежит на сервере, пока казино его
   не заберёт (POST /api/shop/claim) — каждая покупка выдаётся ровно один раз.
   Мультитап: S.boost = { m: множитель, until: до какого времени, queue: [{ m, ms }] } — купленные подряд идут по очереди. */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  const { $, $$, esc, ic } = N;
  const TG = window.NDN_TG || { active: false, openInvoice: (u) => { window.open(u, '_blank'); return Promise.resolve('external'); }, haptic() {} };

  if (!S.boost || typeof S.boost !== 'object') S.boost = { m: 1, until: 0, queue: [] };
  if (!Array.isArray(S.boost.queue)) S.boost.queue = [];

  // запасные цены, пока не пришёл каталог с сервера (сервер всё равно считает сам)
  let cat = {
    items: { stargaze: 200, neon: 120, nenew: 100, zhmerch: 150 },
    boosts: [[5, 5, 23], [5, 10, 29], [5, 20, 38], [10, 5, 30], [10, 10, 41], [10, 20, 60], [15, 5, 38], [15, 10, 53], [15, 20, 83], [20, 5, 45], [20, 10, 68], [20, 20, 105]]
      .map(([mult, min, stars]) => ({ id: `boost_${mult}_${min}`, mult, min, stars })),
    bot: true,
  };
  let loaded = false;
  async function load() {
    if (loaded) return cat;
    try {
      const d = await N.account.api('GET', 'shop');
      if (d && d.ok) { cat = d; loaded = true; }
    } catch (e) {}
    return cat;
  }
  const itemPrice = (id) => cat.items[id] || '';

  /* ---------- мультитап ---------- */
  function boostTick() {
    const B = S.boost, t = Date.now();
    if (B.until > t || !B.queue.length) return;
    const next = B.queue.shift();
    B.m = next.m;
    B.until = t + next.ms;
    N.save();
  }
  const boostMult = () => { boostTick(); return S.boost.until > Date.now() ? S.boost.m : 1; };
  const boostLeft = () => Math.max(0, S.boost.until - Date.now());
  function addBoost(m, min) {
    boostTick();
    const ms = min * 60e3;
    // такой же множитель уже идёт — просто продлеваем, иначе ставим в очередь
    if (S.boost.until > Date.now() && S.boost.m === m) S.boost.until += ms;
    else if (S.boost.until > Date.now()) S.boost.queue.push({ m, ms });
    else { S.boost.m = m; S.boost.until = Date.now() + ms; }
  }
  const mmss = (ms) => { const s = Math.ceil(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  function boostText() {
    const left = boostLeft();
    if (!left) return '';
    const q = S.boost.queue.length;
    return `×${S.boost.m} · ещё ${mmss(left)}${q ? ` · в очереди ${q}` : ''}`;
  }

  /* ---------- покупка ---------- */
  const ERR = {
    no_bot: 'Магазин звёзд ещё не подключён',
    kotek_max: 'Котэк уже на максимальном уровне',
    no_product: 'Такого товара больше нет',
    telegram: 'Telegram не ответил, попробуй ещё раз',
  };
  let busy = false;
  async function buy(product) {
    if (busy) return;
    if (!N.account.user) {
      N.toast('Покупки за звёзды — только с аккаунтом: так они не потеряются');
      N.account.openAuth('register');
      return;
    }
    busy = true;
    N.haptic('light');
    try {
      await N.account.syncNow();                 // сервер должен знать текущий уровень котэка
      const r = await N.account.api('POST', 'shop/invoice', { product });
      const status = await TG.openInvoice(r.url);
      if (status === 'paid') {
        TG.haptic('success');
        N.toast('Оплачено ⭐ Зачисляем…', 'win');
        await claimSoon();
      } else if (status === 'external') {
        N.toast('Счёт открылся в Telegram. Оплати и вернись сюда — покупка придёт сама', 'long');
      } else if (status === 'failed') {
        N.toast('Оплата не прошла', 'lose');
      }
    } catch (e) {
      N.toast(esc(ERR[e.code] || N.account.errText(e)), 'lose long');
    } finally {
      busy = false;
    }
  }

  /* ---------- выдача оплаченного ---------- */
  let claiming = false;
  async function claim() {
    if (claiming || !N.account.user) return 0;
    claiming = true;
    try {
      // gifts: 1 — этот сайт умеет зачислять монеты от модераторов (старые версии их не забирают)
      const r = await N.account.api('POST', 'shop/claim', { gifts: 1 });
      const items = (r && r.items) || [];
      if (!items.length) return 0;
      const got = [], gifts = [];
      for (const it of items) {
        if (it.p === 'coins') { if (it.n > 0) gifts.push(it); continue; }
        let m = /^boost_(\d+)_(\d+)$/.exec(it.p);
        if (m) { addBoost(+m[1], +m[2]); got.push(`мультитап ×${m[1]} на ${m[2]} мин`); continue; }
        if (it.p === 'kotek_lvl') { if (N.kotek.starLevel()) got.push(`уровень котэка ${N.kotek.lvl}`); continue; }
        // курс обмена ×2: срок продлевает сервер (inv.mjs), здесь только показываем
        const ex = /^ex2_(\d+)$/.exec(it.p);
        if (ex) { got.push(`курс обмена ×2 на ${ex[1]} дней`); continue; }
        // батлпасс: платную линию открывает сервер (bp.mjs)
        const bp = /^bp_(\d+)$/.exec(it.p);
        if (bp) { got.push(`платный батлпасс, сезон ${bp[1]}`); continue; }
        // вещи за звёзды сервер сам кладёт в инвентарь (Легендарными) и сразу надевает
        m = /^item_([a-z]+)$/.exec(it.p);
        if (m && N.inv && N.inv.item(m[1])) got.push(N.inv.item(m[1]).name);
      }
      const sum = gifts.reduce((t, g) => t + g.n, 0);
      if (sum) N.addCoins(sum);
      N.save(true);
      N.account.syncNow();
      if (N.inv && items.some((x) => /^(item_|ex2_|bp_)/.test(x.p))) N.inv.refresh();
      N.audio.big(); N.haptic('success');
      N.fx.burst(innerWidth / 2, innerHeight * 0.4, 120);
      const giftLines = gifts.map((g) => `<p class="center"><b>+${N.fmt(g.n)}</b> монет от <b>${esc(g.by || 'модератора')}</b>${g.note ? `<br><span class="muted">«${esc(g.note)}»</span>` : ''}</p>`).join('');
      N.sheet({
        html: got.length
          ? `${N.bigIco('star', '#ffd27a')}<h2 class="center">Спасибо за поддержку!</h2>
            <p class="center">Пришло: <b>${got.map(esc).join(', ')}</b></p>${giftLines}`
          : `${N.bigIco('gift', '#ffd27a')}<h2 class="center">Тебе выдали монеты</h2>${giftLines}`,
        actions: [{ label: 'Круто', cls: 'btn-primary' }],
      });
      if (N.current === 'kotek' && N.kotek.rerender) N.kotek.rerender();
      return items.length;
    } catch (e) {
      return 0;
    } finally {
      claiming = false;
    }
  }
  // после оплаты Telegram присылает подтверждение на сервер за пару секунд — пробуем несколько раз
  async function claimSoon() {
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, i ? 1500 : 600));
      if (await claim()) return;
    }
    N.toast('Оплата прошла, покупка придёт чуть позже — при следующем входе', 'long');
  }

  /* ---------- окно мультитапа ---------- */
  async function openBoosts() {
    N.haptic('light');
    await load();
    const mults = [...new Set(cat.boosts.map((b) => b.mult))];
    const mins = [...new Set(cat.boosts.map((b) => b.min))];
    N.sheet({
      html: `${N.bigIco('star', '#ffd27a')}<h2 class="center">Мультитап за звёзды</h2>
        <p class="center">Каждый тап умножается, турбо ×5 складывается сверху. Купленные подряд бусты идут по очереди.</p>
        <p class="center c-amber" id="sbNow">${boostText()}</p>
        <div class="sb-grid">
          <span></span>${mins.map((m) => `<span class="sb-h">${m} мин</span>`).join('')}
          ${mults.map((mu) => `<span class="sb-m">×${mu}</span>${mins.map((mi) => {
            const b = cat.boosts.find((x) => x.mult === mu && x.min === mi);
            return b ? `<button class="sb-buy lg-btn" data-sb="${b.id}">${ic('starf')}${b.stars}</button>` : '<span></span>';
          }).join('')}`).join('')}
        </div>
        ${TG.active ? '' : '<p class="center sb-note">Оплата звёздами откроется в Telegram</p>'}`,
      actions: [{ label: 'Закрыть' }],
      onOpen(wrap, close) {
        wrap.addEventListener('click', (e) => {
          const b = e.target.closest('[data-sb]');
          if (!b) return;
          close(null);
          buy(b.dataset.sb);
        });
      },
    });
  }

  // вернулись из Telegram после оплаты в обычном браузере — забираем покупку
  document.addEventListener('visibilitychange', () => { if (!document.hidden && N.account.user) setTimeout(claim, 1200); });
  setTimeout(load, 2000);

  N.stars = { buy, claim, load, boostMult, boostLeft, boostText, openBoosts, itemPrice, addBoost };
})();
