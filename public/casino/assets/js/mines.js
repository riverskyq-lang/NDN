/* Минёр: 5×5, ищи алмазы, не подорвись */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  const { $, $$, fmt, fmtX } = N;
  const SIZE = 25, EDGE = 0.97;

  function multFor(k, m) {
    let x = N.luckRtp(EDGE); // удача котэка чуть поднимает множители
    for (let i = 0; i < k; i++) x *= (SIZE - i) / (SIZE - m - i);
    return Math.floor(x * 100) / 100;
  }

  let root, bet, phase = 'idle', mines = new Set(), opened = new Set(), stake = 0, count = 3, k = 0;

  function mount(el) {
    root = el;
    count = N.clamp(S.mines.count | 0 || 3, 1, 24);
    phase = 'idle'; k = 0; opened = new Set(); mines = new Set();
    el.innerHTML = `
      ${N.head('Минёр')}
      <div class="mines-grid glass" id="mGrid">
        ${Array.from({ length: SIZE }, (_, i) => `<button class="mtile" data-i="${i}" aria-label="Клетка ${i + 1}"></button>`).join('')}
      </div>
      <div class="mines-info">
        <span>Сейчас: <b id="mCur" class="num">×1.00</b></span>
        <span>Следующий: <b id="mNext" class="num"></b></span>
      </div>
      <div class="play-row"><button class="btn btn-primary block btn-col" id="mBtn"></button></div>
      <div id="mBet" style="margin-top:12px"></div>
      <div class="panel glass">
        <div class="field-label"><span>Количество мин</span><b id="mVal" class="num"></b></div>
        <input type="range" min="1" max="24" step="1" id="mRange" aria-label="Количество мин">
        <div class="bet-chips">
          ${[1, 3, 5, 10, 20].map((n) => `<button class="chip" data-m="${n}">${n}</button>`).join('')}
        </div>
      </div>`;
    bet = N.betControl($('#mBet', el), 'mines', 100, () => { if (bet && phase !== 'play') ui(); });
    const range = $('#mRange', el);
    range.value = count;
    range.addEventListener('input', () => setCount(+range.value));
    $$('[data-m]', el).forEach((b) => b.addEventListener('click', () => { N.haptic('light'); setCount(+b.dataset.m); }));
    $('#mGrid', el).addEventListener('click', (e) => {
      const b = e.target.closest('.mtile');
      if (b) open(+b.dataset.i);
    });
    $('#mBtn', el).addEventListener('click', onBtn);
    N.onRules(el, `<h2>Минёр</h2>
      <p>На поле 5×5 спрятаны мины. Открывай клетки: каждый алмаз увеличивает множитель. Попал на мину, ставка сгорает.</p>
      <ul class="rules">
        <li>Чем больше мин, тем быстрее растёт множитель.</li>
        <li><b>Забрать</b> можно после первого алмаза.</li>
        <li>Открыл все алмазы, и выигрыш забирается сам.</li>
        <li>Если уйти посреди игры, выигрыш тоже заберётся сам. Ничего не открыл, ставка вернётся.</li>
      </ul>`);
    setCount(count, true);
    ui();
  }
  function unmount() {
    if (phase === 'play') {
      if (k > 0) cashout(true);
      else N.refund('mines', stake);
    }
    phase = 'idle';
    if (bet) bet.destroy();
    bet = null;
    root = null;
  }

  function setCount(n, silent) {
    if (phase === 'play') return;
    count = N.clamp(n, 1, 24);
    S.mines.count = count;
    N.save();
    const r = $('#mRange', root);
    r.value = count;
    r.style.setProperty('--p', ((count - 1) / 23) * 100 + '%');
    $('#mVal', root).textContent = count;
    if (!silent) ui();
  }

  function onBtn() {
    if (phase === 'play') { if (k > 0) cashout(); return; }
    start();
  }
  function start() {
    const b = bet.value;
    if (!N.placeBet('mines', b)) return;
    N.haptic('medium');
    stake = b; k = 0; opened = new Set(); mines = new Set();
    while (mines.size < count) mines.add(Math.floor(N.rnd() * SIZE));
    phase = 'play';
    $$('.mtile', root).forEach((t) => { t.className = 'mtile live'; t.innerHTML = ''; t.disabled = false; });
    bet.disable(true);
    $('#mRange', root).disabled = true;
    $$('[data-m]', root).forEach((c) => (c.disabled = true));
    ui();
  }

  function open(i) {
    if (phase !== 'play') {
      if (phase === 'idle') {
        N.toast('Сначала нажми «Играть»');
        const btn = $('#mBtn', root);
        btn.classList.remove('shake'); void btn.offsetWidth; btn.classList.add('shake');
        setTimeout(() => btn.classList.remove('shake'), 400);
      }
      return;
    }
    if (opened.has(i)) return;
    const t = $(`.mtile[data-i="${i}"]`, root);
    opened.add(i);
    if (mines.has(i)) {
      t.className = 'mtile open boom';
      t.innerHTML = `<i>${N.sym('m-bomb')}</i>`;
      N.audio.boom(); N.haptic('error');
      phase = 'end';
      N.settle('mines', stake, 0, 0);
      reveal(i);
      ui();
      setTimeout(() => { if (root && phase === 'end') { phase = 'idle'; ui(); } }, 900);
      return;
    }
    k++;
    t.className = 'mtile open gem picked';
    t.innerHTML = `<i>${N.sym('m-gem')}</i>`;
    N.audio.gem(k); N.haptic('light');
    if (k >= SIZE - count) { cashout(); return; }
    ui();
  }

  function cashout(silent) {
    if (phase !== 'play' || k === 0) return;
    const m = multFor(k, count);
    const pay = Math.floor(stake * m);
    phase = 'end';
    N.settle('mines', stake, pay, m);
    if (silent) { N.toast(`Минёр: забрано ${fmtX(m)} · +${fmt(pay)}`, 'win'); return; }
    N.audio.cash(); N.haptic('success');
    N.toast(`Забрал ${fmtX(m)} · +${fmt(pay)}`, 'win');
    reveal(-1);
    ui();
    setTimeout(() => { if (root && phase === 'end') { phase = 'idle'; ui(); } }, 600);
  }

  function reveal(boom) {
    $$('.mtile', root).forEach((t) => {
      const i = +t.dataset.i;
      t.disabled = true;
      t.classList.remove('live');
      if (opened.has(i) || i === boom) return;
      t.className = 'mtile open ghost';
      t.innerHTML = mines.has(i) ? `<i>${N.sym('m-bomb')}</i>` : `<i>${N.sym('m-gem')}</i>`;
    });
  }

  function ui() {
    if (!root) return;
    const btn = $('#mBtn', root);
    const live = phase === 'play';
    const kk = live ? k : 0;
    $('#mNext', root).textContent = kk < SIZE - count ? fmtX(multFor(kk + 1, count)) : 'всё';
    $('#mCur', root).textContent = kk > 0 ? fmtX(multFor(kk, count)) : '×1.00';
    if (phase === 'play') {
      if (k > 0) {
        btn.className = 'btn btn-green block btn-col';
        btn.disabled = false;
        btn.innerHTML = `Забрать ${fmt(stake * multFor(k, count))}<span class="sub">${fmtX(multFor(k, count))} · алмазов ${k}</span>`;
      } else {
        btn.className = 'btn btn-glass block btn-col';
        btn.disabled = true;
        btn.innerHTML = `Открой клетку<span class="sub">ставка ${fmt(stake)}</span>`;
      }
    } else {
      btn.className = 'btn btn-primary block btn-col';
      btn.disabled = phase === 'end';
      btn.innerHTML = `Играть<span class="sub">${fmt(bet.value)} · мин ${count}</span>`;
      bet.disable(false);
      $('#mRange', root).disabled = false;
      $$('[data-m]', root).forEach((c) => (c.disabled = false));
      if (phase === 'idle' && !opened.size) $$('.mtile', root).forEach((t) => { t.disabled = false; });
    }
  }

  N.view('mines', { title: 'Минёр', tab: 'lobby', mount, unmount });
})();
