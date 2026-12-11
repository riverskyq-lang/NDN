/* НЕ ДЛЯ НЬЮ — ядро: хранилище, баланс, UI-утилиты, звук, хаптика, роутер */
(() => {
  'use strict';

  const NDN = (window.NDN = {});
  const KEY = 'ndn.save.v1';
  const MIN_BET = 10;
  const START_BALANCE = 1000;

  /* ---------- helpers ---------- */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const now = () => Date.now();

  // криптостойкий рандом (просто потому что можем)
  const rnd = (() => {
    const c = window.crypto || window.msCrypto;
    if (!c || !c.getRandomValues) return Math.random;
    const buf = new Uint32Array(128);
    let i = buf.length;
    return () => {
      if (i >= buf.length) { c.getRandomValues(buf); i = 0; }
      return buf[i++] / 4294967296;
    };
  })();

  const nf = new Intl.NumberFormat('ru-RU');
  const fmt = (n) => nf.format(Math.floor(n || 0));
  function short(n) {
    n = Math.floor(n || 0);
    const a = Math.abs(n);
    if (a < 10000) return fmt(n);
    const units = [[1e15, 'Q'], [1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
    for (const [v, s] of units) {
      if (a >= v) {
        const x = n / v;
        const r = Math.abs(x) >= 100 ? Math.floor(x) : Math.abs(x) >= 10 ? Math.floor(x * 10) / 10 : Math.floor(x * 100) / 100;
        return r + s;
      }
    }
    return fmt(n);
  }
  const fmtX = (m) => '×' + (m >= 1000 ? Math.floor(m) : m.toFixed(2));
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = (name, cls = '') => `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const coin = (cls = '') => `<svg class="coin ${cls}" aria-hidden="true"><use href="#i-coin"/></svg>`;
  // иконка в цветной плашке и крупная иконка для шитов
  const ico = (name, c = '#ffb340', cls = '') => `<span class="ico ${cls}" style="--c:${c}">${ic(name)}</span>`;
  const bigIco = (name, c = '#ffb340') => `<div class="big-ico" style="--c:${c}">${ic(name)}</div>`;
  const sym = (id, cls = 'sym') => `<svg class="${cls}" viewBox="0 0 48 48" aria-hidden="true"><use href="#${id}"/></svg>`;
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  function dur(sec) {
    sec = Math.max(0, Math.round(sec));
    if (sec < 60) return sec + ' сек';
    const m = Math.floor(sec / 60);
    if (m < 60) return m + ' мин';
    const h = Math.floor(m / 60);
    return h + ' ч' + (m % 60 ? ' ' + (m % 60) + ' мин' : '');
  }
  function clock(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    const p = (x) => String(x).padStart(2, '0');
    return h ? `${h}:${p(m)}:${p(ss)}` : `${m}:${p(ss)}`;
  }

  /* ---------- state ---------- */
  function defaults() {
    const t = now();
    return {
      v: 1,
      balance: START_BALANCE,
      createdAt: t,
      name: 'Не нью',
      settings: { sound: true, haptics: true },
      bets: {},
      stats: { bets: 0, wagered: 0, won: 0, bestWin: 0, bestMult: 0, byGame: {} },
      history: [],
      tapper: {
        tapLvl: 1, energyLvl: 1, regenLvl: 1,
        energy: 1000, earned: 0, taps: 0, frac: 0,
        cards: {}, last: t,
        turboUntil: 0, turboReady: 0, refillReady: 0,
      },
      crash: { history: [], auto: '' },
      mines: { count: 3 },
      plinko: { rows: 12, risk: 'medium' },
      dice: { target: 50, mode: 'under' },
      roulette: { hist: [], last: null },
      rr: { bullets: 1 },
      mini: { day: '', got: 0 },                // мини-игры: сколько монет дали сегодня (mini.js)
      g2048: { tiles: [], score: 0, best: 0, over: false, earned: 0 },
      blocks: { grid: [], pieces: [], score: 0, best: 0, over: false, earned: 0, combo: 0 },
      bonus: { wheelReady: 0, wheelRot: 0, momReady: 0, codes: [] },
      eggs: { logo: 0, note: 0, note2: 0, stryk: 0 }, // пасхалки, срабатывают один раз
      // котэк «Хината»: уровень, купленные и надетые вещи, сытость (часы на момент satAt), игрушка до toyUntil
      kotek: { lvl: 1, own: {}, eq: { skin: '', head: '', body: '', acc: '' }, sat: 24, satAt: t, toyUntil: 0, pets: 0, feeds: 0 },
      ach: {},                                  // достижения: { id: когда получено }
      track: { winStreak: 0, loseStreak: 0, turbo: 0, flags: {}, fedDay: '', fedStreak: 0 }, // счётчики для достижений
      boost: { m: 1, until: 0, queue: [] },     // мультитап за звёзды: множитель, до какого времени, очередь
      bp: { d: '', base: null, c: {} },         // батлпасс: день, общие счётчики на его начало, свои счётчики дня (bp.js)
    };
  }
  function merge(base, src) {
    if (!src || typeof src !== 'object') return base;
    for (const k of Object.keys(src)) {
      const v = src[k], b = base[k];
      if (v && typeof v === 'object' && !Array.isArray(v) && b && typeof b === 'object' && !Array.isArray(b)) base[k] = merge(b, v);
      else if (v !== undefined) base[k] = v;
    }
    return base;
  }
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { raw = null; }
  const S = merge(defaults(), raw);
  if (!Number.isFinite(S.balance) || S.balance < 0) S.balance = 0;
  S.balance = Math.floor(S.balance);
  const isNew = !raw;

  let saveTimer = null;
  let frozen = false;
  function write() {
    if (frozen) return;
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* quota / private mode */ }
    if (NDN.onWrite) NDN.onWrite(); // облачная синхронизация (account.js)
  }
  function save(immediate) {
    if (immediate) { clearTimeout(saveTimer); saveTimer = null; write(); return; }
    if (!saveTimer) saveTimer = setTimeout(() => { saveTimer = null; write(); }, 400);
  }
  addEventListener('pagehide', () => save(true));
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(true); });

  function wipe() { frozen = true; try { localStorage.removeItem(KEY); } catch (e) {} }
  function importRaw(obj) {
    if (!obj || typeof obj !== 'object' || !Number.isFinite(obj.balance)) throw new Error('bad save');
    frozen = true;
    localStorage.setItem(KEY, JSON.stringify(merge(defaults(), obj)));
  }

  /* ---------- balance ---------- */
  const subs = new Set();
  const onBalance = (fn) => { subs.add(fn); return () => subs.delete(fn); };
  let shown = S.balance;
  let balRaf = 0;
  function renderBalance(opts = {}) {
    const el = $('#balance'), pill = $('#balancePill');
    if (!el) return;
    const from = shown, to = S.balance;
    cancelAnimationFrame(balRaf);
    if (opts.instant || from === to) { shown = to; el.textContent = fmt(to); return; }
    if (!opts.quiet && pill) {
      pill.classList.remove('up', 'down');
      void pill.offsetWidth;
      pill.classList.add(to > from ? 'up' : 'down');
    }
    const t0 = performance.now(), d = 520;
    const step = (t) => {
      const k = Math.min(1, (t - t0) / d), e = 1 - Math.pow(1 - k, 3);
      shown = Math.round(from + (to - from) * e);
      el.textContent = fmt(shown);
      if (k < 1) balRaf = requestAnimationFrame(step);
    };
    balRaf = requestAnimationFrame(step);
  }
  function emitBalance(opts = {}) {
    subs.forEach((fn) => { try { fn(S.balance, opts); } catch (e) { console.error(e); } });
    renderBalance(opts);
  }
  function addCoins(n, opts) {
    S.balance = Math.max(0, Math.floor(S.balance + n));
    emitBalance(opts);
    save();
  }

  function broke() {
    haptic('error');
    if (S.balance < MIN_BET) toast('Ты на нуле. <a href="#/tap">Потапай</a> или <a href="#/wheel">попроси у мамы</a>', 'lose long');
    else toast('Не хватает монет. <a href="#/tap">Иди потапай</a>', 'lose');
  }
  function placeBet(game, amount) {
    amount = Math.floor(amount);
    if (!(amount >= MIN_BET)) { haptic('error'); toast(`Минимальная ставка ${MIN_BET}`); return false; }
    if (amount > S.balance) { broke(); return false; }
    S.balance -= amount;
    const st = S.stats;
    st.bets++; st.wagered += amount;
    const g = st.byGame[game] || (st.byGame[game] = { n: 0, w: 0, p: 0 });
    g.n++; g.w += amount;
    emitBalance({ quiet: true });
    save();
    return true;
  }
  function refund(game, amount) {
    const st = S.stats;
    st.bets = Math.max(0, st.bets - 1); st.wagered = Math.max(0, st.wagered - amount);
    const g = st.byGame[game]; if (g) { g.n = Math.max(0, g.n - 1); g.w = Math.max(0, g.w - amount); }
    S.balance += amount;
    emitBalance({ quiet: true });
    save();
  }
  // списание ставки, которую уже принял сервер (карточные столы): не больше, чем есть на счету
  function charge(game, amount) {
    amount = Math.min(Math.floor(amount), S.balance);
    if (!(amount > 0)) return 0;
    S.balance -= amount;
    const st = S.stats;
    st.bets++; st.wagered += amount;
    const g = st.byGame[game] || (st.byGame[game] = { n: 0, w: 0, p: 0 });
    g.n++; g.w += amount;
    emitBalance({ quiet: true });
    save();
    return amount;
  }
  function settle(game, bet, payout, mult) {
    payout = Math.max(0, Math.floor(payout));
    const st = S.stats;
    if (payout > 0) { S.balance += payout; st.won += payout; }
    const g = st.byGame[game]; if (g) g.p += payout;
    if (payout - bet > st.bestWin) st.bestWin = payout - bet;
    if (payout > 0 && mult > st.bestMult) st.bestMult = mult;
    S.history.unshift({ g: game, b: bet, p: payout, m: Math.round((mult || 0) * 100) / 100, t: now() });
    if (S.history.length > 60) S.history.length = 60;
    emitBalance();
    save();
    if (payout > 0 && mult >= 10) celebrate(mult);
    settleSubs.forEach((fn) => { try { fn({ game, bet, payout, mult }); } catch (e) { console.error(e); } });
  }
  const settleSubs = new Set();
  const onSettle = (fn) => { settleSubs.add(fn); return () => settleSubs.delete(fn); };

  /* ---------- удача котэка: срезает преимущество казино, но оно не опускается ниже 0,5% ---------- */
  const luck = () => (NDN.kotek ? NDN.kotek.luck() : 0);
  function luckRtp(base) {
    const l = luck();
    if (!(l > 0) || base >= 0.995) return base;
    return Math.max(base, 1 - Math.max(0.005, (1 - base) * (1 - l)));
  }

  /* ---------- toasts ---------- */
  function toast(html, type = '') {
    const box = $('#toasts');
    if (!box) return;
    while (box.children.length >= 3) box.firstChild.remove();
    const el = document.createElement('div');
    el.className = 'toast glass ' + type;
    el.innerHTML = html;
    box.appendChild(el);
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('in')));
    let gone = false;
    const kill = () => { if (gone) return; gone = true; el.classList.remove('in'); setTimeout(() => el.remove(), 450); };
    setTimeout(kill, type.includes('long') ? 4200 : 2600);
    el.addEventListener('click', kill);
  }

  /* ---------- bottom sheet ---------- */
  function sheet({ html = '', actions = [], dismiss = true, onOpen } = {}) {
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.className = 'sheet-wrap';
      wrap.innerHTML = `
        <div class="sheet-backdrop"></div>
        <div class="sheet glass" role="dialog" aria-modal="true">
          <div class="sheet-handle"></div>
          <div class="sheet-body">${html}</div>
          ${actions.length ? `<div class="sheet-actions">${actions.map((a, i) => `<button class="btn ${a.cls || 'btn-glass'}" data-i="${i}">${a.label}</button>`).join('')}</div>` : ''}
        </div>`;
      document.body.appendChild(wrap);
      const sh = $('.sheet', wrap);
      let closed = false;
      const openedAt = Date.now();
      // клик, догоняющий касание, которым шит открыли, не должен его сразу закрыть
      const fresh = () => Date.now() - openedAt < 400;
      const close = (val) => {
        if (closed) return;
        closed = true;
        wrap.style.pointerEvents = 'none'; // во время анимации закрытия не перехватываем касания
        sh.style.transform = '';
        wrap.classList.remove('open');
        setTimeout(() => wrap.remove(), 480);
        resolve(val);
      };
      $('.sheet-backdrop', wrap).addEventListener('click', () => dismiss && !fresh() && close(null));
      $$('.sheet-actions .btn', wrap).forEach((b) => b.addEventListener('click', () => {
        if (fresh()) return;
        const a = actions[+b.dataset.i];
        haptic('light');
        if (a.onClick && a.onClick(wrap, close) === false) return;
        close(a.value !== undefined ? a.value : a.label);
      }));
      // свайп вниз, чтобы закрыть
      let y0 = null, dy = 0;
      sh.addEventListener('touchstart', (e) => {
        if (!dismiss || sh.scrollTop > 0 || e.target.closest('input,textarea,button')) { y0 = null; return; }
        y0 = e.touches[0].clientY; dy = 0;
      }, { passive: true });
      sh.addEventListener('touchmove', (e) => {
        if (y0 === null) return;
        dy = e.touches[0].clientY - y0;
        if (dy > 0 && sh.scrollTop <= 0) {
          e.preventDefault();
          sh.style.transition = 'none';
          sh.style.transform = `translateY(${dy}px)`;
        }
      }, { passive: false });
      sh.addEventListener('touchend', () => {
        if (y0 === null) return;
        sh.style.transition = '';
        if (dy > 110) close(null); else sh.style.transform = '';
        y0 = null;
      });
      const onKey = (e) => { if (e.key === 'Escape' && dismiss) { close(null); document.removeEventListener('keydown', onKey); } };
      document.addEventListener('keydown', onKey);
      requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.add('open')));
      if (onOpen) onOpen(wrap, close);
    });
  }
  const confirmSheet = (title, text, ok = 'Да', cls = 'btn-red') =>
    sheet({ html: `<h2>${title}</h2><p>${text}</p>`, actions: [{ label: 'Отмена', value: false }, { label: ok, value: true, cls }] }).then((v) => v === true);

  /* ---------- audio (WebAudio, без файлов) ---------- */
  const audio = (() => {
    let ctx = null, master = null, noiseBuf = null;
    function get() {
      if (!S.settings.sound) return null;
      if (!ctx) {
        const C = window.AudioContext || window.webkitAudioContext;
        if (!C) return null;
        try { ctx = new C(); } catch (e) { return null; }
        master = ctx.createGain();
        master.gain.value = 0.55;
        master.connect(ctx.destination);
      }
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    }
    function tone(f, d = 0.08, type = 'sine', v = 0.15, delay = 0, f2) {
      const c = get(); if (!c) return;
      const t = c.currentTime + delay;
      const o = c.createOscillator(), g = c.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f, t);
      if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + d);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(v, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g); g.connect(master);
      o.start(t); o.stop(t + d + 0.03);
    }
    function noise(d = 0.35, v = 0.25) {
      const c = get(); if (!c) return;
      if (!noiseBuf) {
        noiseBuf = c.createBuffer(1, c.sampleRate * 0.6, c.sampleRate);
        const ch = noiseBuf.getChannelData(0);
        for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
      }
      const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), t = c.currentTime;
      s.buffer = noiseBuf;
      f.type = 'lowpass'; f.frequency.setValueAtTime(1800, t); f.frequency.exponentialRampToValueAtTime(120, t + d);
      g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      s.connect(f); f.connect(g); g.connect(master);
      s.start(t); s.stop(t + d);
    }
    return {
      unlock() { get(); },
      tap() { tone(480 + rnd() * 140, 0.07, 'triangle', 0.1, 0, 920); },
      click() { tone(1500, 0.025, 'square', 0.025); },
      tick() { tone(2300, 0.018, 'square', 0.02); },
      thunk() { tone(190, 0.09, 'triangle', 0.13, 0, 90); },
      win() { [660, 880, 1320].forEach((f, i) => tone(f, 0.16, 'triangle', 0.11, i * 0.07)); },
      big() { [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => tone(f, 0.24, 'triangle', 0.12, i * 0.075)); },
      lose() { tone(320, 0.28, 'sine', 0.12, 0, 130); },
      cash() { tone(990, 0.08, 'triangle', 0.12); tone(1480, 0.16, 'triangle', 0.12, 0.07); },
      boom() { noise(0.5, 0.35); tone(140, 0.45, 'sine', 0.25, 0, 38); },
      whoosh() { noise(0.45, 0.14); tone(260, 0.4, 'sine', 0.05, 0, 900); },
      reveal(q = 0) { const n = [523, 659, 784, 1047, 1319, 1568, 2093].slice(0, 3 + q); n.forEach((f, i) => tone(f, 0.3 + q * 0.04, 'triangle', 0.1, i * 0.065)); if (q >= 3) tone(2093, 0.6, 'sine', 0.06, n.length * 0.065, 2637); },
      gem(step = 0) { tone(880 * Math.pow(1.06, step), 0.12, 'sine', 0.11, 0, 1760 * Math.pow(1.06, step)); },
      peg() { tone(1700 + rnd() * 700, 0.03, 'sine', 0.03); },
      coin() { tone(1320, 0.06, 'square', 0.04); tone(1980, 0.1, 'square', 0.04, 0.05); },
      // мурчание котэка: низкий шум с пульсацией ~23 раза в секунду
      purr() {
        const c = get(); if (!c) return;
        if (!noiseBuf) {
          noiseBuf = c.createBuffer(1, c.sampleRate * 0.6, c.sampleRate);
          const ch = noiseBuf.getChannelData(0);
          for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
        }
        const t = c.currentTime, d = 0.95;
        const s = c.createBufferSource(), f = c.createBiquadFilter(), am = c.createGain(), g = c.createGain();
        const lfo = c.createOscillator(), lg = c.createGain();
        s.buffer = noiseBuf; s.loop = true;
        f.type = 'lowpass'; f.frequency.value = 300;
        am.gain.value = 0.5; lfo.frequency.value = 23; lg.gain.value = 0.5;
        lfo.connect(lg); lg.connect(am.gain);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.9, t + 0.1);
        g.gain.setValueAtTime(0.9, t + d - 0.25); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
        s.connect(f); f.connect(am); am.connect(g); g.connect(master);
        s.start(t); lfo.start(t); s.stop(t + d + 0.05); lfo.stop(t + d + 0.05);
      },
    };
  })();

  /* ---------- haptics: vibrate API + трюк со switch для iOS 18+ ---------- */
  const haptic = (() => {
    const coarse = window.matchMedia && matchMedia('(pointer: coarse)').matches;
    let label = null;
    function iosTick() {
      if (!label) {
        label = document.createElement('label');
        label.setAttribute('aria-hidden', 'true');
        label.style.display = 'none';
        const inp = document.createElement('input');
        inp.type = 'checkbox';
        inp.setAttribute('switch', '');
        label.appendChild(inp);
        document.body.appendChild(label);
      }
      label.click();
    }
    return function haptic(kind = 'light') {
      if (!S.settings.haptics) return;
      // до первого касания браузер всё равно не даёт вибрировать (и пишет об этом в консоль)
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
      try {
        if (navigator.vibrate) {
          const p = { light: 8, medium: 16, heavy: 30, success: [12, 60, 20], error: [35, 50, 35] }[kind] || 10;
          navigator.vibrate(p);
        } else if (coarse) {
          iosTick();
          if (kind === 'success' || kind === 'error' || kind === 'heavy') setTimeout(iosTick, 110);
        }
      } catch (e) { /* noop */ }
    };
  })();

  /* ---------- confetti / coins FX ---------- */
  const fx = (() => {
    const c = $('#fx');
    if (!c) return { burst() {} };
    const ctx = c.getContext('2d');
    const COLORS = ['#ffd27a', '#ffb340', '#ff8a3d', '#ffffff', '#9ab0ff', '#c6a8ff'];
    let parts = [], raf = 0, dpr = 1, W = 0, H = 0;
    function size() {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = innerWidth; H = innerHeight;
      c.width = W * dpr; c.height = H * dpr;
    }
    function burst(x = innerWidth / 2, y = innerHeight * 0.42, n = 80, power = 1) {
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      if (W !== innerWidth || H !== innerHeight) size();
      for (let i = 0; i < n; i++) {
        const a = rnd() * Math.PI * 2, s = (3 + rnd() * 9) * power;
        parts.push({
          x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 7 * power,
          r: 3 + rnd() * 4.5, rot: rnd() * 6, vr: (rnd() - 0.5) * 0.35,
          life: 1, decay: 0.006 + rnd() * 0.01, coin: rnd() < 0.4, col: pick(COLORS),
        });
      }
      if (parts.length > 400) parts.splice(0, parts.length - 400);
      if (!raf) raf = requestAnimationFrame(loop);
    }
    function loop() {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      for (const p of parts) {
        p.vy += 0.32; p.vx *= 0.985; p.vy *= 0.995;
        p.x += p.vx; p.y += p.vy; p.rot += p.vr; p.life -= p.decay;
        ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 1.6));
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        if (p.coin) {
          ctx.scale(Math.cos(p.rot * 2.2), 1);
          ctx.fillStyle = '#ffb340';
          ctx.beginPath(); ctx.arc(0, 0, p.r + 1.5, 0, 7); ctx.fill();
          ctx.fillStyle = '#ffe39a';
          ctx.beginPath(); ctx.arc(0, 0, p.r * 0.6, 0, 7); ctx.fill();
        } else {
          ctx.fillStyle = p.col;
          ctx.fillRect(-p.r, -p.r * 0.45, p.r * 2, p.r * 0.9);
        }
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      parts = parts.filter((p) => p.life > 0 && p.y < H + 40);
      if (parts.length) raf = requestAnimationFrame(loop);
      else { raf = 0; ctx.clearRect(0, 0, W, H); }
    }
    addEventListener('resize', size);
    return { burst };
  })();

  function celebrate(mult) {
    const n = mult >= 100 ? 190 : mult >= 25 ? 130 : 80;
    fx.burst(innerWidth / 2, innerHeight * 0.42, n, mult >= 50 ? 1.25 : 1);
    audio.big();
    haptic('success');
    if (mult >= 25) toast(`${ic('flame', 'ti')} ЗАНОС ${fmtX(mult).replace('.00', '')}`, 'win');
  }

  /* ---------- bet control ---------- */
  const STEPS = [10, 20, 50, 100, 200, 500, 1e3, 2e3, 5e3, 1e4, 2e4, 5e4, 1e5, 2e5, 5e5, 1e6, 2e6, 5e6, 1e7, 2e7, 5e7, 1e8, 2e8, 5e8, 1e9, 2e9, 5e9, 1e10];
  function betControl(root, game, def = 100, onChange) {
    root.classList.add('panel', 'glass');
    root.innerHTML = `
      <div class="field-label"><span>Ставка</span><span class="bet-hint num"></span></div>
      <div class="bet-row">
        <button class="bet-step" data-a="dec" aria-label="Уменьшить ставку">−</button>
        <label class="bet-input">${coin()}<input type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" enterkeyhint="done" aria-label="Ставка"></label>
        <button class="bet-step" data-a="inc" aria-label="Увеличить ставку">+</button>
      </div>
      <div class="bet-chips">
        <button class="chip" data-a="min">MIN</button>
        <button class="chip" data-a="half">½</button>
        <button class="chip" data-a="double">×2</button>
        <button class="chip" data-a="max">MAX</button>
      </div>`;
    const input = $('input', root), box = $('.bet-input', root);
    let value = Math.max(MIN_BET, Math.floor(S.bets[game] || def));
    const check = () => box.classList.toggle('bad', value > S.balance);
    const set = (v) => {
      value = clamp(Math.floor(v) || 0, MIN_BET, 1e13);
      S.bets[game] = value;
      input.value = String(value);
      check();
      save();
      if (onChange) onChange(value);
    };
    input.addEventListener('input', () => {
      const d = input.value.replace(/\D/g, '').slice(0, 13);
      if (d !== input.value) input.value = d;
      value = Math.max(MIN_BET, +d || 0);
      S.bets[game] = value;
      check();
      if (onChange) onChange(value);
    });
    input.addEventListener('blur', () => set(value));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-a]');
      if (!b || b.disabled) return;
      const a = b.dataset.a;
      haptic('light'); audio.click();
      if (a === 'inc') set(STEPS.find((s) => s > value) || value * 2);
      else if (a === 'dec') set([...STEPS].reverse().find((s) => s < value) || MIN_BET);
      else if (a === 'half') set(Math.floor(value / 2));
      else if (a === 'double') set(Math.min(value * 2, Math.max(MIN_BET, S.balance)));
      else if (a === 'max') set(Math.max(MIN_BET, S.balance));
      else if (a === 'min') set(MIN_BET);
    });
    const off = onBalance(check);
    set(value);
    return {
      get value() { return value; },
      disable(d) { $$('button,input', root).forEach((x) => (x.disabled = d)); },
      destroy() { off(); },
    };
  }

  /* ---------- game header ---------- */
  function head(title) {
    return `<div class="ghead">
      <a class="icon-btn glass" href="#/" aria-label="Назад">${ic('back')}</a>
      <h1>${title}</h1>
      <button class="icon-btn glass" data-rules aria-label="Правила">${ic('info')}</button>
    </div>`;
  }
  function onRules(root, html) {
    const b = $('[data-rules]', root);
    if (b) b.addEventListener('click', () => { haptic('light'); sheet({ html, actions: [{ label: 'Понятно', cls: 'btn-primary' }] }); });
  }

  /* ---------- router ---------- */
  const views = {};
  let cur = null, curName = '';
  const TABS = ['lobby', 'kotek', 'top', 'cases', 'profile'];
  function view(name, def) { views[name] = def; }
  function route() {
    let name = location.hash.replace(/^#\/?/, '').split(/[/?]/)[0] || 'lobby';
    if (!views[name]) name = 'lobby';
    if (cur && cur.unmount) { try { cur.unmount(); } catch (e) { console.error(e); } }
    $$('.sheet-wrap').forEach((w) => w.remove()); // открытые шиты не должны переезжать на другую вкладку
    // каждый раздел получает чистый контейнер: иначе обработчики кликов, которые разделы вешают
    // на него при mount, копились бы при каждом заходе (одно нажатие открывало несколько окон)
    const old = $('#view');
    const main = old.cloneNode(false);
    old.replaceWith(main);
    main.className = 'view view-' + name;
    cur = views[name]; curName = name;
    try { cur.mount(main); } catch (e) { console.error(e); main.innerHTML = '<p class="empty">Что-то сломалось. Обнови страницу.</p>'; }
    main.classList.add('enter');
    setTimeout(() => main.classList.remove('enter'), 800);
    window.scrollTo(0, 0);
    const tab = cur.tab || name;
    const idx = TABS.indexOf(tab);
    $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
    const ind = $('.tab-ind');
    if (ind) {
      ind.style.opacity = idx < 0 ? '0' : '1';
      if (idx >= 0) ind.style.transform = `translateX(${idx * 100}%)`;
    }
    document.title = (cur.title ? cur.title + ' · ' : '') + 'Не для нью';
  }

  /* ---------- iOS niceties ---------- */
  document.addEventListener('touchstart', () => {}, { passive: true }); // включает :active в iOS Safari
  document.addEventListener('gesturestart', (e) => e.preventDefault()); // без пинч-зума посреди игры
  // iOS разрешает запуск WebAudio не на каждом событии — пробуем на всех жестах, пока не заведётся
  ['pointerdown', 'touchend', 'click'].forEach((ev) => document.addEventListener(ev, () => audio.unlock(), { capture: true, passive: true }));

  // логотип для <img> и canvas; 13 декабря 2026 вместо него торт (/assets/anniv.js)
  const LOGO = window.NDNAnniv ? window.NDNAnniv.logo('assets/img/logo.webp') : 'assets/img/logo.webp';

  Object.assign(NDN, {
    S, KEY, MIN_BET, isNew, LOGO,
    $, $$, clamp, now, rnd, pick, fmt, short, fmtX, esc, ic, coin, ico, bigIco, sym, dur, clock,
    save, wipe, importRaw,
    onBalance, emitBalance, addCoins, placeBet, refund, charge, settle, broke, onSettle, luck, luckRtp,
    toast, sheet, confirm: confirmSheet, audio, haptic, fx, celebrate,
    betControl, head, onRules, view, route,
    get current() { return curName; },
  });
})();
