/* Европейская рулетка: одно зеро, 37 чисел. Ставки — фишками на поле: числа, цвет, чёт/нечет, половины, дюжины, колонки.
   Преимущество казино 2,7% (1/37); удача котэка чуть увеличивает выплаты (N.luckRtp). */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  const { $, $$, fmt, short } = N;

  const ORDER = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
  const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
  const STEP = 360 / 37;
  const BASE_RTP = 36 / 37;
  const colorOf = (n) => (n === 0 ? 'green' : RED.has(n) ? 'red' : 'black');
  // поле ставок: ключ → [название, выплата вместе со ставкой, проверка]
  const FIELDS = {
    red: ['Красное', 2, (n) => RED.has(n)], black: ['Чёрное', 2, (n) => n > 0 && !RED.has(n)],
    even: ['Чёт', 2, (n) => n > 0 && n % 2 === 0], odd: ['Нечет', 2, (n) => n % 2 === 1],
    low: ['1–18', 2, (n) => n >= 1 && n <= 18], high: ['19–36', 2, (n) => n >= 19],
    d1: ['1–12', 3, (n) => n >= 1 && n <= 12], d2: ['13–24', 3, (n) => n >= 13 && n <= 24], d3: ['25–36', 3, (n) => n >= 25],
    c1: ['2 к 1', 3, (n) => n > 0 && n % 3 === 1], c2: ['2 к 1', 3, (n) => n > 0 && n % 3 === 2], c3: ['2 к 1', 3, (n) => n > 0 && n % 3 === 0],
  };
  for (let n = 0; n <= 36; n++) FIELDS['n' + n] = [String(n), 36, (x) => x === n];

  if (!S.roulette || typeof S.roulette !== 'object') S.roulette = { hist: [], last: null };
  if (!Array.isArray(S.roulette.hist)) S.roulette.hist = [];

  let root = null, bet = null, chips = {}, undo = [], spinning = false, raf = 0, wheelA = 0, pending = null;
  const total = () => Object.values(chips).reduce((a, b) => a + b, 0);

  function wheelSvg() {
    const R1 = 93, R2 = 64, cx = 100, cy = 100;
    const pt = (r, a) => [cx + r * Math.sin((a * Math.PI) / 180), cy - r * Math.cos((a * Math.PI) / 180)];
    const wedges = ORDER.map((n, i) => {
      const a0 = i * STEP - STEP / 2, a1 = a0 + STEP;
      const [x0, y0] = pt(R1, a0), [x1, y1] = pt(R1, a1), [x2, y2] = pt(R2, a1), [x3, y3] = pt(R2, a0);
      const [tx, ty] = pt(83, i * STEP);
      const fill = n === 0 ? '#1f9d55' : RED.has(n) ? '#d63c3c' : '#16161a';
      return `<path d="M${x0} ${y0}A${R1} ${R1} 0 0 1 ${x1} ${y1}L${x2} ${y2}A${R2} ${R2} 0 0 0 ${x3} ${y3}Z" fill="${fill}" stroke="#c9a54a" stroke-width=".6"/>
        <text x="${tx}" y="${ty}" transform="rotate(${i * STEP} ${tx} ${ty})" text-anchor="middle" dominant-baseline="central" font-size="7.4" font-weight="700" fill="#fff">${n}</text>`;
    }).join('');
    const spokes = Array.from({ length: 8 }, (_, i) => { const [x, y] = pt(46, i * 45); return `<line x1="100" y1="100" x2="${x}" y2="${y}" stroke="#d9b45a" stroke-width="2.2" stroke-linecap="round"/>`; }).join('');
    return `<svg viewBox="0 0 200 200" class="rl-svg" aria-hidden="true">
      <defs><radialGradient id="rlHub" cx="50%" cy="42%" r="60%"><stop offset="0" stop-color="#7a5a22"/><stop offset="1" stop-color="#2b1d09"/></radialGradient>
        <radialGradient id="rlBowl" cx="50%" cy="50%" r="50%"><stop offset=".62" stop-color="#3b2711"/><stop offset="1" stop-color="#1a1108"/></radialGradient></defs>
      <circle cx="100" cy="100" r="99" fill="url(#rlBowl)" stroke="#c9a54a" stroke-width="1.2"/>
      <g id="rlWheel">${wedges}
        <circle cx="100" cy="100" r="${R2}" fill="url(#rlHub)" stroke="#c9a54a" stroke-width="1"/>
        <circle cx="100" cy="100" r="48" fill="none" stroke="rgba(217,180,90,.35)" stroke-width="1"/>
        ${spokes}<circle cx="100" cy="100" r="9" fill="#e6c36a"/><circle cx="100" cy="100" r="4" fill="#8a6421"/></g>
      <g id="rlBall"><circle cx="100" cy="14" r="4.2" fill="#fff" stroke="rgba(0,0,0,.25)" stroke-width=".6"/></g>
      <path d="M100 2 l-5 -1 5 9 5 -9z" fill="#ffd27a" stroke="#8a6421" stroke-width=".6"/>
    </svg>`;
  }
  function boardHtml() {
    const cell = (k, extra = '') => `<button class="rl-f ${extra}" data-f="${k}"><span>${FIELDS[k][0]}</span><i class="rl-chip" hidden></i></button>`;
    let rows = '';
    for (let r = 0; r < 12; r++) {
      rows += [1, 2, 3].map((c) => { const n = r * 3 + c; return cell('n' + n, 'rl-n ' + colorOf(n)); }).join('');
    }
    return `<div class="rl-board">
      ${cell('n0', 'rl-n green rl-zero')}
      <div class="rl-nums">${rows}</div>
      <div class="rl-row3">${cell('c1')}${cell('c2')}${cell('c3')}</div>
      <div class="rl-row3">${cell('d1')}${cell('d2')}${cell('d3')}</div>
      <div class="rl-row2">${cell('low')}${cell('even')}${cell('odd')}${cell('high')}</div>
      <div class="rl-row2 rl-colors">${cell('red', 'red')}${cell('black', 'black')}</div>
    </div>`;
  }

  function mount(el) {
    root = el;
    chips = {}; undo = []; spinning = false;
    el.innerHTML = `${N.head('Рулетка')}
      <div class="rl-top glass">
        <div class="rl-wheel" id="rlW">${wheelSvg()}</div>
        <div class="rl-res"><b id="rlNum" class="num">—</b><span id="rlMsg">Сделай ставку</span></div>
        <div class="rl-hist" id="rlHist"></div>
      </div>
      <div class="play-row rl-actions">
        <button class="btn btn-glass" id="rlUndo">Отменить</button>
        <button class="btn btn-glass" id="rlClear">Очистить</button>
        <button class="btn btn-glass" id="rlRepeat">Повторить</button>
      </div>
      <div class="play-row"><button class="btn btn-primary block btn-col" id="rlSpin"></button></div>
      <div id="rlBet" style="margin-top:12px"></div>
      <h2 class="section-title">Поле</h2>
      ${boardHtml()}`;
    bet = N.betControl($('#rlBet', el), 'roulette', 100, () => { if (bet) ui(); });
    $('.field-label span', $('#rlBet', el)).textContent = 'Фишка';
    $('.rl-board', el).addEventListener('click', (e) => {
      const f = e.target.closest('[data-f]');
      if (!f || spinning) return;
      place(f.dataset.f);
    });
    $('#rlUndo', el).addEventListener('click', () => { if (spinning) return; const u = undo.pop(); if (!u) return; chips[u.k] -= u.v; if (chips[u.k] <= 0) delete chips[u.k]; N.haptic('light'); ui(); });
    $('#rlClear', el).addEventListener('click', () => { if (spinning) return; chips = {}; undo = []; N.haptic('light'); ui(); });
    $('#rlRepeat', el).addEventListener('click', () => {
      if (spinning || !S.roulette.last) return;
      chips = { ...S.roulette.last }; undo = Object.entries(chips).map(([k, v]) => ({ k, v }));
      N.haptic('light'); N.audio.click(); ui();
    });
    $('#rlSpin', el).addEventListener('click', spin);
    N.onRules(el, `<h2>Европейская рулетка</h2>
      <p>37 чисел: от 1 до 36 и одно зеро. Выбери номинал фишки и нажимай на поле — фишки складываются. Потом «Крутить».</p>
      <ul class="rules">
        <li><b>Число</b> — выплата ×36 (35 к 1).</li>
        <li><b>Дюжина</b> (1–12, 13–24, 25–36) и <b>колонка</b> («2 к 1») — ×3.</li>
        <li><b>Красное/чёрное, чёт/нечет, 1–18/19–36</b> — ×2. Зеро их не выигрывает.</li>
        <li>«Повторить» ставит фишки прошлого раунда, «Отменить» убирает последнюю фишку.</li>
        <li>Преимущество казино — 2,7%. Сытый котэк с удачей чуть увеличивает выплаты.</li>
      </ul>`);
    setWheel(wheelA);
    renderHist();
    ui();
  }
  function unmount() {
    cancelAnimationFrame(raf);
    if (pending) { finish(pending, true); pending = null; }
    spinning = false;
    if (bet) bet.destroy();
    bet = null; root = null;
  }

  function place(k) {
    const v = bet.value;
    if (total() + v > S.balance) { N.haptic('error'); N.toast(`На счету ${short(S.balance)} — больше не поставить`, 'lose'); return; }
    chips[k] = (chips[k] || 0) + v;
    undo.push({ k, v });
    N.haptic('light'); N.audio.click();
    ui();
  }
  function ui() {
    if (!root) return;
    $$('.rl-f', root).forEach((b) => {
      const v = chips[b.dataset.f] || 0;
      const c = $('.rl-chip', b);
      c.hidden = !v;
      if (v) c.textContent = short(v);
      b.classList.toggle('has', !!v);
    });
    const t = total();
    const btn = $('#rlSpin', root);
    btn.innerHTML = spinning ? 'Крутится…' : t ? `Крутить<span class="sub">ставка ${fmt(t)}</span>` : 'Поставь фишки на поле';
    btn.disabled = spinning || !t;
    $('#rlUndo', root).disabled = spinning || !undo.length;
    $('#rlClear', root).disabled = spinning || !t;
    $('#rlRepeat', root).disabled = spinning || !S.roulette.last;
  }
  function setWheel(a) { const w = $('#rlWheel', root); if (w) w.setAttribute('transform', `rotate(${a} 100 100)`); }
  function setBall(a, r) {
    const b = $('#rlBall', root);
    if (b) b.setAttribute('transform', `rotate(${a} 100 100) translate(0 ${86 - r})`);
  }
  function renderHist() {
    const h = $('#rlHist', root);
    if (h) h.innerHTML = S.roulette.hist.slice(0, 14).map((n) => `<i class="${colorOf(n)}">${n}</i>`).join('');
  }

  function spin() {
    if (spinning || !root) return;
    const t = total();
    if (!t) return;
    if (!N.placeBet('roulette', t)) return;
    spinning = true;
    S.roulette.last = { ...chips };
    N.save();
    const win = Math.floor(N.rnd() * 37);
    const idx = ORDER.indexOf(win);
    const bets = { ...chips };
    const pf = N.luckRtp(BASE_RTP) / BASE_RTP;            // удача котэка
    let pay = 0;
    for (const [k, v] of Object.entries(bets)) if (FIELDS[k][2](win)) pay += v * FIELDS[k][1];
    pay = Math.floor(pay * pf);
    pending = { win, t, pay, bets };
    ui();
    $('#rlMsg', root).textContent = 'Ставки сделаны, ставок больше нет';
    $('#rlNum', root).textContent = '…';
    $('#rlNum', root).className = 'num';
    N.haptic('medium'); N.audio.whoosh && N.audio.whoosh();
    // колесо по часовой, шарик против — и шарик останавливается сверху, где окажется выпавшее число
    const w0 = wheelA, wEnd = w0 + 720 + (((-idx * STEP - w0) % 360) + 360) % 360;
    const b0 = Math.random() * 360, bEnd = b0 - 1440 - b0;
    const T = 4600, t0 = performance.now();
    let lastTick = 0;
    const easeW = (x) => 1 - Math.pow(1 - x, 3), easeB = (x) => 1 - Math.pow(1 - x, 4);
    const step = (now) => {
      const x = Math.min(1, (now - t0) / T);
      wheelA = w0 + (wEnd - w0) * easeW(x);
      setWheel(wheelA);
      const ba = b0 + (bEnd - b0) * easeB(x);
      // шарик катится по бортику, к концу скатывается к числам и подпрыгивает
      const drop = x < 0.72 ? 0 : Math.min(1, (x - 0.72) / 0.2);
      const bounce = x > 0.9 ? Math.abs(Math.sin((x - 0.9) * 60)) * (1 - x) * 18 : 0;
      setBall(ba, 86 - 14 * drop + bounce * 0.4);
      const tickEvery = 40 + 400 * easeB(x);
      if (now - lastTick > tickEvery && x < 0.95) { lastTick = now; N.audio.tick && N.audio.tick(); }
      if (x < 1) { raf = requestAnimationFrame(step); return; }
      // шарик в кармане выпавшего числа (наверху); дальше он едет вместе с колесом
      wheelA = ((wheelA % 360) + 360) % 360;
      setWheel(wheelA);
      setBall(0, 72);
      const p = pending; pending = null;
      finish(p, false);
    };
    raf = requestAnimationFrame(step);
  }
  function finish(p, silent) {
    N.settle('roulette', p.t, p.pay, p.t ? p.pay / p.t : 0);
    S.roulette.hist.unshift(p.win);
    if (S.roulette.hist.length > 30) S.roulette.hist.length = 30;
    N.save();
    spinning = false;
    if (silent || !root) return;
    const num = $('#rlNum', root);
    num.textContent = p.win;
    num.className = 'num ' + colorOf(p.win);
    const net = p.pay - p.t;
    $('#rlMsg', root).innerHTML = p.pay ? `Выигрыш <b class="c-green">+${fmt(p.pay)}</b>${net < 0 ? ` (ставка ${fmt(p.t)})` : ''}` : `Мимо · −${fmt(p.t)}`;
    // подсветить выигравшие поля
    $$('.rl-f', root).forEach((b) => b.classList.toggle('won', FIELDS[b.dataset.f][2](p.win) && !!p.bets[b.dataset.f]));
    setTimeout(() => { if (root) $$('.rl-f.won', root).forEach((b) => b.classList.remove('won')); }, 2600);
    if (p.pay > p.t) { N.audio.win(); N.haptic('success'); N.fx.burst(innerWidth / 2, innerHeight * 0.3, p.pay / p.t >= 10 ? 120 : 50); }
    else if (!p.pay) { N.audio.lose(); N.haptic('error'); }
    chips = {}; undo = [];
    renderHist();
    ui();
  }

  N.view('roulette', { title: 'Рулетка', tab: 'lobby', mount, unmount });
})();
