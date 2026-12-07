/* Батлпасс: сезон 10 дней, 50 уровней — бесплатная линия у всех, платная за звёзды или НДН коины.
   Опыт, задания и награды считает сервер (netlify/functions/api/bp.mjs), настройки — catalog.mjs (BP, BP_LINES, BP_TASKS, BP_SEASON).
   Сайт ведёт свои счётчики дня в S.bp: ставки, тапы и корм — разница с началом дня по общим счётчикам сохранения,
   остальное (выигрыши, ×10, ×50, рулетки, щелчки, очки мини-игр, колесо, рекорды 2048 и «Блоков») — track()/record()
   из игр. Счётчики уходят на сервер (POST /api/bp/sync) при открытии, когда задание выполнено, раз в 5 минут и при уходе.
   Монеты казино, корм, мультитап и уровень котэка из наград зачисляет сайт (applyRewards).
   Где видно: «Кейсы» → «Пасс» (mount) и плашка в лобби (ctaHtml). */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  const { $, $$, esc, ic, fmt, short } = N;
  const I = () => N.inv;
  const cfg = () => (I() && I().cat ? I().cat.bp : null);
  const me = () => (I() && I().state ? I().state.bp : null);
  const live = () => !!(I() && I().user() && cfg() && me() && me().n > 0);

  /* ---------- день по Киеву (как на сервере) ---------- */
  const dayFmt = (() => {
    for (const timeZone of ['Europe/Kyiv', 'Europe/Kiev', 'UTC']) {
      try { return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }); } catch (e) { /* следующий */ }
    }
    return null;
  })();
  const kyivDay = () => {
    const p = Object.fromEntries(dayFmt.formatToParts(new Date()).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}`;
  };

  /* ---------- счётчики дня ---------- */
  if (!S.bp || typeof S.bp !== 'object') S.bp = { d: '', base: null, c: {} };
  if (!S.bp.c || typeof S.bp.c !== 'object') S.bp.c = {};
  const totals = () => ({ bets: (S.stats && S.stats.bets) || 0, taps: (S.tapper && S.tapper.taps) || 0, feed: (S.kotek && S.kotek.feeds) || 0 });
  const SERVER = new Set(['cases', 'ex', 'market', 'up', 'days']);
  const RECORD = new Set(['tile', 'blk']);
  function counters() {
    const t = totals(), b = S.bp.base || t, c = { ...S.bp.c };
    for (const k of Object.keys(t)) c[k] = Math.max(0, t[k] - (b[k] || 0));
    return c;
  }
  let lastKey = '', lastAt = 0, sending = null, soonT = 0;
  /** Новый день по Киеву: вчерашнее — на сервер (он примет, пока у него тот же день), сегодня — с нуля. */
  function today() {
    const d = kyivDay();
    if (S.bp.d === d && S.bp.base) return;
    const old = S.bp.d && S.bp.base ? { d: S.bp.d, c: counters() } : null;
    S.bp = { d, base: totals(), c: {} };
    N.save();
    if (old && JSON.stringify(old.c) !== lastKey && live()) send(old);
  }
  /** Событие из игры: +n к счётчику дня. */
  function track(k, n = 1) { today(); S.bp.c[k] = (S.bp.c[k] || 0) + n; soon(); }
  /** Рекорд за игру (плитка 2048, очки «Блоков»): берётся максимум. */
  function record(k, v) { today(); if (v > (S.bp.c[k] || 0)) { S.bp.c[k] = v; soon(); } }
  // выигрыши, ×10, ×50 и рулетки — из любой игры казино
  N.onSettle(({ game, bet, payout, mult }) => {
    if (payout > bet) track('wins');
    if (payout > 0 && mult >= 10) track('x10');
    if (payout > 0 && mult >= 50) track('x50');
    if (game === 'roulette' || game === 'rr') track('roul');
  });

  /* ---------- отправка на сервер ---------- */
  const taskMap = () => Object.fromEntries([...cfg().tasks, ...cfg().season].map((x) => [x.id, x]));
  /** Сколько набрано по заданию: сервер знает своё, сайт — то, что ещё не отправил. */
  function progress(t, season) {
    const m = me(), c = counters();
    if (SERVER.has(t.c)) return season ? m.sc[t.c] || 0 : m.dc[t.c] || 0;
    if (!season) return Math.max(m.dc[t.c] || 0, c[t.c] || 0);
    if (RECORD.has(t.c)) return Math.max(m.sc[t.c] || 0, c[t.c] || 0);
    return (m.sc[t.c] || 0) + Math.max(0, (c[t.c] || 0) - (m.dc[t.c] || 0));
  }
  /** Есть ли выполненное по своим счётчикам, чего сервер ещё не засчитал. */
  function crossed() {
    const m = me(), T = taskMap();
    for (const id of [...m.tasks.daily, ...(m.paid ? m.tasks.elite : [])]) {
      const t = T[id];
      if (t && !SERVER.has(t.c) && !m.dd.includes(id) && progress(t, false) >= t.n) return true;
    }
    return cfg().season.some((t) => !SERVER.has(t.c) && !m.sd.includes(t.id) && progress(t, true) >= t.n);
  }
  function soon(ms = 2500) { clearTimeout(soonT); soonT = setTimeout(() => tick(false), ms); }
  function tick(force) {
    if (!live()) return;
    today();
    const c = counters(), key = JSON.stringify(c);
    if (me().old || !me().login) force = true;        // новый день или сезон — сразу
    if (!force && key === lastKey) return;
    if (force || crossed() || Date.now() - lastAt > 5 * 60e3) send({ d: S.bp.d, c });
  }
  async function send(p) {
    if (sending) return sending;
    lastKey = JSON.stringify(p.c); lastAt = Date.now();
    sending = (async () => {
      const r = await I().call('bp/sync', p, { quiet: true });
      if (!r) lastKey = '';
      else if (r.got && r.got.length) autoGot(r.got);
      return r;
    })();
    try { return await sending; } finally { sending = null; }
  }
  setInterval(() => tick(false), 20e3);
  document.addEventListener('visibilitychange', () => { if (document.hidden) tick(false); else setTimeout(() => tick(false), 1500); });

  /* ---------- награды ---------- */
  /** Зачислить то, что живёт в сохранении казино: монеты (часы дохода), корм, мультитап, уровень котэка. */
  function applyRewards(list) {
    let coins = 0;
    for (const r of list || []) {
      if (r.k === 'hours') coins += Math.max(10000, N.tapper.rate()) * r.v;
      else if (r.k === 'feed' && N.kotek) N.kotek.freeFood(24 * r.v);
      else if (r.k === 'boost' && N.stars) N.stars.addBoost(r.v[0], r.v[1]);
      else if (r.k === 'kotek' && N.kotek) for (let i = 0; i < r.v; i++) N.kotek.starLevel();
    }
    if (coins) N.addCoins(coins);
    N.save(true);
    return coins;
  }
  /** Как показать награду: значок, крупно, мелко, цвет. */
  function look([k, v, q]) {
    const C = I().cat;
    if (k === 'ndn') return { i: I().ndn(), t: `+${v}`, s: 'НДН коинов', c: '#4d8dff' };
    if (k === 'shards') return { i: I().shard(), t: `+${v}`, s: 'осколков', c: '#4fd1e8' };
    if (k === 'case') {
      const cs = C.cases[v] || {};
      return { i: ic('case'), t: v === 'plus' ? 'Хината+' : 'Кейс', s: v === 'plus' ? 'кейс' : 'Хинаты', c: (cs.look || {}).c1 || '#b07bff', big: v === 'plus' };
    }
    if (k === 'item') {
      const it = I().item(v) || { name: '?' }, qq = I().qual(q || 0), th = N.kotek && N.kotek.artUrl(v, true);
      return { i: th ? `<img src="${th}" alt="" decoding="async">` : ic('cat'), t: it.name, s: qq.name, c: qq.color, big: true };
    }
    if (k === 'hours') return { i: N.coin(), t: `${v} ч`, s: 'дохода', c: '#ffb340' };
    if (k === 'feed') return { i: ic('dish'), t: 'Корм', s: '+24 ч', c: '#ff8a3d' };
    if (k === 'boost') return { i: ic('bolt'), t: `×${v[0]}`, s: `${v[1]} мин тапов`, c: '#ffd27a' };
    if (k === 'kotek') return { i: ic('cat'), t: `+${v} ур.`, s: 'котэка', c: '#a07bff' };
    return { i: ic('gift'), t: '', s: '', c: '#9aa4b2' };
  }
  const textOf = (r) => {
    const [k, v, q] = r;
    if (k === 'ndn') return `${v} НДН коинов`;
    if (k === 'shards') return `${v} осколков`;
    if (k === 'case') return v === 'plus' ? 'Кейс Хината+' : 'Кейс Хинаты';
    if (k === 'item') return `${(I().item(v) || {}).name || 'вещь'} (${I().qual(q || 0).name})`;
    if (k === 'hours') return `монеты за ${v} ч дохода`;
    if (k === 'feed') return 'миска корма';
    if (k === 'boost') return `мультитап ×${v[0]} на ${v[1]} мин`;
    if (k === 'kotek') return `+${v} уровень котэка`;
    return '';
  };
  /** Одинаковые награды — одной строкой: суммы и количество. */
  const ORDER = ['item', 'case', 'kotek', 'ndn', 'shards', 'hours', 'boost', 'feed'];
  function summary(list, coins) {
    const groups = new Map();
    for (const r of list) {
      const [k, v, q] = r;
      const key = k === 'case' ? 'case:' + v : k === 'item' ? `item:${v}:${q}` : k === 'boost' ? 'boost:' + v[0] : k;
      const g = groups.get(key) || { r, n: 0, sum: 0, min: 0 };
      g.n++;
      g.sum += typeof v === 'number' ? v : 1;
      if (k === 'boost') g.min += v[1];
      groups.set(key, g);
    }
    return [...groups.values()].sort((a, b) => ORDER.indexOf(a.r[0]) - ORDER.indexOf(b.r[0])).map(({ r, n, sum, min }) => {
      const [k, v, q] = r, x = n > 1 ? ` ×${n}` : '';
      const text = k === 'ndn' ? `${fmt(sum)} НДН коинов` : k === 'shards' ? `${fmt(sum)} осколков`
        : k === 'case' ? `${v === 'plus' ? 'Кейс Хината+' : 'Кейс Хинаты'}${x}`
        : k === 'item' ? `${(I().item(v) || {}).name || 'вещь'} (${I().qual(q || 0).name})${x}`
        : k === 'hours' ? (coins ? `${fmt(coins)} монет казино (${sum} ч дохода)` : `монеты за ${sum} ч дохода`)
        : k === 'feed' ? `корм: +${24 * sum} ч сытости`
        : k === 'boost' ? `мультитап ×${v[0]} на ${min} мин`
        : k === 'kotek' ? `+${sum} ${sum === 1 ? 'уровень' : 'уровня'} котэка` : textOf(r);
      return { r, text };
    });
  }
  /** Окно «что пришло»: награды списком, кейсы можно сразу открыть. */
  function gotSheet(title, list, coins) {
    const rows = summary(list, coins).map(({ r, text }) => {
      const L = look(r);
      return `<div class="bp-got__row" style="--c:${L.c}"><span class="bp-got__i">${L.i}</span><b>${esc(text)}</b></div>`;
    }).join('');
    const cases = list.some((r) => r[0] === 'case');
    N.sheet({
      html: `${N.bigIco('ticket', '#ffd27a')}<h2 class="center">${esc(title)}</h2>
        <div class="bp-got">${rows}</div>
        ${cases ? '<p class="center iv-sub">Кейсы откроются бесплатно во вкладке «Кейсы».</p>' : ''}`,
      actions: cases ? [{ label: 'Открыть кейсы', cls: 'btn-primary', value: 'cases' }, { label: 'Позже' }] : [{ label: 'Круто', cls: 'btn-primary' }],
    }).then((v) => { if (v === 'cases' && N.cases) N.cases.tab('cases'); });
  }
  /** Награды прошлого сезона пришли сами (их не успели забрать). */
  function autoGot(list) {
    const coins = applyRewards(list.filter((x) => !x.srv));
    N.audio.big(); N.haptic('success');
    gotSheet(`Сезон ${list[0].s} закончился, награды пришли сами`, list.map((x) => [x.k, x.v, x.q]), coins);
  }
  let claiming = false;
  async function claim(t, l) {
    if (claiming) return;
    claiming = true;
    try {
      const r = await I().call('bp/claim', t ? { t, l } : {});
      if (!r) return;
      const coins = applyRewards(r.apply);
      const list = r.got.map((x) => [x.k, x.v, x.q]);
      N.haptic('success'); N.audio.cash();
      if (list.length > 1 || list.some((x) => x[0] === 'case' || x[0] === 'item' || x[0] === 'kotek')) {
        N.fx.burst(innerWidth / 2, innerHeight * 0.4, list.some((x) => x[0] === 'item' || (x[0] === 'case' && x[1] === 'plus')) ? 140 : 70);
        gotSheet(t ? `Награда ${l}-го уровня` : 'Награды батлпасса', list, coins);
      } else N.toast(`<b>${esc(textOf(list[0]))}</b>${coins ? ` · +${short(coins)} монет` : ''}`, 'win');
    } finally {
      claiming = false;
    }
  }
  /** Сколько наград можно забрать прямо сейчас. */
  function readyCount() {
    const m = me();
    if (!m || !m.n) return 0;
    let n = 0;
    for (let l = 1; l <= m.lvl; l++) { if (!m.cf.includes(l)) n++; if (m.paid && !m.cp.includes(l)) n++; }
    return n;
  }

  /* ---------- покупка ---------- */
  function buySheet() {
    const C = cfg(), m = me();
    if (!m || m.paid) return;
    N.haptic('light');
    const L = C.lines.p.flat();
    const cnt = (k, v) => L.filter((x) => x[0] === k && (v == null || x[1] === v)).length;
    const refund = L.filter((x) => x[0] === 'ndn' && x[1] === C.refund).length * C.refund;
    const coins = I().state.coins;
    N.sheet({
      html: `${N.bigIco('ticket', '#ffd27a')}<h2 class="center">Платный батлпасс · сезон ${m.n}</h2>
        <ul class="bp-perks">
          <li>${ic('case')}<span><b>${cnt('case', 'basic')} Кейсов Хинаты и ${cnt('case', 'plus')} Кейса Хината+</b> сверх бесплатной линии</span></li>
          <li>${ic('check')}<span><b>Ещё ${C.elite} задания каждый день</b>, уровни растут быстрее</span></li>
          <li>${ic('gift')}<span><b>Эпический «${esc((I().item('zhmerch') || {}).name || 'Мерч Жанульки')}»</b> на ${C.levels}-м уровне, его можно продать на рынке</span></li>
          <li>${ic('cat')}<span><b>+1 уровень котэка</b>, бусты тапалки, монеты и осколки</span></li>
          <li>${I().ndn()}<span><b>Возврат ${Math.round((refund / C.ndn) * 100)}%:</b> ${refund} НДН коинов за уровни</span></li>
        </ul>
        <p class="center iv-sub">Награды за уровни, которые ты уже прошёл, можно забрать сразу.</p>
        <div class="bp-buybtns">
          <button class="btn lg-btn" data-bpb="stars">${ic('starf')} ${C.stars} звёзд</button>
          <button class="btn btn-primary${coins < C.ndn ? ' cant' : ''}" data-bpb="ndn">${I().ndn()} ${C.ndn} НДН коинов</button>
        </div>`,
      actions: [{ label: 'Позже' }],
      onOpen(wrap, close) {
        wrap.addEventListener('click', async (e) => {
          const b = e.target.closest('[data-bpb]');
          if (!b) return;
          if (b.dataset.bpb === 'stars') { close(null); if (N.stars) N.stars.buy('bp'); return; }
          if (I().state.coins < C.ndn) { N.haptic('error'); N.toast(`Не хватает ${C.ndn - I().state.coins} НДН коинов`, 'lose'); return; }
          close(null);
          const r = await I().call('bp/buy');
          if (r) { N.audio.big(); N.haptic('success'); N.fx.burst(innerWidth / 2, innerHeight * 0.35, 140); N.toast('Платный батлпасс открыт, забирай награды', 'win long'); }
        });
      },
    });
  }
  async function buyLevel() {
    const C = cfg(), m = me();
    if (!m) return;
    const ok = await N.confirm('Купить уровень?', `+1 уровень за ${C.buyLevel.ndn} НДН коинов. За сезон не больше ${C.buyLevel.max}, осталось ${C.buyLevel.max - (m.lb || 0)}.`, 'Купить', 'btn-primary');
    if (!ok) return;
    const r = await I().call('bp/level');
    if (r) { N.haptic('success'); N.audio.coin(); }
  }
  function rules() {
    const C = cfg();
    if (!C) return;
    N.haptic('light');
    N.sheet({
      html: `${N.bigIco('ticket', '#ffd27a')}<h2 class="center">Батлпасс</h2>
        <p>Сезон длится ${C.days} дней, в нём ${C.levels} уровней по ${C.xp} опыта. Опыт дают за заход в игру (+${C.login} раз в день),
          задания дня (+${C.taskXp}) и задания сезона (+${C.seasonXp}). Задания дня одни на всех и меняются в полночь по Киеву.</p>
        <p><b>Бесплатная линия</b> есть у всех: каждые 10 уровней Кейс Хинаты, на ${C.levels}-м Кейс Хината+.</p>
        <p><b>Платная линия</b> за ${C.stars} звёзд или ${C.ndn} НДН коинов: ещё кейсы (на 10, 35, 45 и 50-м Хината+), ещё ${C.elite} задания в день,
          уровень котэка, эпический «Мерч Жанульки» (продаётся) и возврат 80% цены НДН коинами каждые 5 уровней.</p>
        <p><b>Кейс Хината+</b> только из пасса: обычных вещей нет, Легендарная выпадает в 7 раз чаще, а окрас или одежду выбираешь сам.</p>
        <p>Пропустил дни, докупи уровень за ${C.buyLevel.ndn} НДН коинов (до ${C.buyLevel.max} за сезон). После ${C.levels}-го уровня
          каждые ${C.after.xp} опыта дают ${C.after.ndn} НДН коинов. Опыт за задания приходит сам, а награды уровней забираешь на этой вкладке. Не забранные не сгорают и придут сами, когда начнётся новый сезон.</p>`,
      actions: [{ label: 'Понятно', cls: 'btn-primary' }],
    });
  }

  /* ---------- вкладка «Пасс» ---------- */
  const left = (t) => {
    const ms = Math.max(0, t - Date.now());
    const d = Math.floor(ms / 864e5), h = Math.floor((ms % 864e5) / 36e5), mi = Math.floor((ms % 36e5) / 6e4);
    return d ? `${d} д ${h} ч` : h ? `${h} ч ${mi} мин` : `${Math.max(1, mi)} мин`;
  };
  /** Когда сменятся задания дня: ближайшая полночь по Киеву (от конца сезона назад). */
  const nextDay = () => { const m = me(); return m.endsAt - (cfg().days - m.dayOf) * 864e5; };
  let root = null, first = true, timer = 0;
  function mount(el) {
    root = el;
    first = true;
    el.innerHTML = '<div id="bpHead"></div><div id="bpTrack"></div><div id="bpTasks"></div>';
    el.addEventListener('click', onClick);
    render();
    tick(true);
    clearInterval(timer);
    timer = setInterval(() => { if (root) renderHead(); }, 30e3);
  }
  function unmount() { if (root) root.removeEventListener('click', onClick); root = null; clearInterval(timer); }
  function onClick(e) {
    if (e.target.closest('[data-login]')) { N.account.openAuth(); return; }
    const b = e.target.closest('[data-bp]');
    if (b) {
      const a = b.dataset.bp;
      if (a === 'all') claim();
      else if (a === 'buy') buySheet();
      else if (a === 'level') buyLevel();
      else if (a === 'rules') rules();
      return;
    }
    const c = e.target.closest('[data-bpc]');
    if (!c) return;
    const [t, l] = c.dataset.bpc.split(':');
    const m = me();
    if (c.classList.contains('ready')) { claim(t, +l); return; }
    N.haptic('light');
    const list = cfg().lines[t][+l].map(textOf).join(' + ');
    if (t === 'p' && !m.paid) { buySheet(); return; }
    if (+l > m.lvl) N.toast(`${esc(list)}: на ${l}-м уровне`);
    else N.toast(`Уже забрано: ${esc(list)}`);
  }
  function render() {
    if (!root) return;
    renderHead(); renderTrack(); renderTasks();
  }
  function renderHead() {
    const box = root && $('#bpHead', root);
    if (!box) return;
    const C = cfg(), m = me();
    if (!I().user()) {
      box.innerHTML = `<section class="bp-head glass"><div class="bp-head__row"><div class="bp-lvl">${ic('ticket')}</div>
        <div class="bp-head__t"><b>Батлпасс</b><span>Задания каждый день, кейсы и вещи за уровни. Нужен аккаунт: прогресс хранится на сервере</span></div></div>
        <button class="btn btn-primary block" data-login>Войти или создать аккаунт</button></section>`;
      return;
    }
    if (!C || !m) { box.innerHTML = '<p class="iv-none">Загружаю…</p>'; return; }
    if (!m.n) { box.innerHTML = `<section class="bp-head glass"><b>Батлпасс скоро</b><p class="iv-sub">Первый сезон начнётся через ${left(m.startsAt)}</p></section>`; return; }
    const max = m.lvl >= C.levels;
    const inLvl = max ? (m.xp - C.levels * C.xp) % C.after.xp : m.xp - m.lvl * C.xp;
    const need = max ? C.after.xp : C.xp;
    const ready = readyCount();
    box.innerHTML = `<section class="bp-head glass${m.paid ? ' paid' : ''}">
      <div class="bp-head__top"><span class="bp-season">${ic('ticket')} Сезон ${m.n}</span><span class="bp-left">${ic('clock')} ещё ${left(m.endsAt)}</span>
        <button class="icon-btn bp-info" data-bp="rules" aria-label="Как это работает">${ic('info')}</button></div>
      <div class="bp-head__row">
        <div class="bp-lvl"><b>${m.lvl}</b><small>уровень</small>
          ${!max && (m.lb || 0) < C.buyLevel.max ? `<button class="bp-lvlbuy" data-bp="level" aria-label="Купить уровень за ${C.buyLevel.ndn} НДН коинов">${ic('plus')}</button>` : ''}</div>
        <div class="bp-head__t"><b>${max ? 'Все уровни пройдены!' : `До ${m.lvl + 1}-го уровня`}</b>
          <div class="bar"><i style="width:${Math.min(100, (inLvl / need) * 100)}%"></i></div>
          <span>${max ? `${inLvl} / ${need} опыта до бонуса: ${C.after.ndn} НДН коинов` : `${inLvl} / ${need} опыта`}</span></div>
      </div>
      <div class="bp-head__btns">
        ${ready ? `<button class="btn btn-primary bp-all" data-bp="all">${ic('gift')} Забрать всё · ${ready}</button>` : ''}
        ${m.paid ? `<span class="bp-paid">${ic('starf')} Платный пасс</span>` : `<button class="btn lg-btn bp-buy" data-bp="buy">${ic('starf')} Платный пасс</button>`}
      </div>
    </section>`;
  }
  function cell(t, l) {
    const m = me(), list = cfg().lines[t][l];
    const main = list.find((x) => x[0] === 'item') || list.find((x) => x[0] === 'case') || list[0];
    const L = look(main);
    const extra = list.filter((x) => x !== main).map((x) => { const e = look(x); return `<em style="--c:${e.c}">${e.i}${esc(e.t)}</em>`; }).join('');
    const got = (t === 'f' ? m.cf : m.cp).includes(l);
    const lock = t === 'p' && !m.paid;
    const st = got ? 'got' : l <= m.lvl && !lock ? 'ready' : l <= m.lvl ? 'open' : 'far';
    return `<button class="bp-cell ${st}${L.big ? ' big' : ''}${lock ? ' lock' : ''}" data-bpc="${t}:${l}" style="--c:${L.c}" type="button">
      <span class="bp-cell__i">${L.i}</span><b>${esc(L.t)}</b><small>${esc(L.s)}</small>${extra ? `<span class="bp-cell__x">${extra}</span>` : ''}
      ${got ? `<i class="bp-cell__ok">${ic('check')}</i>` : lock ? `<i class="bp-cell__lk">${ic('lock')}</i>` : ''}</button>`;
  }
  function renderTrack() {
    const box = root && $('#bpTrack', root);
    if (!box) return;
    const C = cfg(), m = me();
    if (!live()) { box.innerHTML = ''; return; }
    const keep = $('.bp-track', box);
    const sx = keep ? keep.scrollLeft : 0;
    let cols = '';
    for (let l = 1; l <= C.levels; l++) {
      cols += `<div class="bp-col${l <= m.lvl ? ' on' : ''}${l === m.lvl + 1 ? ' next' : ''}" data-l="${l}">${cell('f', l)}<span class="bp-node"><b>${l}</b></span>${cell('p', l)}</div>`;
    }
    box.innerHTML = `<div class="bp-trackwrap"><span class="bp-lab">Бесплатно</span><span class="bp-lab bp-lab--p">${m.paid ? 'Платно' : `${ic('lock')} Платно`}</span>
      <div class="bp-track">${cols}<div class="bp-col bp-end"><span class="bp-end__t">${ic('trophy')}<b>после ${C.levels}-го</b><small>${C.after.ndn} НДН коинов за каждые ${C.after.xp} опыта</small></span></div></div></div>`;
    const tr = $('.bp-track', box);
    if (first) {
      first = false;
      // к первой награде, которую можно забрать, иначе к текущему уровню
      const rd = $('.bp-cell.ready', tr);
      const col = rd ? rd.closest('.bp-col') : $(`.bp-col[data-l="${Math.max(1, Math.min(C.levels, m.lvl))}"]`, tr);
      if (col) tr.scrollLeft = col.offsetLeft - (rd ? 12 : tr.clientWidth / 2 - col.offsetWidth / 2);
    } else tr.scrollLeft = sx;
  }
  const fmtv = (v) => (v >= 10000 ? short(v) : fmt(v));
  function taskRow(t, xp, done, lock, season) {
    const v = Math.min(t.n, progress(t, season));
    return `<div class="bp-task${done ? ' done' : ''}${lock ? ' lock' : ''}">
      <span class="bp-task__ic">${done ? ic('check') : lock ? ic('lock') : ''}</span>
      <div class="t"><b>${esc(t.t)}</b>${t.n === 1 ? '' : `<div class="bar"><i style="width:${done ? 100 : Math.min(100, (v / t.n) * 100)}%"></i></div>
        <span>${done ? 'Готово' : `${fmtv(v)} / ${fmtv(t.n)}`}</span>`}</div>
      <span class="bp-xp">+${xp}</span></div>`;
  }
  function renderTasks() {
    const box = root && $('#bpTasks', root);
    if (!box) return;
    if (!live()) { box.innerHTML = ''; return; }
    const C = cfg(), m = me(), T = taskMap();
    const sDone = m.sd.length;
    // выполненные вниз, порядок остальных не меняется
    const down = (list, isDone) => list.filter((x) => !isDone(x)).concat(list.filter(isDone));
    box.innerHTML = `
      <h2 class="section-title bp-h">Задания дня <small>новые через ${left(nextDay())}</small></h2>
      <div class="bp-tasks glass">
        ${down([null, ...m.tasks.daily], (id) => (id ? m.dd.includes(id) : m.login))
          .map((id) => (id ? taskRow(T[id], C.taskXp, m.dd.includes(id), false, false) : taskRow({ t: 'Зайти в игру', n: 1, c: 'login' }, C.login, m.login, false, false))).join('')}
        <div class="bp-elite">${ic('starf')} ${m.paid ? 'Для платного пасса' : 'Для платного пасса, откроются после покупки'}</div>
        ${down(m.tasks.elite, (id) => m.paid && m.dd.includes(id)).map((id) => taskRow(T[id], C.taskXp, m.paid && m.dd.includes(id), !m.paid, false)).join('')}
      </div>
      <h2 class="section-title bp-h">Задания сезона <small>${sDone} из ${C.season.length}</small></h2>
      <div class="bp-tasks glass">${down(C.season, (t) => m.sd.includes(t.id)).map((t) => taskRow(t, C.seasonXp, m.sd.includes(t.id), false, true)).join('')}</div>`;
  }

  /* ---------- плашка в лобби ---------- */
  function ctaHtml() {
    if (!live()) return '';
    const C = cfg(), m = me(), ready = readyCount();
    const max = m.lvl >= C.levels;
    const pct = max ? 100 : Math.min(100, ((m.xp - m.lvl * C.xp) / C.xp) * 100);
    return `<a class="promo glass bp-cta" href="#/cases" data-bp-go>
      <span class="bp-cta__lvl"><b>${m.lvl}</b></span>
      <div class="t"><b>Батлпасс · сезон ${m.n}</b><span>${ready ? `Награды ждут: ${ready}` : max ? 'Все уровни пройдены' : `ур. ${m.lvl} из ${C.levels} · ещё ${left(m.endsAt)}`}</span>
        <i class="bp-cta__bar"><i style="width:${pct}%"></i></i></div>
      ${ready ? '<span class="bp-dot"></span>' : ''}${ic('chev')}</a>`;
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-bp-go]');
    if (!a) return;
    e.preventDefault();
    if (N.cases) N.cases.tab('pass');
  });

  /* ---------- уведомления: опыт и уровни ---------- */
  let prev = null;
  function notify(a, b) {
    if (!a || !b || !b.n || a.n !== b.n) return;
    const C = cfg(), T = taskMap();
    if (!a.login && b.login) N.toast(`${ic('ticket', 'ti')} Батлпасс: <b>+${C.login} опыта</b> за вход`, 'win');
    const fresh = [...b.dd.filter((x) => !a.dd.includes(x)), ...b.sd.filter((x) => !a.sd.includes(x))];
    for (const id of fresh.slice(0, 2)) if (T[id]) N.toast(`${ic('check', 'ti')} Задание выполнено: <b>${esc(T[id].t)}</b> · +${b.sd.includes(id) && !a.sd.includes(id) ? C.seasonXp : C.taskXp} опыта`, 'win long');
    if (b.lvl > a.lvl) {
      N.toast(`${ic('ticket', 'ti')} Батлпасс: <b>уровень ${b.lvl}</b>, награда ждёт во вкладке «Кейсы»`, 'win long');
      N.audio.win(); N.haptic('success');
    }
  }
  function changed() {
    const b = me();
    notify(prev, b);
    prev = b ? JSON.parse(JSON.stringify(b)) : null;
    const cta = document.getElementById('lBp');
    if (cta) cta.innerHTML = ctaHtml();
    const ready = readyCount() > 0;
    const dot = document.querySelector('.tabbar [data-tab="cases"]');
    if (dot) dot.classList.toggle('has-dot', ready);
    const seg = document.querySelector('#csSeg [data-cs="pass"]');
    if (seg) seg.classList.toggle('has-dot', ready);
    if (root) render();
  }
  function init() {
    if (!I()) return;
    I().onChange(changed);
    changed();
    // первый заход за день — опыт за вход
    setTimeout(() => tick(true), 2500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else setTimeout(init, 0);

  N.bp = { track, record, tick, mount, unmount, rules, ctaHtml, readyCount, applyRewards, claim };
})();
