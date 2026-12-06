/* Слоты 3×3, 5 линий. Логотип — WILD, фото — джекпот */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  const { $, $$, fmt, fmtX } = N;

  const SYMS = [
    { id: 'cherry', w: 9, pay: 1.5, html: '🍒' },
    { id: 'lemon', w: 8, pay: 2, html: '🍋' },
    { id: 'grape', w: 7, pay: 3, html: '🍇' },
    { id: 'bell', w: 5, pay: 5, html: '🔔' },
    { id: 'gem', w: 4, pay: 10, html: '💎' },
    { id: 'seven', w: 3, pay: 20, html: '<span class="s7">7</span>' },
    { id: 'wild', w: 1.6, pay: 50, html: '<img class="sym-img sym-wild" src="assets/img/logo.webp" alt="WILD" draggable="false">' },
    { id: 'photo', w: 1.4, pay: 250, html: '<img class="sym-img sym-photo" src="assets/img/avatar.jpg" alt="Джекпот" draggable="false">' },
  ];
  const WILD = 6, JACK = 7;
  const LINES = [[1, 1, 1], [0, 0, 0], [2, 2, 2], [0, 1, 2], [2, 1, 0]];
  const TOTAL_W = SYMS.reduce((s, x) => s + x.w, 0);
  const LOSE = ['Не в этот раз', 'Казино всегда в плюсе', 'Нью детектед', 'Почти! (нет)', 'Ещё разок?', 'Барабаны тебя не любят', 'Это была разминка'];

  function pick() {
    let r = N.rnd() * TOTAL_W;
    for (let i = 0; i < SYMS.length; i++) { r -= SYMS[i].w; if (r < 0) return i; }
    return 0;
  }
  function lineMult(t) {
    if (t.every((x) => x === JACK)) return SYMS[JACK].pay;
    if (t.every((x) => x === WILD)) return SYMS[WILD].pay;
    if (t.includes(JACK)) return 0;
    const nw = t.filter((x) => x !== WILD);
    return nw.every((x) => x === nw[0]) ? SYMS[nw[0]].pay : 0;
  }
  const cellHtml = (i) => `<div class="cell">${SYMS[i].html}</div>`;

  let root, bet, reels, cur, spinning = false, auto = false, timers = [], tickT = 0, pending = null;

  function evaluate(grid) {
    let mult = 0;
    const wins = [];
    LINES.forEach((ln, li) => {
      const m = lineMult([grid[0][ln[0]], grid[1][ln[1]], grid[2][ln[2]]]);
      if (m > 0) { mult += m; wins.push(li); }
    });
    return { mult: Math.round(mult * 100) / 100, wins };
  }

  function mount(el) {
    root = el;
    cur = [0, 1, 2].map(() => [pick(), pick(), pick()]);
    el.innerHTML = `
      ${N.head('Слоты')}
      <div class="slot-machine glass">
        <div class="reels" id="reels">
          ${[0, 1, 2].map((i) => `<div class="reel"><div class="strip">${cur[i].map(cellHtml).join('')}</div></div>`).join('')}
          <svg class="paylines" id="paylines"></svg>
        </div>
        <div class="result-line lose" id="sRes">5 линий · логотип заменяет любой символ</div>
      </div>
      <div class="play-row">
        <button class="btn btn-glass auto" id="sAuto">Авто</button>
        <button class="btn btn-primary" id="sSpin">Крутить</button>
      </div>
      <div id="sBet" style="margin-top:12px"></div>`;
    reels = $$('.reel', el);
    bet = N.betControl($('#sBet', el), 'slots', 100);
    $('#sSpin', el).addEventListener('click', () => { N.haptic('medium'); spin(); });
    $('#sAuto', el).addEventListener('click', toggleAuto);
    N.onRules(el, rulesHtml());
    sizeCells();
    addEventListener('resize', sizeCells);
  }
  function unmount() {
    auto = false;
    timers.forEach(clearTimeout); timers = [];
    clearInterval(tickT);
    removeEventListener('resize', sizeCells);
    if (pending) {
      const { mult } = evaluate(pending.grid);
      const pay = Math.floor(pending.b * mult);
      N.settle('slots', pending.b, pay, mult);
      if (pay > 0) N.toast(`Слоты докрутились без тебя: +${fmt(pay)}`, 'win');
      pending = null;
    }
    spinning = false;
    if (bet) bet.destroy();
    bet = null;
    root = null;
  }

  function cellH() { return reels[0].clientWidth; }
  function sizeCells() {
    if (!root) return;
    const h = cellH();
    $$('.cell', root).forEach((c) => (c.style.height = h + 'px'));
    $('#paylines', root).innerHTML = '';
  }

  function later(fn, ms) { const t = setTimeout(fn, ms); timers.push(t); return t; }

  function toggleAuto() {
    auto = !auto;
    N.haptic('light');
    $('#sAuto', root).classList.toggle('on', auto);
    $('#sAuto', root).textContent = auto ? 'Стоп' : 'Авто';
    if (auto && !spinning) spin();
  }
  function stopAuto() {
    if (!auto) return;
    auto = false;
    if (root) { $('#sAuto', root).classList.remove('on'); $('#sAuto', root).textContent = 'Авто'; }
  }

  function spin() {
    if (spinning || !root) return;
    const b = bet.value;
    if (!N.placeBet('slots', b)) { stopAuto(); return; }
    spinning = true;
    $('#sSpin', root).disabled = true;
    bet.disable(true);
    const res = $('#sRes', root);
    res.className = 'result-line lose';
    res.textContent = 'Крутим…';
    $('#paylines', root).innerHTML = '';

    let grid = [0, 1, 2].map(() => [pick(), pick(), pick()]);
    // удача котэка: пустой спин иногда перекручивается. Отдача слотов ≈95,5%, проигрышных спинов ≈76,4%
    if (evaluate(grid).mult === 0) {
      const p = (N.luckRtp(0.955) / 0.955 - 1) / 0.764;
      if (p > 0 && N.rnd() < p) grid = [0, 1, 2].map(() => [pick(), pick(), pick()]);
    }
    pending = { b, grid };
    const ch = cellH();
    let stopped = 0;
    reels.forEach((reel, i) => {
      const strip = $('.strip', reel);
      const fillers = Array.from({ length: 16 + i * 7 }, pick);
      const all = [...grid[i], ...fillers, ...cur[i]];
      strip.innerHTML = all.map(cellHtml).join('');
      $$('.cell', strip).forEach((c) => (c.style.height = ch + 'px'));
      strip.style.transition = 'none';
      strip.style.transform = `translate3d(0,${-(all.length - 3) * ch}px,0)`;
      void strip.offsetHeight;
      const d = 950 + i * 420;
      reel.classList.add('blur');
      strip.style.transition = `transform ${d}ms cubic-bezier(.25,.1,.25,1.04)`;
      strip.style.transform = 'translate3d(0,0,0)';
      later(() => reel.classList.remove('blur'), d - 260);
      later(() => {
        strip.style.transition = 'none';
        strip.innerHTML = grid[i].map(cellHtml).join('');
        $$('.cell', strip).forEach((c) => (c.style.height = ch + 'px'));
        strip.style.transform = 'translate3d(0,0,0)';
        N.audio.thunk();
        if (++stopped === 3) finish(b, grid);
      }, d + 40);
    });
    clearInterval(tickT);
    tickT = setInterval(() => N.audio.tick(), 85);
  }

  function finish(b, grid) {
    clearInterval(tickT);
    pending = null;
    cur = grid;
    const { mult, wins } = evaluate(grid);
    const payout = Math.floor(b * mult);
    N.settle('slots', b, payout, mult);

    const res = $('#sRes', root);
    if (payout > 0) {
      highlight(wins);
      const jackpot = wins.some((li) => LINES[li].every((r, i) => grid[i][r] === JACK));
      res.className = 'result-line win pop';
      res.innerHTML = jackpot ? `ДЖЕКПОТ! +${fmt(payout)}` : `+${fmt(payout)} · ${fmtX(mult)}`;
      if (mult < 10) { N.audio.win(); N.haptic('success'); }
      if (jackpot) N.fx.burst(innerWidth / 2, innerHeight * 0.35, 220, 1.4);
    } else {
      res.className = 'result-line lose pop';
      res.textContent = N.pick(LOSE);
    }
    spinning = false;
    $('#sSpin', root).disabled = false;
    bet.disable(false);
    if (auto) later(spin, payout > 0 ? 1500 : 700);
  }

  function highlight(wins) {
    const box = $('#reels', root), svg = $('#paylines', root);
    const W = box.clientWidth, H = box.clientHeight, ch = cellH();
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const hit = new Set();
    svg.innerHTML = wins.map((li) => {
      const pts = LINES[li].map((row, i) => {
        hit.add(i + ':' + row);
        const x = reels[i].offsetLeft + reels[i].clientWidth / 2;
        const y = row * ch + ch / 2;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      });
      return `<path d="M${pts.join(' L')}"/>`;
    }).join('');
    reels.forEach((reel, i) => $$('.cell', reel).forEach((c, row) => {
      c.classList.toggle('hit', hit.has(i + ':' + row));
      c.classList.toggle('dim', !hit.has(i + ':' + row));
    }));
  }

  function rulesHtml() {
    const s = (i, n = 3) => `<span class="s">${Array(n).fill(SYMS[i].html.replace('sym-img sym-wild', 'w').replace('sym-img sym-photo', '')).join('')}</span>`;
    return `<h2>Слоты</h2>
      <p>Три барабана, пять линий: три горизонтали и две диагонали. Выигрыши со всех линий складываются и умножаются на ставку.</p>
      <div class="paytable">
        ${[7, 6, 5, 4, 3, 2, 1, 0].map((i) => `<div>${s(i)}<b>${fmtX(SYMS[i].pay)}</b></div>`).join('')}
      </div>
      <ul class="rules">
        <li><b>Логотип — WILD</b>: заменяет любой символ, кроме фото.</li>
        <li><b>Три фото на линии</b> — джекпот ×250.</li>
        <li>Теоретическая отдача ≈ 96%. Казино всё равно в плюсе.</li>
      </ul>`;
  }

  N.view('slots', { title: 'Слоты', tab: 'lobby', mount, unmount });
})();
