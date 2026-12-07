/* Вкладка «Кейсы»: НДН коины за сегодня, кейсы, обмен монет, эксклюзивы за звёзды — и открытие кейса.
   Сверху переключатель «Кейсы | Пасс | Рынок»: батлпасс — bp.js, рынок — market.js (монтируются, только когда открыты).
   Открытие: коробка трясётся и раскрывается, лента с вещами крутится и замедляется, выпавшая вещь
   показывается крупно в цвете своего качества. ×10: коробка раскрывается, десять карточек переворачиваются по очереди,
   лучшая — последней. Кейс с pick (Хината+) сначала спрашивает: окрас или одежда.
   Выпавшее выбирает сервер (inv.mjs), анимация — только показ.
   Шансы, цены, цвета коробок — в каталоге (netlify/functions/api/catalog.mjs). */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  const { $, $$, esc, ic, fmt, short } = N;
  const I = () => N.inv;
  const cat = () => I().cat;
  const inv = () => I().state;
  const pct = (p) => (p * 100 >= 10 ? Math.round(p * 100) : Math.round(p * 1000) / 10).toString().replace('.', ',') + '%';

  /* ---------- картинка кейса: коробка в цветах кейса (look в каталоге) ---------- */
  let artN = 0;
  function caseArt(c, big) {
    const L = c.look || { c1: '#b07bff', c2: '#4a22c9', accent: '#ffd27a' };
    const k = 'ca' + ++artN;
    return `<svg class="case-art${big ? ' big' : ''}" viewBox="0 0 160 140" aria-hidden="true">
      <defs>
        <linearGradient id="${k}b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${L.c1}"/><stop offset="1" stop-color="${L.c2}"/></linearGradient>
        <linearGradient id="${k}l" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".35" stop-color="${L.c1}"/><stop offset="1" stop-color="${L.c2}"/></linearGradient>
        <radialGradient id="${k}g" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${L.c1}" stop-opacity=".55"/><stop offset="1" stop-color="${L.c1}" stop-opacity="0"/></radialGradient>
      </defs>
      <ellipse cx="80" cy="78" rx="74" ry="60" fill="url(#${k}g)"/>
      <ellipse cx="80" cy="128" rx="54" ry="7" fill="#000" opacity=".45"/>
      <g class="case-body">
        <rect x="26" y="58" width="108" height="66" rx="10" fill="url(#${k}b)"/>
        <rect x="26" y="58" width="108" height="14" rx="7" fill="#fff" opacity=".14"/>
        <rect x="72" y="58" width="16" height="66" fill="${L.accent}"/>
        <rect x="72" y="58" width="5" height="66" fill="#fff" opacity=".35"/>
        <circle cx="80" cy="96" r="12" fill="${L.c2}" stroke="${L.accent}" stroke-width="3"/>
        <path d="M80 88.5l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5-3.6-3.5 5-.7z" fill="${L.accent}"/>
      </g>
      <g class="case-lid">
        <rect x="18" y="38" width="124" height="24" rx="8" fill="url(#${k}l)"/>
        <rect x="70" y="38" width="20" height="24" fill="${L.accent}"/>
        <path d="M80 38c-10-14-27-12-24-2 2 6 14 6 24 2zM80 38c10-14 27-12 24-2-2 6-14 6-24 2z" fill="${L.accent}"/>
        <circle cx="80" cy="37" r="5" fill="${L.accent}" stroke="#fff" stroke-opacity=".5"/>
      </g>
      <path class="case-spark" d="M136 26l2 5 5 2-5 2-2 5-2-5-5-2 5-2zM22 44l1.5 3.5 3.5 1.5-3.5 1.5L22 54l-1.5-3.5L17 49l3.5-1.5z" fill="#fff" opacity=".8"/>
    </svg>`;
  }

  /* ---------- полоса шансов ---------- */
  function oddsHtml(c) {
    return `<div class="cs-odds">${c.odds.map((p, q) => `<i style="--q:${I().qual(q).color};flex-grow:${Math.max(p * 100, 2.5)}"></i>`).join('')}</div>
      <div class="cs-odds-l">${c.odds.map((p, q) => p > 0 ? `<span style="--q:${I().qual(q).color}"><i></i>${esc(I().qual(q).name)} <b>${pct(p)}</b></span>` : '').join('')}</div>`;
  }
  /** Гарант: полоска на каждое качество — сколько кейсов уже без него и сколько осталось. */
  const pityHtml = (id, c) => {
    const st = inv();
    if (!c.pity || !st) return '';
    return `<div class="cs-pity">${Object.entries(c.pity).map(([q, n]) => {
      const done = (st.pity[id] || {})[q] || 0, Q = I().qual(+q);
      return `<div class="cs-pity__r" style="--q:${Q.color}"><span>Гарант: ${esc(Q.name)}</span><div class="bar"><i style="width:${Math.min(100, (done / n) * 100)}%"></i></div><em>через ${n - done}</em></div>`;
    }).join('')}</div>`;
  };

  /* ---------- «Что внутри» ---------- */
  function contents(id) {
    const c = cat().cases[id];
    const pool = cat().items.filter((x) => x.pool.includes(c.pool));
    N.haptic('light');
    N.sheet({
      html: `<div class="cs-what">${caseArt(c)}</div><h2 class="center">${esc(c.name)}</h2>
        <p class="center">${esc(c.desc)}</p>
        <div class="cs-qlist">${c.odds.map((p, q) => `<div style="--q:${I().qual(q).color}"><i></i><b>${esc(I().qual(q).name)}</b><span>${pct(p)}</span></div>`).join('')}</div>
        ${c.pity ? `<p class="center iv-sub">Гарант: ${Object.entries(c.pity).map(([q, n]) => `${esc(I().qual(+q).name)} или лучше не реже раза в ${n}`).join(', ')}.</p>` : ''}
        ${c.guarantee ? `<p class="center iv-sub">${esc(I().qual(c.guarantee.q).name)} или лучше хотя бы раз за ${c.guarantee.within} открытий.</p>` : ''}
        <h3 class="cs-h3">Может выпасть · ${pool.length}</h3>
        <div class="iv-grid cs-pool">${pool.map((x) => I().itemCard({ u: x.id, it: x.id, q: 0, lvl: 0 }, { plain: true, attr: 'tabindex="-1" style="--q:#5b5b66"' })).join('')}</div>
        <p class="iv-sub center">Качество, состояние и подстаты у каждой вещи выпадают заново.</p>`,
      actions: [{ label: 'Понятно' }],
    });
  }

  /* ---------- открытие ---------- */
  let busy = false;
  let live = null;   // закрыть открытое окно кейса (при уходе со вкладки)
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const many = () => cat().openMany || 10;
  /** Сколько НДН коинов стоит открыть n штук (бесплатные открытия идут первыми). */
  const costOf = (id, n) => { const c = cat().cases[id], st = inv(); return Math.max(0, n - ((st && st.free && st.free[id]) || 0)) * c.price; };
  function canOpen(id, n = 1) {
    const c = cat().cases[id], st = inv();
    if (!st) return false;
    if (c.limit && (st.opened[id] || 0) + n > c.limit) { N.toast('Этот кейс больше не открыть'); return false; }
    if (st.items.length + n > cat().invMax) { N.toast('Инвентарь полон, разбери лишнее в «Котэке»', 'lose'); return false; }
    const free = (st.free && st.free[id]) || 0;
    if (c.pass && free < n) { N.toast('Этот кейс только из батлпасса'); setTab('pass'); return false; }
    const cost = costOf(id, n);
    if (st.coins < cost) {
      N.haptic('error');
      N.toast(`Не хватает ${cost - st.coins} НДН коинов`, 'lose');
      return false;
    }
    return true;
  }
  /** Кейс с выбором слота: окрас или одежда. */
  function chooseSlot(c) {
    const sl = cat().slots;
    return N.sheet({
      html: `<div class="cs-what">${caseArt(c)}</div><h2 class="center">${esc(c.name)}</h2>
        <p class="center">Что ищем? Шансы те же, но выпадет вещь только из этого слота.</p>
        <div class="cs-pick">${Object.keys(sl).map((k) => `<button class="btn btn-glass" data-slot="${k}">${ic(k === 'skin' ? 'cat' : 'gift')}<b>${esc(sl[k].name)}</b></button>`).join('')}</div>`,
      actions: [{ label: 'Отмена', value: null }],
      onOpen(wrap, close) {
        wrap.addEventListener('click', (e) => { const b = e.target.closest('[data-slot]'); if (b) close(b.dataset.slot); });
      },
    });
  }
  /** Лента: случайные вещи пула со случайным качеством; выигрыш — на позиции WIN. */
  function stripCards(c, win, n, WIN) {
    const pool = cat().items.filter((x) => x.pool.includes(c.pool));
    const pickQ = () => { let r = Math.random(); for (let i = 0; i < c.odds.length; i++) { r -= c.odds[i]; if (r < 0) return i; } return 0; };
    return Array.from({ length: n }, (_, i) => {
      const x = i === WIN ? win : { it: pool[Math.floor(Math.random() * pool.length)].id, q: pickQ() };
      const it = I().item(x.it) || { name: '' }, q = I().qual(x.q);
      const th = N.kotek.artUrl(x.it, true);
      return `<div class="co-card" style="--q:${q.color}"><span class="co-card__img">${th ? `<img src="${th}" alt="" decoding="async">` : ''}</span>
        <span class="co-card__n">${esc(it.name)}</span><i class="co-card__bar"></i></div>`;
    }).join('');
  }

  async function openCase(id, slot) {
    if (busy || !cat() || !inv() || !canOpen(id)) return;
    const c = cat().cases[id];
    if (c.pick && !slot) {
      slot = await chooseSlot(c);
      if (!slot) return;
      return openCase(id, slot);
    }
    busy = true;
    const L = c.look || {};
    const ov = document.createElement('div');
    ov.className = 'co s-box';
    ov.style.cssText = `--c1:${L.c1 || '#b07bff'};--c2:${L.c2 || '#4a22c9'};--ac:${L.accent || '#ffd27a'}`;
    const sparks = Array.from({ length: 14 }, () => `<i style="--x:${(Math.random() * 100).toFixed(1)}%;--d:${(2.6 + Math.random() * 2.8).toFixed(2)}s;--w:${(-Math.random() * 5).toFixed(2)}s;--s:${(0.6 + Math.random() * 0.9).toFixed(2)}"></i>`).join('');
    ov.innerHTML = `<div class="co-bg"></div><div class="co-sparks">${sparks}</div><div class="co-flash"></div>
      <div class="co-top"><b>${esc(c.name)}</b><span class="co-status">Открываем…</span></div>
      <div class="co-stage">
        <div class="co-box">${caseArt(c, true)}</div>
        <div class="co-roul"><div class="co-track"><div class="co-strip"></div></div><i class="co-mark"></i></div>
        <div class="co-res"></div>
      </div>
      <button class="co-skip" type="button">Пропустить</button>`;
    document.body.appendChild(ov);
    ov.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
    requestAnimationFrame(() => ov.classList.add('in'));
    N.haptic('medium');

    let skip = false, done = false, gone = false, raf = 0;
    const status = $('.co-status', ov);
    const finish = () => { if (done) return; done = true; cancelAnimationFrame(raf); };
    $('.co-skip', ov).addEventListener('click', () => { skip = true; N.haptic('light'); });
    const close = () => {
      if (gone) return;
      gone = true; live = null;
      finish();
      ov.classList.remove('in');
      ov.classList.add('out');
      setTimeout(() => ov.remove(), 320);
      busy = false;
      document.removeEventListener('keydown', onKey);
    };
    const onKey = (e) => { if (e.key === 'Escape' && ov.classList.contains('s-res')) close(); };
    document.addEventListener('keydown', onKey);
    live = () => { skip = true; close(); };

    // сервер выбирает вещь, пока коробка трясётся
    const shake = (async () => {
      await wait(450);
      ov.classList.add('shake');
      for (let i = 0; i < 5 && !skip; i++) { N.audio.thunk(); N.haptic('light'); await wait(190 - i * 18); }
    })();
    const [r] = await Promise.all([I().call('inv/open', { case: id, ...(slot ? { slot } : {}) }, { quiet: true }).then((x) => x || { error: true }), shake]);
    if (gone) return;   // ушли со вкладки — вещь уже в инвентаре, окно закрыто
    if (!r || r.error || !r.item) {
      close();
      N.toast('Не получилось открыть кейс. Проверь интернет и попробуй ещё', 'lose');
      return;
    }
    const win = r.item;
    N.kotek.warm([win.it], true);   // пока крутится лента, большая картинка выпавшей вещи уже скачается

    // коробка раскрывается
    ov.classList.remove('shake');
    ov.classList.add('burst');
    N.audio.cash();
    N.audio.whoosh();
    N.haptic('heavy');
    await wait(skip ? 0 : 420);
    if (gone) return;

    // лента
    const track = $('.co-track', ov), strip = $('.co-strip', ov);
    const CW = Math.round(Math.min(156, Math.max(118, innerWidth / 3.2)));
    const COUNT = 52, WIN = 44;
    strip.style.setProperty('--cw', CW + 'px');
    strip.innerHTML = stripCards(c, win, COUNT, WIN);
    ov.classList.remove('s-box', 'burst');
    ov.classList.add('s-spin');
    status.textContent = 'Крутится…';
    const view = track.clientWidth;
    const jitter = (Math.random() - 0.5) * CW * 0.6;
    const target = WIN * CW + CW / 2 - view / 2 + jitter;
    const over = (jitter >= 0 ? -1 : 1) * CW * 0.1;           // чуть проезжает и возвращается — как настоящая рулетка
    const cards = $$('.co-card', strip);
    let hot = -1, lastTick = 0, lastHap = 0;
    const at = (x) => {
      strip.style.transform = `translate3d(${(-x).toFixed(1)}px,0,0)`;
      const idx = Math.floor((x + view / 2) / CW);
      if (idx !== hot) {
        if (cards[hot]) cards[hot].classList.remove('hot');
        if (cards[idx]) cards[idx].classList.add('hot');
        hot = idx;
        const t = performance.now();
        if (t - lastTick > 28) { N.audio.tick(); lastTick = t; }
        // вибрация — только когда лента уже медленная, иначе телефон жужжит без остановки
        if (x > target * 0.8 && t - lastHap > 70) { N.haptic('light'); lastHap = t; }
      }
    };
    const DUR = 5600, BACK = 380;
    await new Promise((res) => {
      const t0 = performance.now();
      const step = (now) => {
        if (skip || gone) { at(target); res(); return; }
        const t = (now - t0) / DUR;
        if (t < 1) { at((target + over) * (1 - Math.pow(1 - t, 4))); raf = requestAnimationFrame(step); return; }
        const b = Math.min(1, (now - t0 - DUR) / BACK);
        const e = b < 0.5 ? 2 * b * b : 1 - Math.pow(-2 * b + 2, 2) / 2;
        at(target + over * (1 - e));
        if (b < 1) raf = requestAnimationFrame(step); else res();
      };
      raf = requestAnimationFrame(step);
    });
    if (gone) return;
    if (cards[WIN]) cards[WIN].classList.add('win');
    N.haptic('medium');
    await wait(skip ? 0 : 650);
    if (gone) return;
    reveal(ov, win, id, close, slot);
  }

  /* ---------- ×10: коробка раскрывается, десять карточек переворачиваются по очереди ---------- */
  async function openMany(id) {
    const n = many();
    if (busy || !cat() || !inv() || !canOpen(id, n)) return;
    busy = true;
    const c = cat().cases[id], L = c.look || {};
    const ov = document.createElement('div');
    ov.className = 'co co-many s-box';
    ov.style.cssText = `--c1:${L.c1 || '#b07bff'};--c2:${L.c2 || '#4a22c9'};--ac:${L.accent || '#ffd27a'}`;
    const sparks = Array.from({ length: 14 }, () => `<i style="--x:${(Math.random() * 100).toFixed(1)}%;--d:${(2.6 + Math.random() * 2.8).toFixed(2)}s;--w:${(-Math.random() * 5).toFixed(2)}s;--s:${(0.6 + Math.random() * 0.9).toFixed(2)}"></i>`).join('');
    ov.innerHTML = `<div class="co-bg"></div><div class="co-sparks">${sparks}</div><div class="co-flash"></div>
      <div class="co-top"><b>${esc(c.name)} ×${n}</b><span class="co-status">Открываем…</span></div>
      <div class="co-stage"><div class="co-box">${caseArt(c, true)}</div><div class="co-grid"></div></div>
      <button class="co-skip" type="button">Пропустить</button>`;
    document.body.appendChild(ov);
    ov.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
    requestAnimationFrame(() => ov.classList.add('in'));
    N.haptic('medium');
    let skip = false, gone = false;
    const status = $('.co-status', ov);
    $('.co-skip', ov).addEventListener('click', () => { skip = true; N.haptic('light'); });
    const close = () => {
      if (gone) return;
      gone = true; live = null;
      ov.classList.remove('in'); ov.classList.add('out');
      setTimeout(() => ov.remove(), 320);
      busy = false;
      document.removeEventListener('keydown', onKey);
    };
    const onKey = (e) => { if (e.key === 'Escape' && ov.classList.contains('s-res')) close(); };
    document.addEventListener('keydown', onKey);
    live = () => { skip = true; close(); };
    const shake = (async () => {
      await wait(450);
      ov.classList.add('shake');
      for (let i = 0; i < 6 && !skip; i++) { N.audio.thunk(); N.haptic('light'); await wait(170 - i * 14); }
    })();
    const [r] = await Promise.all([I().call('inv/open', { case: id, n }, { quiet: true }), shake]);
    if (gone) return;
    if (!r || !r.items) {
      close();
      N.toast('Не получилось открыть кейсы. Проверь интернет и попробуй ещё', 'lose');
      return;
    }
    // лучшие — в конце: так интереснее
    const list = r.items.slice().sort((a, b) => a.q - b.q || a.lvl - b.lvl);
    for (const x of list) if (x.q >= 3 && N.kotek) N.kotek.warm([x.it], true);
    ov.classList.remove('shake');
    ov.classList.add('burst');
    N.audio.cash(); N.audio.whoosh(); N.haptic('heavy');
    await wait(skip ? 0 : 420);
    if (gone) return;
    ov.classList.remove('s-box', 'burst');
    ov.classList.add('s-grid');
    status.textContent = 'Выпало';
    const grid = $('.co-grid', ov);
    grid.innerHTML = list.map((x, i) => {
      const it = I().item(x.it) || { name: '' }, q = I().qual(x.q), th = N.kotek.artUrl(x.it, true);
      return `<button class="co-g q${x.q}" style="--q:${q.color};--i:${i}" data-u="${x.u}" type="button"><span class="co-g__in">
        <span class="co-g__back">${ic('case')}</span>
        <span class="co-g__face"><span class="co-g__img">${th ? `<img src="${th}" alt="" decoding="async">` : ''}</span><b>${esc(it.name)}</b><small>${esc(q.name)}</small></span>
      </span></button>`;
    }).join('');
    const cards = $$('.co-g', grid);
    for (let i = 0; i < cards.length; i++) {
      if (!skip) await wait(i === cards.length - 1 && list[i].q >= 3 ? 520 : 170);
      if (gone) return;
      cards[i].classList.add('flip');
      const q = list[i].q;
      if (!skip) {
        if (q >= 3) { N.audio.reveal(q); N.haptic('success'); const rc = cards[i].getBoundingClientRect(); N.fx.burst(rc.left + rc.width / 2, rc.top + rc.height / 2, q >= 4 ? 120 : 60); }
        else { N.audio.tick(); N.haptic('light'); }
      }
    }
    const best = list[list.length - 1];
    if (skip && best.q >= 3) { N.audio.reveal(best.q); N.haptic('success'); }
    ov.style.setProperty('--q', I().qual(best.q).color);
    ov.classList.add('q' + best.q);
    $('.co-skip', ov).hidden = true;
    ov.classList.add('s-res');
    const byQ = cat().qualities.map((q, i) => [q, list.filter((x) => x.q === i).length]).filter(([, k]) => k);
    const st = inv(), left = !c.limit || (st && (st.opened[id] || 0) + n <= c.limit);
    const cost = costOf(id, n);
    const res = document.createElement('div');
    res.className = 'co-gres';
    res.innerHTML = `<div class="co-gq">${byQ.map(([q, k]) => `<span style="--q:${q.color}"><i></i>${esc(q.name)} ×${k}</span>`).join('')}</div>
      <div class="co-acts">
        ${left ? `<button class="btn btn-glass" data-co="again">Ещё ×${n} · ${cost ? `${I().ndn()}${cost}` : 'бесплатно'}</button>` : ''}
        <button class="btn btn-primary" data-co="close">Забрать в инвентарь</button>
      </div>`;
    $('.co-stage', ov).appendChild(res);
    ov.addEventListener('click', (e) => {
      const g = e.target.closest('.co-g.flip');
      if (g && ov.classList.contains('s-res')) { N.haptic('light'); I().openItem(g.dataset.u); return; }
      const b = e.target.closest('[data-co]');
      if (!b) return;
      if (b.dataset.co === 'again') { close(); setTimeout(() => { if (N.current === 'cases') openMany(id); }, 340); }
      else close();
    });
  }

  function reveal(ov, x, caseId, close, slot) {
    const it = I().item(x.it), q = I().qual(x.q), c = cat().cases[caseId];
    const sl = cat().slots[it.slot];
    ov.style.setProperty('--q', q.color);
    ov.classList.remove('s-box', 's-spin');
    ov.classList.add('s-res', 'q' + x.q);
    $('.co-skip', ov).hidden = true;
    $('.co-status', ov).textContent = 'Выпало';
    const rows = [[cat().stats[sl.main].name, x.m, true], ...(x.subs || []).map(([st, v]) => [cat().stats[st].name, v])];
    const st = inv();
    const free = (st && st.free && st.free[caseId]) || 0;
    const left = (!c.limit || (st && (st.opened[caseId] || 0) < c.limit)) && (!c.pass || free > 0);
    $('.co-res', ov).innerHTML = `
      <div class="co-hero"><i class="co-rays"></i><div class="co-item">${N.kotek.catHtml({ ...I().wornIds(), [it.slot]: x.it })}</div></div>
      <div class="co-q">${esc(q.name)}</div>
      <h2 class="co-name">${esc(it.name)}</h2>
      <p class="co-wear">${esc(I().wear(x.w).name)} · ${esc(sl.name.toLowerCase())}</p>
      <div class="co-stats">${rows.map(([n, v, main], i) => `<div class="${main ? 'main' : ''}" style="--i:${i}"><span>${esc(n)}</span><b>+${I().num1(v)}%</b></div>`).join('')}</div>
      <div class="co-acts">
        <button class="btn btn-primary" data-co="wear">Надеть</button>
        ${left ? `<button class="btn btn-glass" data-co="again">Ещё раз · ${free ? 'бесплатно' : `${I().ndn()}${c.price}`}</button>` : ''}
      </div>
      <button class="co-close" data-co="close" type="button">Забрать в инвентарь</button>`;
    N.audio.reveal(x.q);
    if (x.q >= 4) { N.haptic('success'); N.fx.burst(innerWidth / 2, innerHeight * 0.32, 180); setTimeout(() => N.fx.burst(innerWidth * 0.25, innerHeight * 0.5, 90), 350); setTimeout(() => N.fx.burst(innerWidth * 0.75, innerHeight * 0.5, 90), 600); }
    else if (x.q === 3) { N.haptic('success'); N.fx.burst(innerWidth / 2, innerHeight * 0.32, 110); }
    else if (x.q === 2) { N.haptic('success'); N.fx.burst(innerWidth / 2, innerHeight * 0.32, 50); }
    else N.haptic('light');
    $('.co-res', ov).addEventListener('click', async (e) => {
      const b = e.target.closest('[data-co]');
      if (!b) return;
      const a = b.dataset.co;
      if (a === 'wear') { close(); await I().equip(it.slot, x.u); N.toast(`Надето: <b style="color:${q.color}">${esc(it.name)}</b>`, 'win'); }
      else if (a === 'again') { close(); setTimeout(() => { if (N.current === 'cases') openCase(caseId, c.pick ? null : slot); }, 340); }
      else close();
    });
  }

  /* ---------- вкладка ---------- */
  let root = null, off = null, offBal = null;
  function mount(el) {
    root = el;
    el.innerHTML = `
      <div class="ghead"><h1>${TITLE[csTab]}</h1><span class="cs-hbal" id="csBal"></span><button class="icon-btn glass" data-rules aria-label="Как это работает">${ic('info')}</button></div>
      <div class="seg cs-seg" id="csSeg">${Object.entries(SEG).map(([k, t]) => `<button data-cs="${k}" class="${csTab === k ? 'on' : ''}${k === 'pass' && N.bp && N.bp.readyCount() ? ' has-dot' : ''}">${t}${k === 'pass' ? '<i class="seg-dot"></i>' : ''}</button>`).join('')}</div>
      <div id="csCases"${csTab !== 'cases' ? ' hidden' : ''}>
        <div id="csTop"></div>
        <h2 class="section-title">Кейсы</h2>
        <div class="cs-list" id="csList"></div>
        <h2 class="section-title">Обмен монет</h2>
        <div id="csEx"></div>
        <div id="csStar"></div>
        <div id="csInv"></div>
      </div>
      <div id="csPass"${csTab === 'pass' ? '' : ' hidden'}></div>
      <div id="csMarket"${csTab === 'market' ? '' : ' hidden'}></div>`;
    $('#csSeg', el).addEventListener('click', (e) => {
      const b = e.target.closest('[data-cs]');
      if (!b || b.dataset.cs === csTab) return;
      setTab(b.dataset.cs);
      N.haptic('light');
    });
    if (csTab === 'market' && N.market) N.market.mount($('#csMarket', el));
    if (csTab === 'pass' && N.bp) N.bp.mount($('#csPass', el));
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-login]')) { N.account.openAuth(); return; }
      const o = e.target.closest('[data-open]');
      if (o) { if (!I().user()) N.account.openAuth(); else openCase(o.dataset.open); return; }
      const o10 = e.target.closest('[data-open10]');
      if (o10) { if (!I().user()) N.account.openAuth(); else openMany(o10.dataset.open10); return; }
      if (e.target.closest('[data-to-pass]')) { setTab('pass'); N.haptic('light'); return; }
      const w = e.target.closest('[data-what]');
      if (w) { contents(w.dataset.what); return; }
      if (e.target.closest('[data-ex]')) { I().exchange(); return; }
      const x2 = e.target.closest('[data-x2]');
      if (x2) { if (N.stars) N.stars.buy(x2.dataset.x2); return; }
      const mb = e.target.closest('[data-mod-buy]');
      if (mb) { modBuy(mb.dataset.modBuy); return; }
      const sb = e.target.closest('[data-star-buy]');
      if (sb) { if (N.stars) N.stars.buy('item_' + sb.dataset.starBuy); return; }
      const sp = e.target.closest('[data-star]');
      if (sp) starPreview(sp.dataset.star);
    });
    $('[data-rules]', el).addEventListener('click', () => {
      if (csTab === 'market' && N.market) { N.market.rules(); return; }
      if (csTab === 'pass' && N.bp) { N.bp.rules(); return; }
      N.haptic('light'); N.sheet({ html: rulesHtml(), actions: [{ label: 'Понятно', cls: 'btn-primary' }] });
    });
    off = I().onChange(render);
    offBal = N.onBalance(() => { if (root) renderEx(); });
    render();
    if (I().user() && !inv()) I().refresh();
  }
  function unmount() { if (live) live(); if (off) off(); if (offBal) offBal(); off = offBal = null; root = null; if (N.market) N.market.unmount(); if (N.bp) N.bp.unmount(); }
  /** Переключатель «Кейсы | Пасс | Рынок»: пасс и рынок монтируются, только когда открыты. */
  const SEG = { cases: 'Кейсы', pass: 'Пасс', market: 'Рынок' };
  const TITLE = { cases: 'Кейсы', pass: 'Батлпасс', market: 'Рынок' };
  let csTab = 'cases';
  function setTab(t) {
    csTab = t;
    if (!root) return;
    $$('#csSeg button', root).forEach((x) => x.classList.toggle('on', x.dataset.cs === t));
    $('.ghead h1', root).textContent = TITLE[t];
    $('#csCases', root).hidden = t !== 'cases';
    $('#csPass', root).hidden = t !== 'pass';
    $('#csMarket', root).hidden = t !== 'market';
    if (t === 'market' && N.market) N.market.mount($('#csMarket', root));
    else if (N.market) { N.market.unmount(); $('#csMarket', root).innerHTML = ''; }
    if (t === 'pass' && N.bp) N.bp.mount($('#csPass', root));
    else if (N.bp) { N.bp.unmount(); $('#csPass', root).innerHTML = ''; }
    window.scrollTo({ top: 0 });
  }

  function render() {
    if (!root) return;
    if (!cat()) { $('#csTop', root).innerHTML = '<p class="iv-none">Загружаю…</p>'; return; }
    renderBal(); renderTop(); renderList(); renderEx(); renderStar(); renderInv();
    if (csTab === 'market' && N.market && $('#mkGrid', root)) N.market.rerender();
  }
  /** Баланс НДН коинов и осколков — одной плашкой в заголовке, одинаково на всех трёх вкладках. */
  function renderBal() {
    const st = inv(), b = $('#csBal', root);
    if (!b) return;
    b.hidden = !st;
    if (st) b.innerHTML = `<span>${I().ndn()}<b>${fmt(st.coins)}</b></span><span class="cs-hbal__sh">${I().shard()}<b>${fmt(st.shards || 0)}</b></span>`;
    b.setAttribute('aria-label', st ? `${st.coins} НДН коинов, ${st.shards || 0} осколков` : '');
  }
  function renderTop() {
    const box = $('#csTop', root);
    if (!I().user()) {
      box.innerHTML = `<section class="cs-bal glass"><div class="cs-bal__row"><span class="cs-bal__ico">${I().ndn()}</span>
        <div class="cs-bal__t"><b>НДН коины</b><span>Войди, чтобы собирать вещи и коины</span></div></div>
        <button class="btn btn-primary block" data-login>Войти или создать аккаунт</button></section>`;
      return;
    }
    const st = inv();
    if (!st) { box.innerHTML = '<p class="iv-none">Загружаю…</p>'; return; }
    const e = cat().earn, d = st.day, t = I().today();
    const chip = (ok, label) => `<span class="cs-chip${ok ? ' ok' : ''}">${ok ? ic('check') : ''}${label}</span>`;
    box.innerHTML = `<section class="cs-bal glass">
      <div class="cs-today"><div class="cs-today__h"><span>Сегодня</span><b>+${t.got} из ${t.max}</b></div>
        <div class="bar"><i style="width:${t.max ? Math.min(100, (t.got / t.max) * 100) : 0}%"></i></div>
        <div class="cs-chips">
          ${chip(st.login.today, `Вход${st.login.streak > 1 ? ` · ${st.login.streak} дн. подряд` : ''}`)}
          ${chip(d.feed >= e.feed.perDay, `Корм ${d.feed}/${e.feed.perDay}`)}
          ${chip(d.toy >= e.toy.perDay, `Игрушка ${d.toy}/${e.toy.perDay}`)}
          ${chip(d.tapGot >= e.tap.perDay, `Тапалка ${d.tapGot}/${e.tap.perDay}`)}
          ${chip(d.ex >= e.exchange.perDay, `Обмен ${d.ex}/${e.exchange.perDay}`)}
        </div></div>
    </section>`;
  }
  function renderList() {
    const st = inv();
    $('#csList', root).innerHTML = Object.entries(cat().cases).filter(([id, c]) => !c.limit || !st || (st.opened[id] || 0) < c.limit).map(([id, c]) => {
      const L = c.look || {};
      const free = (st && st.free && st.free[id]) || 0;
      const left = c.limit && st ? c.limit - (st.opened[id] || 0) : 0;
      const p = pityHtml(id, c);
      const afford = !st || free || st.coins >= c.price;
      const n = many(), ten = !c.pass && c.price > 0 && (!c.limit || left >= n);
      const cost10 = st ? costOf(id, n) : c.price * n;
      const btn = c.pass && !free
        ? '<button class="btn cs-open cs-pass-btn" data-to-pass>Только из батлпасса</button>'
        : `<button class="btn cs-open${afford ? '' : ' cant'}" data-open="${id}">${free ? `${ten ? 'Бесплатно' : 'Открыть бесплатно'} · ещё ${free}` : `Открыть за ${I().ndn()}${c.price}`}</button>`;
      return `<article class="cs-card glass" style="--c1:${L.c1};--c2:${L.c2};--ac:${L.accent}">
        <button class="cs-card__art" data-what="${id}" aria-label="Что внутри: ${esc(c.name)}">${caseArt(c)}</button>
        <div class="cs-card__head">
          <div class="cs-card__h"><b>${esc(c.name)}</b>${left ? `<span class="cs-tag">осталось ${left}</span>` : ''}</div>
          <p>${esc(c.desc)}</p>
        </div>
        <div class="cs-card__more">
          ${oddsHtml(c)}
          ${p}
          <div class="cs-card__btns">
            ${btn}
            ${ten ? `<button class="btn btn-glass cs-ten${!st || st.coins >= cost10 ? '' : ' cant'}" data-open10="${id}">×${n} · ${cost10 ? `${I().ndn()}${cost10}` : 'бесплатно'}</button>` : ''}
            <button class="btn btn-glass cs-what-btn ic-only" data-what="${id}" aria-label="Что внутри">${ic('info')}</button>
          </div>
        </div>
      </article>`;
    }).join('');
  }
  function renderEx() {
    const box = $('#csEx', root);
    if (!box || !cat()) return;
    const e = cat().earn.exchange, st = inv();
    if (!st) { box.innerHTML = `<div class="upg glass"><div class="em" style="--c:#ffb340">${ic('swap')}</div><div class="t"><b>Монеты казино → НДН коины</b><span>${e.perDay} раз в день, каждый следующий обмен вдвое дороже</span></div></div>`; return; }
    const left = e.perDay - st.day.ex, p = I().exPrice();
    const X = cat().exrate || { mult: 2, offers: [] };
    const x2 = st.ex2 > Date.now();
    const each = e.each * (x2 ? X.mult : 1);
    const x2html = x2
      ? `<div class="cs-x2 on glass"><b>Курс ×${X.mult} до ${new Date(st.ex2).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}</b><span>Каждый обмен даёт ${each} НДН коина вместо ${e.each}</span>
          <div class="cs-x2__btns">${X.offers.map((o) => `<button class="btn btn-glass" data-x2="${o.id}">+${o.days} дн. · ${ic('starf')}${o.stars}</button>`).join('')}</div></div>`
      : `<div class="cs-x2 glass"><b>Курс ×${X.mult} за звёзды</b><span>За обмен ${e.each * X.mult} НДН коина вместо ${e.each}, лимит тот же</span>
          <div class="cs-x2__btns">${X.offers.map((o) => `<button class="btn lg-btn" data-x2="${o.id}">${o.days} дней · ${ic('starf')}${o.stars}</button>`).join('')}</div></div>`;
    box.innerHTML = `<div class="upg glass cs-ex">
      <div class="em" style="--c:#ffb340">${ic('swap')}</div>
      <div class="t"><b>${left > 0 ? `${short(p)} монет → ${each} НДН коина` : 'На сегодня обмен закончился'}</b>
        <span class="cs-dots">${Array.from({ length: e.perDay }, (_, i) => `<i class="${i < st.day.ex ? 'on' : ''}"></i>`).join('')}<em>${left > 0 ? `осталось ${left} из ${e.perDay}` : 'завтра снова'}</em></span></div>
      <button class="buy" data-ex ${left > 0 ? '' : 'disabled'}>${left > 0 ? `${N.coin()}${short(p)}` : 'лимит'}</button>
    </div>${X.offers.length ? x2html : ''}`;
    const b = $('[data-ex]', box);
    if (b && left > 0) b.classList.toggle('cant', S.balance < p);
  }
  /* эксклюзивы за звёзды Telegram: выдаются Легендарными, лучшего состояния */
  const starItems = () => cat().items.filter((x) => x.star);
  const hasStar = (id) => !!(inv() && inv().items.some((x) => x.it === id && /^(star|mod):/.test(x.src || '')));
  /* модераторы могут купить эксклюзив за НДН коины: цена в звёздах × modStarRate (сервер проверяет права) */
  const isMod = () => !!(N.account && N.account.isMod && inv());
  const modPrice = (x) => (x.stars || 0) * (cat().modStarRate || 2);
  async function modBuy(id) {
    const x = I().item(id), st = inv();
    if (!x || !st) return;
    const price = modPrice(x);
    if (st.coins < price) { N.haptic('error'); N.toast(`Не хватает ${price - st.coins} НДН коинов`, 'lose'); return; }
    const ok = await N.confirm(`Купить «${esc(x.name)}»?`, `За ${price} НДН коинов, так могут только модераторы (вдвое дороже цены в звёздах). Вещь придёт Легендарной, покупка запишется в журнал модерации.`, 'Купить', 'btn-primary');
    if (!ok) return;
    const r = await I().call('inv/mod-buy', { id });
    if (!r) return;
    N.haptic('success'); N.audio.reveal(4);
    N.fx.burst(innerWidth / 2, innerHeight * 0.4, 120);
    N.toast(`Куплено: <b style="color:${I().qual(4).color}">${esc(x.name)}</b>`, 'win');
  }
  function renderStar() {
    const box = $('#csStar', root);
    if (!N.stars || !starItems().length) { box.innerHTML = ''; return; }
    // крупные карточки в две колонки: картинку легендарной вещи должно быть видно
    const Q = I().qual(4);
    box.innerHTML = `<h2 class="section-title">Эксклюзивы за звёзды</h2><div class="cs-stars">${starItems().map((x) => {
      const th = N.kotek.artUrl(x.id, true), own = hasStar(x.id);
      return `<div class="cs-star glass" style="--q:${Q.color}" data-star="${x.id}" data-art="${x.id}" role="button" tabindex="0" aria-label="${esc(x.name)}">
        <span class="cs-star__img">${th ? `<img src="${th}" alt="" decoding="async">` : ic('star')}</span>
        ${I().pips(4)}<b class="cs-star__n">${esc(x.name)}</b><span class="cs-star__s">${esc(cat().slots[x.slot].name)}</span>
        ${own ? '<button class="buy cs-star__b" disabled>Есть</button>' : `<button class="buy star lg-btn cs-star__b" data-star-buy="${x.id}" aria-label="Купить за звёзды">${ic('starf')}${N.stars.itemPrice(x.id) || x.stars || ''}</button>
          ${isMod() ? `<button class="buy ndn-buy cs-star__b${inv().coins < modPrice(x) ? ' cant' : ''}" data-mod-buy="${x.id}" aria-label="Купить за НДН коины (модераторам)">${I().ndn()}${modPrice(x)}</button>` : ''}`}
      </div>`;
    }).join('')}</div>`;
  }
  function starPreview(id) {
    const x = I().item(id);
    if (!x) return;
    const own = hasStar(id), q = I().qual(4), sl = cat().slots[x.slot];
    N.haptic('light');
    N.sheet({
      html: `<div class="kt-prev iv-reveal" style="--q:${q.color}">${N.kotek.catHtml({ ...I().wornIds(), [x.slot]: id })}<i class="iv-glint"></i></div>
        <div class="iv-q" style="--q:${q.color}">${esc(q.name)}</div>
        <h2 class="iv-title" style="color:${q.color}">${esc(x.name)}</h2>
        <p class="iv-sub">${esc(cat().wear[0].name)} · ${esc(sl.name.toLowerCase())} · не продаётся</p>
        <p class="iv-sub center">${esc(cat().stats[sl.main].name)}: +${I().num1(sl.base[4] * (1 + cat().wear[0].k))}% и ${q.subs} случайных подстата. Прокачивается до +${q.maxLvl}.</p>
        ${own ? '' : `<div class="kt-prev__act"><button class="btn lg-btn block" data-a="buy">${ic('starf')} Купить за ${N.stars.itemPrice(id) || x.stars || ''}</button>
          ${isMod() ? `<button class="btn btn-glass block cs-modbuy" data-a="mod">${I().ndn()} ${modPrice(x)} НДН коинов <small>· для модераторов</small></button>` : ''}</div>`}`,
      actions: [{ label: 'Закрыть' }],
      onOpen(wrap, close) {
        wrap.addEventListener('click', (e) => {
          if (e.target.closest('[data-a=buy]')) { close(null); N.stars.buy('item_' + id); }
          else if (e.target.closest('[data-a=mod]')) { close(null); modBuy(id); }
        });
      },
    });
  }
  function renderInv() {
    const st = inv(), box = $('#csInv', root);
    if (!st) { box.innerHTML = ''; return; }
    const best = [...st.items].sort((a, b) => b.q - a.q || b.lvl - a.lvl).slice(0, 4);
    box.innerHTML = `<h2 class="section-title">Инвентарь</h2>
      <a class="upg glass iv-golink" href="#/kotek"><div class="cs-mini">${best.map((x) => {
        const th = N.kotek.artUrl(x.it, true);
        return `<span style="--q:${I().qual(x.q).color}">${th ? `<img src="${th}" alt="" decoding="async">` : ''}</span>`;
      }).join('') || `<span>${ic('cat')}</span>`}</div>
      <div class="t"><b>${st.items.length} ${st.items.length % 10 === 1 && st.items.length % 100 !== 11 ? 'вещь' : [2, 3, 4].includes(st.items.length % 10) && ![12, 13, 14].includes(st.items.length % 100) ? 'вещи' : 'вещей'}</b><span>Надеть, прокачать и разобрать можно в «Котэке»</span></div>${ic('chev')}</a>`;
  }

  function rulesHtml() {
    const c = cat();
    if (!c) return '<h2>Кейсы</h2><p>Загружаю…</p>';
    const e = c.earn;
    return `<h2>Как устроены кейсы</h2>
      <p><b>НДН коины</b>: валюта кейсов, отдельная от монет казино. Их нельзя купить или вывести, а хранятся они, как вещи и осколки, на сервере. Даются за вход (${e.login.base} и +${e.login.step} за каждый день серии, до ${e.login.max}), корм (${e.feed.each} × ${e.feed.perDay} в день), игрушку (${e.toy.each}), тапалку (1 за ${e.tap.per} тапов, до ${e.tap.perDay}), каждый уровень котэка (${e.lvl}), достижение (${e.ach}) и обмен монет казино (${e.exchange.each} за обмен, до ${e.exchange.perDay} раз в день).</p>
      <p><b>Качество</b> вещи: ${c.qualities.map((q) => `<b style="color:${q.color}">${esc(q.name)}</b>`).join(' → ')}. Чем лучше, тем сильнее основной стат, больше подстатов и выше предел прокачки (до +${c.qualities[4].maxLvl}).</p>
      <p><b>Состояние</b> меняет основной стат: ${c.wear.map((w) => `${esc(w.name)} ${w.k > 0 ? '+' : w.k < 0 ? '−' : '±'}${Math.abs(Math.round(w.k * 100))}%`).join(', ')}.</p>
      <p><b>Гарант.</b> В «Кейсе Хинаты» Эпическая вещь или лучше выпадает не реже раза в 30 кейсов, Легендарная не реже раза в 80. Счётчик виден на карточке кейса.</p>
      <p><b>×${c.openMany || 10}</b>: десять кейсов разом, шансы и гарант те же. Бесплатные открытия тратятся первыми.</p>
      <p><b>Кейс Хината+</b> бывает только из батлпасса. Обычных вещей в нём нет, а окрас или одежду выбираешь сам перед открытием.</p>
      <p><b>Прокачка</b> в карточке вещи во вкладке «Котэк»: за осколки (их дают за разбор вещей) и монеты казино. Каждые ${c.upgrade.subEvery} уровня дают новый подстат или усиливают старый.</p>`;
  }

  N.view('cases', { title: 'Кейсы', mount, unmount });
  /** Открыть вкладку «Кейсы» на нужном разделе: cases, pass или market. */
  function tab(t) { csTab = SEG[t] ? t : 'cases'; if (location.hash !== '#/cases') location.hash = '#/cases'; else setTab(csTab); }
  N.cases = { open: openCase, openMany, art: caseArt, tab, market: () => tab('market'), pass: () => tab('pass') };
})();
