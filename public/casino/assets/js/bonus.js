/* Халява: колесо (страница «Колесо» в лобби казино, #/wheel) с «Мама, дай денег» и промокоды (карточка в профиле).
   Отдельной вкладки «Бонусы» больше нет — на её месте «Кейсы». */
(() => {
  'use strict';
  const N = NDN, S = N.S, B = S.bonus;
  const { $, fmt, short, coin } = N;

  const WHEEL_CD = 3 * 3600e3;
  const MOM_CD = 10 * 60e3, MOM_MIN = 100, MOM_SUM = 1000;

  const SEG = [
    { v: 100, w: 16 }, { v: 1000, w: 6 }, { v: 50, w: 16 }, { v: 500, w: 9 },
    { v: 150, w: 14 }, { v: 5000, w: 1.5 }, { v: 75, w: 15 }, { v: 2500, w: 3 },
    { v: 200, w: 12 }, { v: 777, w: 6 }, { v: 125, w: 14 }, { v: 10000, w: 0.5 },
  ];
  const STEP = 360 / SEG.length;

  // код: [монеты, подпись, общий ключ для синонимов — активируется один раз на всю группу]
  const CODES = {
    'НЕДЛЯНЬЮ': [5000, 'Ты точно не нью'],
    'НЬЮ': [1, 'Ну ты и нью… держи монетку'],
    'ХОМЯК': [2222, 'Это не та тапалка, но ладно'],
    'МАМА': [500, 'Мама одобряет'],
    'ВИНО': [777, 'За удачу!'],
    'ОЛЕ': [3000, '¡Olé!'],
    'OLE': [3000, '¡Olé!', 'ОЛЕ'],
    'СКЕЙТ': [1500, 'Kickflip в бюджет'],
    'ЖАНЭЛКА': [1488, 'Полина вами гордится'],
    'МУЗЫ': [1488, 'Полина вами гордится', 'ЖАНЭЛКА'],
    'ДК': [3333, 'Виталия вами гордится'],
    'DK': [3333, 'Виталия вами гордится', 'ДК'],
  };
  // «КАЗИНО» не дарит, а забирает, и срабатывает сколько угодно раз
  const TAX_CODE = 'КАЗИНО', TAX = 1500;

  let root, timer = 0, spinning = false, pendingPrize = 0, tickRaf = 0, endT = 0;

  function wheelSVG(rot = 0) {
    const rad = (d) => (d * Math.PI) / 180;
    let paths = '', labels = '';
    SEG.forEach((s, i) => {
      const a0 = rad(-90 - STEP / 2), a1 = rad(-90 + STEP / 2);
      const x0 = 100 + 100 * Math.cos(a0), y0 = 100 + 100 * Math.sin(a0);
      const x1 = 100 + 100 * Math.cos(a1), y1 = 100 + 100 * Math.sin(a1);
      const big = s.v >= 2500;
      const fill = big ? 'url(#wg-gold)' : i % 2 ? 'url(#wg-a)' : 'url(#wg-b)';
      paths += `<path transform="rotate(${i * STEP} 100 100)" d="M100,100 L${x0.toFixed(2)},${y0.toFixed(2)} A100,100 0 0 1 ${x1.toFixed(2)},${y1.toFixed(2)} Z" fill="${fill}" stroke="rgba(255,255,255,.14)" stroke-width=".6"/>`;
      labels += `<text x="100" y="37" transform="rotate(${i * STEP} 100 100) rotate(-90 100 37)" text-anchor="middle" dominant-baseline="central" font-size="${s.v >= 10000 ? 13 : 14}" font-weight="800" fill="${big ? '#2a1400' : '#fff'}" font-family="-apple-system, system-ui, sans-serif">${fmt(s.v)}</text>`;
    });
    return `<svg viewBox="0 0 200 200" aria-hidden="true" style="transform:rotate(${rot}deg)">
      <defs>
        <linearGradient id="wg-a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a2a33"/><stop offset="1" stop-color="#18181f"/></linearGradient>
        <linearGradient id="wg-b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a3a46"/><stop offset="1" stop-color="#23232c"/></linearGradient>
        <linearGradient id="wg-gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe39a"/><stop offset="1" stop-color="#ff9d2e"/></linearGradient>
      </defs>
      ${paths}${labels}
      <circle cx="100" cy="100" r="99" fill="none" stroke="rgba(255,255,255,.22)" stroke-width="1.2"/>
    </svg>`;
  }

  function mount(el) {
    root = el;
    spinning = false;
    el.innerHTML = `
      ${N.head('Колесо')}
      <div class="wheel-wrap glass">
        <div class="wheel-box">
          <div class="wheel-pin"></div>
          <div class="wheel" id="wWheel">${wheelSVG(B.wheelRot)}</div>
          <div class="wheel-hub glass"><img src="assets/img/logo.webp" alt="" decoding="async"></div>
        </div>
        <button class="btn btn-amber block btn-col" id="wBtn"></button>
      </div>
      <div class="bonus-card glass">
        ${N.ico('cash', '#32d74b', 'em')}
        <div class="t"><b>Мама, дай денег</b><span id="momS"></span></div>
        <button class="btn btn-sm btn-glass" id="momBtn">Попросить</button>
      </div>
      <p class="footnote">Промокоды — в профиле.</p>`;
    $('#wBtn', el).addEventListener('click', spin);
    $('#momBtn', el).addEventListener('click', mom);
    N.onRules(el, `<h2>Халява</h2><p><b>Колесо</b> можно крутить бесплатно раз в 3 часа.</p>
      <p><b>Мама</b> переводит ${fmt(MOM_SUM)}, если на счету меньше ${MOM_MIN}, — не чаще раза в 10 минут.</p>`);
    ui();
    timer = setInterval(ui, 1000);
  }
  function unmount() {
    clearInterval(timer);
    clearTimeout(endT);
    cancelAnimationFrame(tickRaf);
    if (pendingPrize) { award(pendingPrize, true); pendingPrize = 0; }
    spinning = false;
    root = null;
  }

  function ui() {
    if (!root) return;
    const t = Date.now();
    const wb = $('#wBtn', root);
    if (spinning) { wb.disabled = true; wb.innerHTML = 'Крутится…<span class="sub">барабанная дробь</span>'; }
    else if (t < B.wheelReady) { wb.disabled = true; wb.innerHTML = `Следующий спин через<span class="sub num">${N.clock(B.wheelReady - t)}</span>`; }
    else { wb.disabled = false; wb.innerHTML = 'Крутить колесо<span class="sub">бесплатно раз в 3 часа</span>'; }

    const ms = $('#momS', root), mb = $('#momBtn', root);
    if (t < B.momReady) { ms.textContent = `Мама занята. Через ${N.clock(B.momReady - t)}`; mb.disabled = true; }
    else if (S.balance >= MOM_MIN) { ms.textContent = `Работает, только когда на счету меньше ${MOM_MIN}`; mb.disabled = true; }
    else { ms.textContent = `+${fmt(MOM_SUM)}, если совсем на нуле`; mb.disabled = false; }
  }

  function pickSeg() {
    const tot = SEG.reduce((s, x) => s + x.w, 0);
    let r = N.rnd() * tot;
    for (let i = 0; i < SEG.length; i++) { r -= SEG[i].w; if (r < 0) return i; }
    return 0;
  }

  function spin() {
    if (spinning || Date.now() < B.wheelReady) return;
    spinning = true;
    N.haptic('medium');
    const i = pickSeg();
    pendingPrize = SEG[i].v;
    B.wheelReady = Date.now() + WHEEL_CD;
    if (N.bp) N.bp.track('wheel');
    const base = Math.ceil(B.wheelRot / 360) * 360;
    const target = base + 360 * 6 + ((360 - i * STEP) % 360) + (N.rnd() - 0.5) * STEP * 0.6;
    B.wheelRot = target;
    N.save();
    const wheel = $('#wWheel svg', root);
    wheel.style.transform = `rotate(${target}deg)`;
    ui();
    // тики на каждой границе сектора
    let lastSeg = null;
    const tick = () => {
      if (!root) return;
      const m = getComputedStyle(wheel).transform;
      if (m && m !== 'none') {
        const v = m.match(/matrix\(([^)]+)\)/);
        if (v) {
          const [a, b] = v[1].split(',').map(parseFloat);
          const ang = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
          const s = Math.floor((ang + STEP / 2) / STEP);
          if (lastSeg !== null && s !== lastSeg) N.audio.tick();
          lastSeg = s;
        }
      }
      if (spinning) tickRaf = requestAnimationFrame(tick);
    };
    tickRaf = requestAnimationFrame(tick);
    let done = false;
    const finish = () => {
      if (done || !root) return;
      done = true;
      spinning = false;
      cancelAnimationFrame(tickRaf);
      const v = pendingPrize;
      pendingPrize = 0;
      award(v);
      ui();
    };
    wheel.addEventListener('transitionend', finish, { once: true });
    endT = setTimeout(finish, 5600);
  }

  function award(v, silent) {
    N.addCoins(v);
    if (silent) { N.toast(`Колесо: +${fmt(v)}`, 'win'); return; }
    N.toast(`Колесо подарило <b>+${fmt(v)}</b>`, 'win');
    N.fx.burst(innerWidth / 2, innerHeight * 0.4, v >= 2500 ? 160 : 70);
    N.audio[v >= 2500 ? 'big' : 'win']();
    N.haptic('success');
  }

  function mom() {
    const t = Date.now();
    if (t < B.momReady || S.balance >= MOM_MIN) return;
    B.momReady = t + MOM_CD;
    N.addCoins(MOM_SUM);
    N.audio.coin(); N.haptic('success');
    N.sheet({
      html: `${N.bigIco('cash', '#32d74b')}<h2 class="center">Мама перевела ${fmt(MOM_SUM)}</h2><p class="center">«Только не трать на слоты». <br>(Потратишь.)</p>`,
      actions: [{ label: 'Спасибо, мам', cls: 'btn-primary' }],
    });
    ui();
  }

  /* промокод — карточка в профиле (app.js вставляет promoHtml и вызывает bindPromo) */
  const promoHtml = () => `<div class="bonus-card glass promo-card">
      <div class="promo-card__h">${N.ico('ticket', '#ff6b9a', 'em')}
        <div class="t"><b>Промокод</b><span>Подсказка: название казино, слитно</span></div></div>
      <form class="promo-row" id="pcForm" autocomplete="off">
        <input class="text-input" id="pcIn" placeholder="Введи код" autocapitalize="characters" autocorrect="off" spellcheck="false" enterkeyhint="go" maxlength="20" aria-label="Промокод">
        <button class="btn btn-primary btn-sm" style="height:48px" type="submit">OK</button>
      </form>
    </div>`;
  function bindPromo(el) {
    const f = $('#pcForm', el);
    if (f) f.addEventListener('submit', (e) => { e.preventDefault(); redeem($('#pcIn', el)); });
  }
  function redeem(inp) {
    const code = inp.value.toUpperCase().replace(/Ё/g, 'Е').replace(/[^A-ZА-Я0-9]/g, '');
    if (!code) return;
    inp.blur();
    if (code === TAX_CODE) {
      N.audio.lose(); N.haptic('error');
      if (S.balance < TAX) { N.toast('Нищеброд', 'lose'); return; }
      N.addCoins(-TAX);
      inp.value = '';
      N.toast(`Владик вами гордится: <b>−${fmt(TAX)}</b>`, 'lose');
      return;
    }
    const c = CODES[code];
    const key = (c && c[2]) || code;
    if (!c) { N.haptic('error'); N.toast('Такого кода нет. Подумай ещё', 'lose'); return; }
    if (B.codes.includes(key)) { N.haptic('error'); N.toast('Этот код уже активирован', 'lose'); return; }
    B.codes.push(key);
    N.addCoins(c[0]);
    inp.value = '';
    N.toast(`${c[1]}: <b>+${fmt(c[0])}</b>`, 'win');
    N.fx.burst(innerWidth / 2, innerHeight * 0.5, 60);
    N.audio.coin(); N.haptic('success');
  }

  const wheelView = { title: 'Колесо', tab: 'lobby', mount, unmount };
  N.view('wheel', wheelView);
  N.view('bonus', wheelView);          // старые ссылки #/bonus ведут на колесо
  N.promo = { html: promoHtml, bind: bindPromo };
})();
