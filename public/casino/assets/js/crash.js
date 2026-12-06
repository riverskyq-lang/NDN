/* Краш: множитель растёт, скейт едет. Забери до того, как улетит */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  const { $, $$, fmt, fmtX } = N;

  const K = 0.12;                          // скорость роста: m(t) = e^(K·t)
  const CAP = 1000;
  const multAt = (t) => Math.exp(K * t);
  const timeFor = (m) => Math.log(m) / K;
  // P(краш ≥ x) = 0.97 / x → отдача 97% при любой стратегии
  // удача котэка поднимает отдачу (N.luckRtp), но не выше 99,5%
  function genCrash() {
    const r = N.rnd();
    const c = N.luckRtp(0.97) / (1 - r);
    return Math.max(1, Math.min(CAP, Math.floor(c * 100) / 100));
  }

  const board = new Image();
  board.src = 'assets/img/logo.webp';

  let root, bet, cv, ctx, dpr = 1, raf = 0, fallRaf = 0;
  let phase = 'idle', stake = 0, crashAt = 1, t0 = 0, cashed = false, cashMult = 0, autoAt = 0, lastM = 1, lastT = 0;
  let endTimer = 0, lastTickM = 1;

  function mount(el) {
    root = el;
    phase = 'idle';
    lastM = 1; lastT = 0;
    el.innerHTML = `
      ${N.head('Краш')}
      <div class="crash-hist" id="cHist"></div>
      <div class="crash-box glass" id="cBox">
        <canvas id="cCv"></canvas>
        <div class="crash-mult idle" id="cMult"><b>×1.00</b><span>Ставь и забирай, пока скейт не улетел</span></div>
      </div>
      <div class="play-row"><button class="btn btn-primary block btn-col" id="cBtn"></button></div>
      <div id="cBet" style="margin-top:12px"></div>
      <div class="panel glass">
        <div class="field-label"><span>Автовывод</span><span class="muted" id="cAutoHint"></span></div>
        <label class="auto-field"><span>×</span><input id="cAuto" type="text" inputmode="decimal" placeholder="выкл" autocomplete="off" enterkeyhint="done" aria-label="Автовывод"></label>
        <div class="bet-chips">
          <button class="chip" data-auto="">выкл</button>
          <button class="chip" data-auto="1.5">1.5</button>
          <button class="chip" data-auto="2">2</button>
          <button class="chip" data-auto="5">5</button>
          <button class="chip" data-auto="10">10</button>
        </div>
      </div>`;
    cv = $('#cCv', el);
    ctx = cv.getContext('2d');
    bet = N.betControl($('#cBet', el), 'crash', 100, () => { if (bet && phase === 'idle') ui(); });
    const auto = $('#cAuto', el);
    auto.value = S.crash.auto || '';
    auto.addEventListener('input', () => {
      auto.value = auto.value.replace(',', '.').replace(/[^0-9.]/g, '').slice(0, 7);
      S.crash.auto = auto.value; N.save(); autoHint();
    });
    auto.addEventListener('blur', () => {
      const v = parseFloat(auto.value);
      auto.value = v >= 1.01 ? String(Math.min(CAP, Math.round(v * 100) / 100)) : '';
      S.crash.auto = auto.value; N.save(); autoHint();
    });
    auto.addEventListener('keydown', (e) => { if (e.key === 'Enter') auto.blur(); });
    $$('[data-auto]', el).forEach((b) => b.addEventListener('click', () => {
      auto.value = b.dataset.auto; S.crash.auto = auto.value; N.save(); autoHint(); N.haptic('light');
    }));
    $('#cBtn', el).addEventListener('click', onBtn);
    N.onRules(el, `<h2>Краш</h2>
      <p>После ставки множитель начинает расти, а скейт — ехать. В любой момент можно забрать ставку × текущий множитель. Но в случайный момент скейт улетает — и всё, что не забрал, сгорает.</p>
      <ul class="rules">
        <li><b>Автовывод</b> заберёт выигрыш сам, как только множитель дойдёт до заданного.</li>
        <li>Иногда краш бывает сразу на ×1.00. Се ля ви.</li>
        <li>Шанс дожить до ×X ≈ 97% / X. Максимум — ×${CAP}.</li>
        <li>Ушёл со страницы посреди раунда — забираешь по текущему множителю.</li>
      </ul>`);
    autoHint();
    renderHist();
    resize();
    addEventListener('resize', resize);
    ui();
  }
  function unmount() {
    cancelAnimationFrame(raf); cancelAnimationFrame(fallRaf);
    clearTimeout(endTimer);
    removeEventListener('resize', resize);
    if (phase === 'run' && !cashed) {
      const m = multAt((performance.now() - t0) / 1000);
      if (autoAt && autoAt <= crashAt) cashout(autoAt, true);
      else if (m < crashAt) cashout(m, true);
      else { N.settle('crash', stake, 0, 0); pushHist(crashAt); }
      if (cashed) pushHist(crashAt);
    } else if (phase === 'run') {
      pushHist(crashAt);
    }
    phase = 'idle';
    if (bet) bet.destroy();
    bet = null;
    root = null;
  }

  function autoHint() {
    const v = parseFloat(S.crash.auto);
    $('#cAutoHint', root).textContent = v >= 1.01 ? `шанс ≈ ${Math.min(97, 97 / v).toFixed(1)}%` : 'выключен';
  }
  function parseAuto() {
    const v = parseFloat(S.crash.auto);
    return v >= 1.01 ? Math.min(CAP, Math.round(v * 100) / 100) : 0;
  }

  function resize() {
    if (!root) return;
    dpr = Math.min(3, window.devicePixelRatio || 1);
    cv.width = Math.round(cv.clientWidth * dpr);
    cv.height = Math.round(cv.clientHeight * dpr);
    draw(lastT, lastM, phase === 'end' && !cashed ? 'crashed' : '');
  }

  function onBtn() {
    if (phase === 'idle') start();
    else if (phase === 'run' && !cashed) {
      const m = multAt((performance.now() - t0) / 1000);
      if (m < crashAt) cashout(m);
    }
  }

  function start() {
    const b = bet.value;
    if (!N.placeBet('crash', b)) return;
    N.haptic('medium');
    stake = b; crashAt = genCrash(); autoAt = parseAuto();
    cashed = false; cashMult = 0; phase = 'run'; lastTickM = 1;
    cancelAnimationFrame(fallRaf);
    t0 = performance.now();
    bet.disable(true);
    $('#cAuto', root).disabled = true;
    ui();
    loop();
  }

  function loop() {
    if (!root || phase !== 'run') return;
    const t = (performance.now() - t0) / 1000;
    let m = multAt(t);
    if (!cashed && autoAt && autoAt <= crashAt && m >= autoAt) cashout(autoAt);
    if (m >= crashAt) { crash(); return; }
    lastM = m; lastT = t;
    if (m - lastTickM >= (m < 2 ? 0.1 : m < 5 ? 0.25 : 1)) { lastTickM = m; N.audio.tick(); }
    draw(t, m, '');
    setMult(m);
    if (!cashed) $('#cBtn', root).innerHTML = `Забрать ${fmt(stake * m)}<span class="sub">${fmtX(m)}</span>`;
    raf = requestAnimationFrame(loop);
  }

  function cashout(m, silent) {
    if (cashed || phase !== 'run') return;
    m = Math.max(1, Math.floor(m * 100) / 100);
    cashed = true; cashMult = m;
    const pay = Math.floor(stake * m);
    N.settle('crash', stake, pay, m);
    if (silent) { N.toast(`Ты ушёл и забрал ${fmtX(m)} · +${fmt(pay)}`, 'win'); return; }
    N.audio.cash(); N.haptic('success');
    N.toast(`Забрал ${fmtX(m)} · +${fmt(pay)}`, 'win');
    ui();
  }

  function crash() {
    phase = 'end';
    lastM = crashAt; lastT = timeFor(crashAt);
    pushHist(crashAt);
    if (!cashed) {
      N.settle('crash', stake, 0, 0);
      N.audio.boom(); N.haptic('error');
    } else {
      N.audio.thunk();
    }
    const box = $('#cBox', root);
    box.classList.remove('flash'); void box.offsetWidth; box.classList.add('flash');
    setMult(crashAt);
    fall();
    ui();
    endTimer = setTimeout(() => {
      if (!root) return;
      phase = 'idle';
      ui();
    }, 1400);
  }

  function setMult(m) {
    const el = $('#cMult', root);
    el.querySelector('b').textContent = fmtX(m);
  }

  function ui() {
    if (!root) return;
    const btn = $('#cBtn', root), mEl = $('#cMult', root), sub = mEl.querySelector('span');
    mEl.className = 'crash-mult ' + (phase === 'idle' ? 'idle' : phase === 'end' ? (cashed ? 'cashed' : 'crashed') : cashed ? 'cashed' : '');
    if (phase === 'idle') {
      btn.className = 'btn btn-primary block btn-col';
      btn.disabled = false;
      btn.innerHTML = `Ставка<span class="sub">${fmt(bet.value)}</span>`;
      bet.disable(false);
      $('#cAuto', root).disabled = false;
      if (lastM <= 1.0001) { setMult(1); sub.textContent = 'Ставь и забирай, пока скейт не улетел'; draw(0, 1, ''); }
      else sub.textContent = 'Следующий раунд — по кнопке';
    } else if (phase === 'run') {
      sub.textContent = cashed ? `Забрано ${fmtX(cashMult)} · +${fmt(stake * cashMult)}` : autoAt ? `Автовывод на ${fmtX(autoAt)}` : 'Жми «Забрать» вовремя';
      if (cashed) {
        btn.className = 'btn btn-glass block btn-col';
        btn.disabled = true;
        btn.innerHTML = `Забрано ${fmtX(cashMult)}<span class="sub">+${fmt(stake * cashMult)}</span>`;
      } else {
        btn.className = 'btn btn-green block btn-col';
        btn.disabled = false;
      }
    } else {
      sub.textContent = cashed ? `Ты успел на ${fmtX(cashMult)}` : 'Улетел без тебя';
      btn.className = 'btn btn-glass block btn-col';
      btn.disabled = true;
      btn.innerHTML = `Краш на ${fmtX(crashAt)}<span class="sub">новый раунд…</span>`;
    }
  }

  function pushHist(m) {
    S.crash.history.unshift(m);
    if (S.crash.history.length > 30) S.crash.history.length = 30;
    N.save();
    renderHist(true);
  }
  function renderHist(fresh) {
    if (!root) return;
    const h = S.crash.history;
    $('#cHist', root).innerHTML = h.length
      ? h.map((m, i) => `<span class="${m >= 10 ? 'o' : m >= 2 ? 'g' : ''} ${fresh && i === 0 ? 'new' : ''}">${fmtX(m)}</span>`).join('')
      : '<span>Истории пока нет</span>';
  }

  /* ---------- canvas ---------- */
  function niceStep(range) {
    const raw = range / 4;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / p;
    return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p;
  }
  function draw(t, m, state, fallK = 0) {
    if (!ctx) return;
    const w = cv.width / dpr, h = cv.height / dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const pad = { l: 36, r: 46, t: 34, b: 26 };
    const tMax = Math.max(7, t * 1.18);
    const mMax = Math.max(1.6, 1 + (m - 1) * 1.3);
    const X = (tt) => pad.l + (tt / tMax) * (w - pad.l - pad.r);
    const Y = (mm) => h - pad.b - ((mm - 1) / (mMax - 1)) * (h - pad.t - pad.b);

    // сетка
    const step = niceStep(mMax - 1);
    ctx.font = '600 11px -apple-system, system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let v = 1; v <= mMax + 1e-9; v += step) {
      const y = Y(v);
      ctx.strokeStyle = 'rgba(255,255,255,.06)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r + 8, y); ctx.stroke();
      ctx.fillStyle = 'rgba(235,235,245,.35)';
      ctx.fillText('×' + (Math.round(v * 100) / 100), w - 6, y);
    }
    ctx.strokeStyle = 'rgba(255,255,255,.12)';
    ctx.beginPath(); ctx.moveTo(pad.l, h - pad.b); ctx.lineTo(w - pad.r + 8, h - pad.b); ctx.stroke();

    // кривая
    const crashed = state === 'crashed';
    const n = 80;
    const pts = [];
    for (let i = 0; i <= n; i++) { const tt = (t * i) / n; pts.push([X(tt), Y(multAt(tt))]); }
    if (t > 0) {
      const grad = ctx.createLinearGradient(pad.l, 0, X(t), 0);
      if (crashed) { grad.addColorStop(0, 'rgba(255,69,58,.4)'); grad.addColorStop(1, '#ff453a'); }
      else { grad.addColorStop(0, 'rgba(255,210,122,.5)'); grad.addColorStop(1, cashed ? '#32d74b' : '#ffb340'); }
      // заливка
      ctx.beginPath();
      ctx.moveTo(pts[0][0], h - pad.b);
      pts.forEach(([x, y]) => ctx.lineTo(x, y));
      ctx.lineTo(pts[n][0], h - pad.b);
      ctx.closePath();
      const fill = ctx.createLinearGradient(0, pad.t, 0, h - pad.b);
      fill.addColorStop(0, crashed ? 'rgba(255,69,58,.22)' : cashed ? 'rgba(50,215,75,.2)' : 'rgba(255,179,64,.22)');
      fill.addColorStop(1, 'rgba(255,179,64,0)');
      ctx.fillStyle = fill;
      ctx.fill();
      // линия
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.strokeStyle = grad;
      ctx.lineWidth = 3.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = crashed ? 'rgba(255,69,58,.8)' : 'rgba(255,179,64,.8)';
      ctx.shadowBlur = 14;
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    // скейт на конце кривой
    const hx = X(t), hy = Y(m);
    const dt = 0.05;
    const ang = t > 0 ? Math.atan2(Y(multAt(t + dt)) - Y(multAt(t)), X(t + dt) - X(t)) : 0;
    if (board.complete && board.naturalWidth) {
      const bw = Math.min(64, w * 0.17), bh = bw * (board.naturalHeight / board.naturalWidth);
      ctx.save();
      ctx.translate(hx, hy + fallK * h * 0.9);
      ctx.rotate(ang + fallK * 2.4);
      ctx.globalAlpha = 1 - fallK;
      ctx.shadowColor = 'rgba(0,0,0,.6)';
      ctx.shadowBlur = 10;
      ctx.drawImage(board, -bw * 0.5, -bh * 0.92, bw, bh);
      ctx.restore();
    }
    if (t > 0 && !crashed) {
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(hx, hy, 3.5, 0, 7); ctx.fill();
    }
  }
  function fall() {
    const s = performance.now();
    const frame = () => {
      if (!root) return;
      const k = Math.min(1, (performance.now() - s) / 700);
      draw(lastT, lastM, cashed ? '' : 'crashed', cashed ? 0 : k * k);
      if (k < 1) fallRaf = requestAnimationFrame(frame);
    };
    frame();
  }
  board.onload = () => { if (root && phase === 'idle') draw(lastT, lastM, ''); };

  N.view('crash', { title: 'Краш', tab: 'lobby', mount, unmount });
})();
