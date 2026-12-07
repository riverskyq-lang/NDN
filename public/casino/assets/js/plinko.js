/* Плинко: шарик прыгает по колышкам и падает в лунку с множителем */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  const { $, $$, fmt, fmtX } = N;

  // отдача ≈ 99% во всех режимах
  const TABLE = {
    8: {
      low: [5.6, 2.1, 1.1, 1, 0.5, 1, 1.1, 2.1, 5.6],
      medium: [13, 3, 1.3, 0.7, 0.4, 0.7, 1.3, 3, 13],
      high: [29, 4, 1.5, 0.3, 0.2, 0.3, 1.5, 4, 29],
    },
    12: {
      low: [10, 3, 1.6, 1.4, 1.1, 1, 0.5, 1, 1.1, 1.4, 1.6, 3, 10],
      medium: [33, 11, 4, 2, 1.1, 0.6, 0.3, 0.6, 1.1, 2, 4, 11, 33],
      high: [170, 24, 8.1, 2, 0.7, 0.2, 0.2, 0.2, 0.7, 2, 8.1, 24, 170],
    },
    16: {
      low: [16, 9, 2, 1.4, 1.4, 1.2, 1.1, 1, 0.5, 1, 1.1, 1.2, 1.4, 1.4, 2, 9, 16],
      medium: [110, 41, 10, 5, 3, 1.5, 1, 0.5, 0.3, 0.5, 1, 1.5, 3, 5, 10, 41, 110],
      high: [1000, 130, 26, 9, 4, 2, 0.2, 0.2, 0.2, 0.2, 0.2, 2, 4, 9, 26, 130, 1000],
    },
  };
  // вероятность переброса проигрышного шарика, чтобы отдача стала N.luckRtp(база)
  function luckReroll(rows, risk) {
    const m = TABLE[rows][risk];
    let c = 1, e0 = 0;
    const P = m.map((_, i) => { if (i) c = (c * (rows - i + 1)) / i; return c / Math.pow(2, rows); });
    m.forEach((x, i) => (e0 += P[i] * x));
    const target = N.luckRtp(e0);
    if (target <= e0) return 0;
    let d = 0;
    m.forEach((x, i) => { if (x < 1) d += P[i] * (e0 - x); });
    return d > 0 ? Math.min(1, (target - e0) / d) : 0;
  }
  const RISKS = [['low', 'Низкий'], ['medium', 'Средний'], ['high', 'Высокий']];
  const SEG = 118; // мс на ряд
  const MAX_BALLS = 25;

  let root, bet, cv, ctx, dpr = 1, L = null, raf = 0, rows = 12, risk = 'medium';
  let balls = [], pegFlash = new Map(), bucketHit = new Map(), last = [], lastPeg = 0;

  function mount(el) {
    root = el;
    rows = [8, 12, 16].includes(S.plinko.rows) ? S.plinko.rows : 12;
    risk = TABLE[rows][S.plinko.risk] ? S.plinko.risk : 'medium';
    balls = []; pegFlash = new Map(); bucketHit = new Map(); last = [];
    el.innerHTML = `
      ${N.head('Плинко')}
      <div class="plinko-box glass">
        <canvas id="pCv"></canvas>
        <div class="plinko-last" id="pLast"></div>
      </div>
      <div class="play-row"><button class="btn btn-primary block btn-col" id="pBtn"></button></div>
      <div id="pBet" style="margin-top:12px"></div>
      <div class="panel glass">
        <div class="field-label"><span>Риск</span></div>
        <div class="seg" id="pRisk">${RISKS.map(([k, n]) => `<button data-v="${k}">${n}</button>`).join('')}</div>
        <div class="field-label" style="margin-top:14px"><span>Ряды</span></div>
        <div class="seg" id="pRows">${[8, 12, 16].map((n) => `<button data-v="${n}">${n}</button>`).join('')}</div>
      </div>`;
    cv = $('#pCv', el);
    ctx = cv.getContext('2d');
    bet = N.betControl($('#pBet', el), 'plinko', 100, () => { if (bet) btnText(); });
    $('#pBtn', el).addEventListener('click', drop);
    $('#pRisk', el).addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]');
      if (!b || b.disabled || balls.length) return;
      risk = b.dataset.v; S.plinko.risk = risk; N.save(); N.haptic('light'); opts(); draw();
    });
    $('#pRows', el).addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]');
      if (!b || b.disabled || balls.length) return;
      rows = +b.dataset.v; S.plinko.rows = rows; N.save(); N.haptic('light'); opts(); layout();
    });
    N.onRules(el, `<h2>Плинко</h2>
      <p>Шарик падает сверху и на каждом колышке отскакивает влево или вправо с шансом 50/50. Лунка внизу определяет множитель.</p>
      <ul class="rules">
        <li><b>Риск</b> меняет таблицу: чем выше риск, тем жирнее края и беднее центр.</li>
        <li><b>Ряды</b>: чем больше рядов, тем реже края, но выше множители (до ×1000 на 16 рядах при высоком риске).</li>
        <li>Можно бросать много шаров подряд. Отдача ≈ 99%.</li>
      </ul>`);
    opts();
    btnText();
    layout();
    addEventListener('resize', layout);
  }
  function unmount() {
    cancelAnimationFrame(raf); raf = 0;
    removeEventListener('resize', layout);
    // долетевшие «в фоне» шары засчитываем сразу — их путь уже определён
    balls.forEach((b) => N.settle('plinko', b.bet, Math.floor(b.bet * b.mult), b.mult));
    balls = [];
    if (bet) bet.destroy();
    bet = null;
    root = null;
  }

  function btnText() {
    $('#pBtn', root).innerHTML = `Бросить шар<span class="sub">${fmt(bet.value)}</span>`;
  }
  function opts() {
    const busy = balls.length > 0;
    $$('#pRisk button', root).forEach((b) => { b.classList.toggle('on', b.dataset.v === risk); b.disabled = busy && b.dataset.v !== risk; });
    $$('#pRows button', root).forEach((b) => { b.classList.toggle('on', +b.dataset.v === rows); b.disabled = busy && +b.dataset.v !== rows; });
  }

  function layout() {
    if (!root) return;
    const W = cv.clientWidth || cv.parentElement.clientWidth - 16;
    const s = W / (rows + 2.2);
    const vs = s * 0.88;
    const top = s * 0.95;
    const pegR = Math.max(1.8, s * 0.1);
    const ballR = Math.max(3.5, s * 0.22);
    const lastY = top + (rows - 1) * vs;
    const bucketY = lastY + s * 0.62;
    const bucketH = Math.max(20, s * 0.8);
    const H = Math.ceil(bucketY + bucketH + 4);
    L = { W, H, s, vs, top, pegR, ballR, bucketY, bucketH, x0: W / 2 };
    dpr = Math.min(3, window.devicePixelRatio || 1);
    cv.style.height = H + 'px';
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    draw();
  }
  const pegX = (r, j) => L.x0 + (j - (r + 2) / 2) * L.s;
  const pegY = (r) => L.top + r * L.vs;
  const bucketX = (i) => L.x0 + (i - rows / 2) * L.s;
  const restY = (r) => pegY(r) - L.pegR - L.ballR * 0.92;

  function bucketRGBA(i, a = 1) {
    const d = Math.abs(i - rows / 2) / (rows / 2);
    const c0 = [255, 214, 130], c1 = [255, 69, 58];
    const c = c0.map((v, k) => Math.round(v + (c1[k] - v) * d));
    const alpha = (0.16 + 0.74 * Math.pow(d, 1.25)) * a;
    return `rgba(${c[0]},${c[1]},${c[2]},${alpha.toFixed(3)})`;
  }

  function drop() {
    if (!root) return;
    if (balls.length >= MAX_BALLS) { N.toast('Притормози: максимум 25 шаров в полёте'); return; }
    const b = bet.value;
    if (!N.placeBet('plinko', b)) return;
    N.haptic('light');
    const path = () => { const a = [0]; for (let r = 0; r < rows; r++) a.push(a[r] + (N.rnd() < 0.5 ? 0 : 1)); return a; };
    let ks = path();
    // удача котэка: шарик из лунки с множителем меньше ×1 иногда бросается заново (отдача — до 99,5%)
    const pr = luckReroll(rows, risk);
    if (pr > 0 && TABLE[rows][risk][ks[rows]] < 1 && N.rnd() < pr) ks = path();
    const k = ks[rows];
    balls.push({ ks, k, bet: b, mult: TABLE[rows][risk][k], t0: performance.now(), seg: -1, jitter: (N.rnd() - 0.5) * L.s * 0.3 });
    opts();
    if (!raf) raf = requestAnimationFrame(loop);
  }

  function ballPos(b, t) {
    const p = (t - b.t0) / SEG;
    const seg = Math.floor(p), f = p - seg;
    const xAt = (r) => L.x0 + (b.ks[r] - r / 2) * L.s;
    if (p < 1) {
      const y0 = -L.ballR, y1 = restY(0), q = Math.max(0, p);
      return { x: L.x0 + b.jitter * (1 - q), y: y0 + (y1 - y0) * q * q };
    }
    const ra = seg - 1;
    const xa = xAt(ra), ya = restY(ra);
    const xb = xAt(seg);
    const yb = seg < rows ? restY(seg) : L.bucketY + L.bucketH * 0.3;
    const v = L.vs * 0.75;
    return { x: xa + (xb - xa) * f, y: ya - v * f + (yb - ya + v) * f * f };
  }

  function loop() {
    raf = 0;
    if (!root) return;
    const t = performance.now();
    for (const b of balls) {
      const p = (t - b.t0) / SEG;
      const seg = Math.floor(p);
      if (seg !== b.seg) {
        for (let sgm = Math.max(1, b.seg + 1); sgm <= Math.min(seg, rows); sgm++) {
          const r = sgm - 1;
          pegFlash.set(r + ':' + (b.ks[r] + 1), t);
        }
        if (seg >= 1 && seg <= rows && t - lastPeg > 35) { lastPeg = t; N.audio.peg(); }
        b.seg = seg;
      }
      if (p >= rows + 1) land(b, t);
    }
    balls = balls.filter((b) => !b.landed);
    draw(t);
    let flashing = false;
    for (const v of pegFlash.values()) if (t - v < 260) { flashing = true; break; }
    for (const v of bucketHit.values()) if (t - v < 400) { flashing = true; break; }
    if (balls.length || flashing) raf = requestAnimationFrame(loop);
    else { pegFlash.clear(); opts(); }
  }

  function land(b, t) {
    b.landed = true;
    bucketHit.set(b.k, t);
    const pay = Math.floor(b.bet * b.mult);
    N.settle('plinko', b.bet, pay, b.mult);
    if (b.mult >= 1 && b.mult < 10) N.audio.coin();
    else if (b.mult < 1) N.audio.thunk();
    last.unshift(b);
    if (last.length > 6) last.length = 6;
    $('#pLast', root).innerHTML = last.map((x) => `<span style="background:${bucketRGBA(x.k, 0.9)}">${fmtX(x.mult).replace('.00', '')}</span>`).join('');
    if (balls.filter((x) => !x.landed).length === 0) opts();
  }

  function rr(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function draw(t = performance.now()) {
    if (!ctx || !L) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, L.W, L.H);
    // колышки
    for (let r = 0; r < rows; r++) {
      const y = pegY(r);
      for (let j = 0; j < r + 3; j++) {
        const x = pegX(r, j);
        const f = pegFlash.get(r + ':' + j);
        const a = f ? Math.max(0, 1 - (t - f) / 260) : 0;
        if (a > 0) {
          ctx.fillStyle = `rgba(255,200,110,${(0.35 * a).toFixed(3)})`;
          ctx.beginPath(); ctx.arc(x, y, L.pegR * 3.4, 0, 7); ctx.fill();
        }
        ctx.fillStyle = a > 0 ? '#ffd27a' : 'rgba(255,255,255,.78)';
        ctx.beginPath(); ctx.arc(x, y, L.pegR, 0, 7); ctx.fill();
      }
    }
    // лунки
    const mults = TABLE[rows][risk];
    const fs = Math.max(7.5, Math.min(13, L.s * 0.4));
    ctx.font = `800 ${fs}px -apple-system, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= rows; i++) {
      const x = bucketX(i), w = L.s - Math.max(2, L.s * 0.1);
      const hit = bucketHit.get(i);
      const k = hit ? Math.max(0, 1 - (t - hit) / 400) : 0;
      const off = Math.sin(k * Math.PI) * 5;
      rr(x - w / 2, L.bucketY + off, w, L.bucketH, Math.min(6, w * 0.25));
      ctx.fillStyle = bucketRGBA(i, 1);
      ctx.fill();
      if (k > 0) { ctx.fillStyle = `rgba(255,255,255,${(0.35 * k).toFixed(3)})`; ctx.fill(); }
      ctx.fillStyle = '#fff';
      const m = mults[i];
      ctx.fillText(m >= 1000 ? '1K' : String(m), x, L.bucketY + off + L.bucketH / 2 + 0.5);
    }
    // шары
    for (const b of balls) {
      if (b.landed) continue;
      const { x, y } = ballPos(b, t);
      const g = ctx.createRadialGradient(x - L.ballR * 0.35, y - L.ballR * 0.35, L.ballR * 0.1, x, y, L.ballR);
      g.addColorStop(0, '#fff6dc');
      g.addColorStop(0.55, '#ffc060');
      g.addColorStop(1, '#ff8a3d');
      ctx.shadowColor = 'rgba(255,170,60,.75)';
      ctx.shadowBlur = 10;
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, L.ballR, 0, 7); ctx.fill();
      ctx.shadowBlur = 0;
    }
  }

  N.view('plinko', { title: 'Плинко', tab: 'lobby', mount, unmount });
})();
