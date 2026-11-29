/* Дайс: выбери порог, больше или меньше — и бросай */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  const { $, $$, fmt, fmtX } = N;
  const EDGE = 99; // множитель = 99 / шанс

  let root, bet, target = 50, mode = 'under', rolling = false, shownRoll = null, animRaf = 0, pending = null;

  const chance = () => (mode === 'under' ? target : 100 - target);
  const mult = () => Math.floor((EDGE / chance()) * 10000) / 10000;

  function mount(el) {
    root = el;
    target = N.clamp(S.dice.target | 0 || 50, 2, 98);
    mode = S.dice.mode === 'over' ? 'over' : 'under';
    rolling = false;
    el.innerHTML = `
      ${N.head('Дайс')}
      <div class="dice-box glass">
        <div class="dice-roll num" id="dRoll">${shownRoll === null ? '50.00' : shownRoll.toFixed(2)}</div>
        <div class="muted" id="dHint" style="margin-top:6px;font-size:14px;font-weight:600"></div>
        <div class="dice-track">
          <div class="dice-marker num" id="dMark">0</div>
          <div class="dice-bar" id="dBar"></div>
          <input type="range" min="2" max="98" step="1" id="dRange" aria-label="Порог">
        </div>
        <div class="dice-scale"><span>0</span><span>25</span><span>50</span><span>75</span><span>100</span></div>
        <div class="seg" id="dMode" style="margin-top:16px">
          <button data-v="under">Меньше</button>
          <button data-v="over">Больше</button>
        </div>
        <div class="dice-stats">
          <div><span>Множитель</span><b id="dMult"></b></div>
          <div><span>Шанс</span><b id="dChance"></b></div>
          <div><span>Выигрыш</span><b id="dWin"></b></div>
        </div>
      </div>
      <div class="play-row"><button class="btn btn-primary block btn-col" id="dBtn"></button></div>
      <div id="dBet" style="margin-top:12px"></div>`;
    bet = N.betControl($('#dBet', el), 'dice', 100, () => { if (bet) ui(); });
    const range = $('#dRange', el);
    range.value = target;
    range.addEventListener('input', () => {
      target = +range.value; S.dice.target = target; N.save();
      if (target % 5 === 0) N.haptic('light');
      ui();
    });
    $('#dMode', el).addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]');
      if (!b || rolling) return;
      mode = b.dataset.v; S.dice.mode = mode; N.save(); N.haptic('light'); ui();
    });
    $('#dBtn', el).addEventListener('click', roll);
    N.onRules(el, `<h2>Дайс</h2>
      <p>Выпадает случайное число от 0.00 до 99.99. Выбираешь порог и направление: «меньше» или «больше». Угадал — получаешь ставку × множитель.</p>
      <ul class="rules">
        <li>Множитель = 99 / шанс. Шанс 50% → ×1.98, шанс 10% → ×9.9.</li>
        <li>Двигай ползунок, чтобы выбрать порог от 2 до 98.</li>
      </ul>`);
    ui();
  }
  function unmount() {
    cancelAnimationFrame(animRaf);
    if (pending) { N.settle('dice', pending.b, pending.pay, pending.m); shownRoll = pending.r; pending = null; }
    rolling = false;
    if (bet) bet.destroy();
    bet = null;
    root = null;
  }

  function ui() {
    if (!root) return;
    const green = 'rgba(50,215,75,.85)', red = 'rgba(255,69,58,.55)';
    const bar = $('#dBar', root);
    bar.style.setProperty('--p', target + '%');
    bar.style.setProperty('--l', mode === 'under' ? green : red);
    bar.style.setProperty('--r', mode === 'under' ? red : green);
    $$('#dMode button', root).forEach((b) => b.classList.toggle('on', b.dataset.v === mode));
    $('#dMult', root).textContent = fmtX(mult());
    $('#dChance', root).textContent = chance() + '%';
    $('#dWin', root).textContent = N.short(Math.floor(bet.value * mult()));
    $('#dHint', root).textContent = mode === 'under' ? `Нужно меньше ${target}` : `Нужно больше ${target}`;
    const btn = $('#dBtn', root);
    btn.innerHTML = `Бросить<span class="sub">${fmt(bet.value)} → ${fmt(Math.floor(bet.value * mult()))}</span>`;
    btn.disabled = rolling;
  }

  function roll() {
    if (rolling || !root) return;
    const b = bet.value;
    if (!N.placeBet('dice', b)) return;
    N.haptic('medium');
    rolling = true;
    ui();
    const r = Math.floor(N.rnd() * 10000) / 100;
    // удача котэка чуть расширяет выигрышную зону: отдача EDGE% → до 99,5%
    const k = N.luckRtp(EDGE / 100) / (EDGE / 100);
    const win = mode === 'under' ? r < target * k : r > 100 - (100 - target) * k;
    const m = mult();
    pending = { b, r, m: win ? m : 0, pay: win ? Math.floor(b * m) : 0 };
    const el = $('#dRoll', root), mark = $('#dMark', root);
    el.classList.remove('win', 'lose');
    const from = shownRoll === null ? 50 : shownRoll;
    const t0 = performance.now(), d = 420;
    mark.style.opacity = '1';
    mark.style.left = r + '%';
    mark.textContent = r.toFixed(2);
    const step = (t) => {
      const k = Math.min(1, (t - t0) / d), e = 1 - Math.pow(1 - k, 3);
      const v = from + (r - from) * e;
      el.textContent = v.toFixed(2);
      if (k < 1) { animRaf = requestAnimationFrame(step); return; }
      shownRoll = r;
      el.classList.add(win ? 'win' : 'lose');
      const pay = pending.pay;
      pending = null;
      N.settle('dice', b, pay, win ? m : 0);
      if (win && m < 10) { N.audio.win(); N.haptic('success'); }
      else if (!win) { N.audio.lose(); }
      rolling = false;
      ui();
    };
    N.audio.tick();
    animRaf = requestAnimationFrame(step);
  }

  N.view('dice', { title: 'Дайс', tab: 'lobby', mount, unmount });
})();
