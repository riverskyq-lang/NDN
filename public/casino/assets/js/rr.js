/* Русская рулетка: барабан на 6 гнёзд, патронов от 1 до 5. Крутишь барабан и жмёшь на курок: пусто — множитель растёт,
   можно забрать в любой момент. Барабан между выстрелами не крутится, поэтому шанс меняется с каждым щелчком.
   Множитель = отдача × 1 / вероятность пережить n щелчков; отдача 97% (удача котэка чуть поднимает). */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  const { $, $$, fmt, fmtX } = N;
  const EDGE = 0.97;

  if (!S.rr || typeof S.rr !== 'object') S.rr = { bullets: 1 };

  const C = (n, k) => { if (k < 0 || k > n) return 0; let r = 1; for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1); return r; };
  /** Множитель после n пережитых щелчков при k патронах. */
  const multFor = (k, n) => (n <= 0 ? 0 : Math.floor(N.luckRtp(EDGE) * (C(6, n) / C(6 - k, n)) * 100) / 100);

  let root = null, bet = null, phase = 'idle', k = 1, loaded = [], pos = 0, n = 0, stake = 0, cylA = 0, raf = 0, busy = false;

  function cylSvg() {
    const holes = Array.from({ length: 6 }, (_, i) => {
      const a = (i * 60 * Math.PI) / 180, x = 100 + 52 * Math.sin(a), y = 100 - 52 * Math.cos(a);
      return `<g class="rr-ch" data-i="${i}"><circle cx="${x}" cy="${y}" r="21" class="rr-hole"/>
        <circle cx="${x}" cy="${y}" r="15" class="rr-bullet"/><circle cx="${x}" cy="${y}" r="6" class="rr-primer"/></g>`;
    }).join('');
    const flutes = Array.from({ length: 6 }, (_, i) => {
      const a = ((i * 60 + 30) * Math.PI) / 180, x = 100 + 86 * Math.sin(a), y = 100 - 86 * Math.cos(a);
      return `<circle cx="${x}" cy="${y}" r="13" class="rr-flute"/>`;
    }).join('');
    return `<svg viewBox="0 0 200 200" class="rr-svg" aria-hidden="true">
      <defs><radialGradient id="rrSteel" cx="45%" cy="38%" r="70%"><stop offset="0" stop-color="#8d939c"/><stop offset=".55" stop-color="#4a4f57"/><stop offset="1" stop-color="#23262b"/></radialGradient></defs>
      <g id="rrCyl"><circle cx="100" cy="100" r="92" fill="url(#rrSteel)" stroke="#16181b" stroke-width="2"/>${flutes}${holes}
        <circle cx="100" cy="100" r="15" fill="#2a2d32" stroke="#6b7079" stroke-width="2"/><circle cx="100" cy="100" r="5" fill="#9aa0a8"/></g>
      <path d="M100 4 l-9 -4 h18z" fill="#ffd27a"/>
    </svg>`;
  }

  function mount(el) {
    root = el;
    k = Math.min(5, Math.max(1, S.rr.bullets | 0 || 1));
    phase = 'idle'; loaded = []; n = 0; pos = 0; busy = false;
    el.innerHTML = `${N.head('Русская рулетка')}
      <div class="rr-stage glass" id="rrStage">
        <div class="rr-cyl" id="rrW">${cylSvg()}</div>
        <div class="rr-bang" id="rrBang" hidden>БАХ!</div>
        <div class="rr-stats">
          <div><span>Сейчас</span><b id="rrCur" class="num">×1.00</b></div>
          <div><span>Следующий щелчок</span><b id="rrNext" class="num"></b></div>
          <div><span>Шанс пережить</span><b id="rrChance" class="num"></b></div>
        </div>
      </div>
      <div class="play-row rr-btns"><button class="btn btn-primary block btn-col" id="rrMain"></button><button class="btn btn-glass btn-col" id="rrCash" hidden></button></div>
      <div id="rrBet" style="margin-top:12px"></div>
      <div class="panel glass">
        <div class="field-label"><span>Патронов в барабане</span><b id="rrK" class="num"></b></div>
        <div class="bet-chips" id="rrKs">${[1, 2, 3, 4, 5].map((x) => `<button class="chip" data-k="${x}">${x}</button>`).join('')}</div>
      </div>`;
    bet = N.betControl($('#rrBet', el), 'rr', 100, () => { if (bet && phase === 'idle') ui(); });
    $('#rrKs', el).addEventListener('click', (e) => {
      const b = e.target.closest('[data-k]');
      if (!b || phase !== 'idle') return;
      k = +b.dataset.k; S.rr.bullets = k; N.save(); N.haptic('light'); ui();
    });
    $('#rrMain', el).addEventListener('click', main);
    $('#rrCash', el).addEventListener('click', () => cashout(false));
    N.onRules(el, `<h2>Русская рулетка</h2>
      <p>В барабане 6 гнёзд. Выбери, сколько патронов зарядить, сделай ставку и крути барабан. Потом жми на курок.</p>
      <ul class="rules">
        <li><b>Щелчок</b> (пусто): множитель растёт, можно забрать выигрыш или рискнуть ещё.</li>
        <li><b>Выстрел</b>: ставка сгорает.</li>
        <li>Барабан между щелчками не крутится: с каждым пустым гнездом шанс следующего выстрела растёт.</li>
        <li>Чем больше патронов, тем выше множители. Если остались только заряженные гнёзда, выигрыш забирается сам.</li>
        <li>Отдача 97%. Если уйти посреди раунда, выигрыш заберётся сам, а без щелчков ставка вернётся.</li>
      </ul>`);
    paint();
    ui();
  }
  function unmount() {
    cancelAnimationFrame(raf);
    if (phase === 'play') { if (n > 0) cashout(true); else N.refund('rr', stake); }
    phase = 'idle';
    if (bet) bet.destroy();
    bet = null; root = null;
  }

  function paint(reveal) {
    if (!root) return;
    $$('.rr-ch', root).forEach((g) => {
      const i = +g.dataset.i;
      const fired = phase !== 'idle' && ((i - pos0 + 6) % 6) < n;
      g.classList.toggle('fired', fired);
      g.classList.toggle('loaded', !!reveal && loaded[i]);
    });
  }
  let pos0 = 0;
  function setCyl(a) { const g = $('#rrCyl', root); if (g) g.setAttribute('transform', `rotate(${a} 100 100)`); }

  function ui() {
    if (!root) return;
    const main = $('#rrMain', root), cash = $('#rrCash', root);
    $('#rrK', root).textContent = k;
    $$('#rrKs .chip', root).forEach((b) => { b.classList.toggle('on', +b.dataset.k === k); b.disabled = phase !== 'idle'; });
    const left = 6 - n;                      // гнёзд впереди (с текущим)
    const safe = 6 - k - n;                  // пустых впереди
    $('#rrCur', root).textContent = n ? fmtX(multFor(k, n)) : '×1.00';
    $('#rrNext', root).textContent = safe > 0 ? fmtX(multFor(k, n + 1)) : 'всё';
    $('#rrChance', root).textContent = safe > 0 ? Math.round((safe / left) * 100) + '%' : '0%';
    if (phase === 'idle') {
      main.innerHTML = `Крутить барабан<span class="sub">ставка ${fmt(bet.value)} · первый щелчок ${fmtX(multFor(k, 1))}</span>`;
      main.disabled = busy;
      cash.hidden = true;
    } else {
      main.innerHTML = `Нажать на курок<span class="sub">${safe > 0 ? `шанс ${Math.round((safe / left) * 100)}% на ${fmtX(multFor(k, n + 1))}` : ''}</span>`;
      main.disabled = busy || safe <= 0;
      cash.hidden = !n;
      cash.innerHTML = n ? `Забрать<span class="sub">${fmt(Math.floor(stake * multFor(k, n)))}</span>` : '';
      cash.disabled = busy;
    }
  }

  function main() {
    if (busy || !root) return;
    if (phase === 'idle') start(); else pull();
  }
  function start() {
    const b = bet.value;
    if (!N.placeBet('rr', b)) return;
    stake = b;
    // заряжаем k случайных гнёзд
    const idx = [0, 1, 2, 3, 4, 5].sort(() => N.rnd() - 0.5);
    loaded = Array(6).fill(false);
    for (let i = 0; i < k; i++) loaded[idx[i]] = true;
    pos = Math.floor(N.rnd() * 6); pos0 = pos; n = 0;
    phase = 'play'; busy = true;
    $('#rrStage', root).classList.remove('dead', 'alive');
    paint();
    ui();
    N.haptic('medium'); N.audio.whoosh && N.audio.whoosh();
    // барабан крутится и останавливается текущим гнездом под бойком (сверху)
    const a0 = cylA, aEnd = a0 + 1080 + ((((-pos * 60) - a0) % 360) + 360) % 360;
    const T = 1500, t0 = performance.now();
    let last = 0;
    const step = (now) => {
      const x = Math.min(1, (now - t0) / T), e = 1 - Math.pow(1 - x, 3);
      cylA = a0 + (aEnd - a0) * e;
      setCyl(cylA);
      if (now - last > 60 + 300 * e && x < 0.96) { last = now; N.audio.tick && N.audio.tick(); }
      if (x < 1) { raf = requestAnimationFrame(step); return; }
      cylA = ((cylA % 360) + 360) % 360; setCyl(cylA);
      busy = false; ui();
    };
    raf = requestAnimationFrame(step);
  }
  function pull() {
    if (phase !== 'play') return;
    busy = true; ui();
    const stage = $('#rrStage', root);
    if (loaded[pos]) {
      // выстрел
      phase = 'idle';
      N.settle('rr', stake, 0, 0);
      stage.classList.add('dead');
      const bang = $('#rrBang', root); bang.hidden = false;
      bang.classList.remove('go'); void bang.offsetWidth; bang.classList.add('go');
      N.haptic('error'); N.audio.lose();
      paint(true);
      setTimeout(() => { if (!root) return; bang.hidden = true; busy = false; n = 0; ui(); }, 1300);
      return;
    }
    // щелчок: гнездо пустое, барабан проворачивается к следующему
    n++;
    if (n === 3 && N.bp) N.bp.track('rr3');
    N.audio.click(); N.haptic('light');
    stage.classList.remove('alive'); void stage.offsetWidth; stage.classList.add('alive');
    paint();
    if (6 - k - n <= 0) { setTimeout(() => cashout(false), 450); return; }   // впереди только патроны
    const a0 = cylA, aEnd = a0 - 60, t0 = performance.now();
    pos = (pos + 1) % 6;
    const step = (now) => {
      const x = Math.min(1, (now - t0) / 260), e = 1 - Math.pow(1 - x, 3);
      cylA = a0 + (aEnd - a0) * e; setCyl(cylA);
      if (x < 1) { raf = requestAnimationFrame(step); return; }
      busy = false; ui();
    };
    raf = requestAnimationFrame(step);
  }
  function cashout(silent) {
    if (phase !== 'play' || !n) return;
    const m = multFor(k, n), pay = Math.floor(stake * m);
    phase = 'idle';
    N.settle('rr', stake, pay, m);
    if (!silent && root) {
      paint(true);
      N.audio.win(); N.haptic('success');
      N.fx.burst(innerWidth / 2, innerHeight * 0.35, m >= 10 ? 120 : 60);
      N.toast(`Забрал ${fmtX(m)} · <b>+${fmt(pay)}</b>`, 'win');
      busy = false; n = 0;
      setTimeout(() => { if (root && phase === 'idle') paint(); }, 1400);
      ui();
    }
  }

  N.view('rr', { title: 'Русская рулетка', tab: 'lobby', mount, unmount });
})();
