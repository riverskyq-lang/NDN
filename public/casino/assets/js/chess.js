/* Шахматы: с котом-ботом (думает в фоне — chess-ai.js) и онлайн за столом на двоих (ходы проверяет сервер — rooms.mjs + chess.mjs).
   Правила — chess-rules.js (window.NDNChess). Адреса: #/chess — меню, #/chess/bot — партия с ботом, #/chess/room/КОД — онлайн.
   С ботом без ставок. Онлайн ставка любая, можно без неё: с каждого, победитель забирает обе.
   Первая победа (любая) — пасхалка «Я котик, а ты?» (S.track.flags.chess, достижение chess_win в ach.js). */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  const { $, $$, fmt, short, esc, ic } = N;
  const C = window.NDNChess;
  if (!C) return;

  // звук хода — запись «фигуру поставили на доску». Один элемент на все ходы: каждый раз звук начинается заново
  let moveAudio = null;
  function primeMove() {
    if (!moveAudio) { moveAudio = new Audio('assets/sound/chess-move.mp3'); moveAudio.preload = 'auto'; }
    return moveAudio;
  }
  function moveSound() {
    if (!S.settings.sound) return;
    const a = primeMove();
    try { a.pause(); a.currentTime = 0; } catch (e) {}
    const p = a.play();
    if (p && p.catch) p.catch(() => {});
  }

  // фигуры — свои SVG: символы ♚♛♟ из шрифтов на разных телефонах выглядят по-разному (♟ вообще эмодзи).
  // Цвет задают переменные --pf (заливка), --ps (контур), --pd (детали) у .pz.w / .pz.b в style.css
  const BASE = '<rect x="21" y="80" width="58" height="10" rx="3"/>';
  const PIECES = {
    p: '<path d="M50 16a13 13 0 0 1 8 23.3c5.5 2.6 8.6 6.4 9 10.7H33c.4-4.3 3.5-8.1 9-10.7A13 13 0 0 1 50 16Z"/><path d="M37 53h26c0 9 3 17 9 24H28c6-7 9-15 9-24Z"/>' + BASE,
    r: '<path d="M26 16h11v7h7.5v-7h11v7H63v-7h11v18l-7 6v30l6 7H27l6-7V40l-7-6Z"/><path d="M33 40h34" fill="none" style="stroke:var(--pd)"/>' + BASE,
    b: '<circle cx="50" cy="14" r="6"/><path d="M50 21c10 6 17 15 17 25 0 8-5 13-9 15l3 9H39l3-9c-4-2-9-7-9-15 0-10 7-19 17-25Z"/><path d="M48 44l10-10" fill="none" style="stroke:var(--pd)"/><path d="M34 71h32v6H34Z"/>' + BASE,
    n: '<path d="M32 77c0-12 6-18 14-26-6 2-12 3-16 6-4 2-8 0-9-4-1-3 1-6 4-9l12-14c2-3 4-6 4-9l3-12 5 9c12 1 23 10 25 26 1 9 0 18-2 29Z"/><circle cx="39" cy="31" r="3" style="fill:var(--pd);stroke:none"/>' + BASE,
    q: '<path d="M30 68 16 30l12 16 4-24 9 20 9-24 9 24 9-20 4 24 12-16-14 38Z"/><circle cx="16" cy="28" r="5"/><circle cx="32" cy="20" r="5"/><circle cx="50" cy="15" r="5"/><circle cx="68" cy="20" r="5"/><circle cx="84" cy="28" r="5"/><path d="M29 69h42v8H29Z"/>' + BASE,
    k: '<path d="M46 5h8v8h7v7h-7v9h-8v-9h-7v-7h7Z"/><path d="M50 33c-5-6-27-6-27 10 0 9 6 16 10 25h34c4-9 10-16 10-25 0-16-22-16-27-10Z"/><path d="M50 34v32" fill="none" style="stroke:var(--pd)"/><path d="M31 69h38v8H31Z"/>' + BASE,
  };
  const piece = (p) => {
    const k = p.toLowerCase();
    return `<svg class="pz ${p < 'a' ? 'w' : 'b'}" viewBox="0 0 100 100" aria-hidden="true">${PIECES[k]}</svg>`;
  };
  const PROMO = [['q', 'Ферзь'], ['r', 'Ладья'], ['b', 'Слон'], ['n', 'Конь']];
  const LEVELS = [['easy', 'Котёнок', 'Ходит почти наугад'], ['mid', 'Кот', 'Думает на пару ходов'], ['hard', 'Хината', 'Играет всерьёз']];
  const LEVEL_NAME = Object.fromEntries(LEVELS.map(([k, n]) => [k, n]));
  const WHY = { mate: 'Мат', stalemate: 'Пат', fifty: '50 ходов без взятий', material: 'Мало фигур для мата', repeat: 'Троекратное повторение', resign: 'Сдача', away: 'Соперник пропал', agreed: 'По согласию' };
  const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const ERR = {
    no_room: 'Стол не найден, наверное, все разошлись',
    room_full: 'За столом уже двое',
    in_progress: 'Партия уже идёт',
    not_your_turn: 'Сейчас ходит соперник',
    bad_move: 'Так ходить нельзя',
    host_only: 'Начать партию может только хозяин стола',
    need_players: 'Нужен второй игрок',
    not_now: 'Сейчас так нельзя',
    busy: 'Стол занят, попробуй ещё раз',
    not_seated: 'Ты не за этим столом',
  };
  const errText = (e) => ERR[e && e.code] || N.account.errText(e);
  const api = (...a) => N.account.api(...a);
  const cfg = () => (S.chessCfg = Object.assign({ level: 'mid', color: 'w', bet: 0 }, S.chessCfg || {}));
  const flags = () => (S.track.flags = S.track.flags || {});

  /* ---------- доска ---------- */
  // s — позиция, mine — цвет, которым ходит игрок ('' — смотрит), sel/targets/last — подсветка
  function boardHtml(s, o) {
    const flip = o.flip, cells = [];
    const kingInCheck = C.inCheck(s) ? s.b.indexOf(s.t === 'w' ? 'K' : 'k') : -1;
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const r = flip ? row : 7 - row, f = flip ? 7 - col : col;
        const i = r * 8 + f, p = s.b[i];
        const cls = ['sq', (r + f) % 2 ? 'lt' : 'dk'];
        if (o.last && (o.last.f === i || o.last.t === i)) cls.push('last');
        if (o.sel === i) cls.push('sel');
        if (o.targets && o.targets.has(i)) cls.push(p === '.' ? 'dot' : 'hit');
        if (i === kingInCheck) cls.push('check');
        const coord = (col === 0 ? `<i class="cr">${r + 1}</i>` : '') + (row === 7 ? `<i class="cf">${'abcdefgh'[f]}</i>` : '');
        cells.push(`<button class="${cls.join(' ')}" data-sq="${i}" type="button" aria-label="${C.sqName(i)}">${p !== '.' ? piece(p) : ''}${coord}</button>`);
      }
    }
    return `<div class="chess-board${o.live ? ' live' : ''}">${cells.join('')}</div>`;
  }
  // взятые фигуры и перевес по материалу
  function takenHtml(s, color) {
    const start = { p: 8, n: 2, b: 2, r: 2, q: 1 };
    const have = { w: {}, b: {} };
    for (const p of s.b) if (p !== '.') { const c = p < 'a' ? 'w' : 'b'; const k = p.toLowerCase(); have[c][k] = (have[c][k] || 0) + 1; }
    const opp = color === 'w' ? 'b' : 'w';
    let out = '', mat = 0;
    for (const k of ['q', 'r', 'b', 'n', 'p']) {
      const lost = Math.max(0, start[k] - (have[opp][k] || 0));
      for (let i = 0; i < lost; i++) out += piece(opp === 'w' ? k.toUpperCase() : k);
    }
    for (const c of ['w', 'b']) for (const k in have[c]) mat += (c === color ? 1 : -1) * VAL[k] * have[c][k];
    return `<span class="taken">${out}</span>${mat > 0 ? `<b class="adv">+${mat}</b>` : ''}`;
  }
  function movesHtml(sans) {
    if (!sans.length) return '<div class="chess-moves empty">Ходов пока нет</div>';
    const rows = [];
    for (let i = 0; i < sans.length; i += 2) rows.push(`<span class="n">${i / 2 + 1}.</span><span>${esc(sans[i])}</span><span>${esc(sans[i + 1] || '')}</span>`);
    return `<div class="chess-moves">${rows.join('')}</div>`;
  }
  const pickPromo = () => N.sheet({
    html: '<h2>Превратить пешку в</h2>',
    actions: PROMO.map(([v, n]) => ({ label: n, value: v, cls: v === 'q' ? 'btn-primary' : 'btn-glass' })),
  });

  // общий обработчик нажатия по доске: выбор фигуры и ход. onMove(uci) вызывается с готовым ходом
  function makeInput(getState, canMove, onMove, rerender) {
    let sel = -1;
    return {
      get sel() { return sel; },
      reset() { sel = -1; },
      targets(s) {
        if (sel < 0) return null;
        return new Set(C.legal(s).filter((m) => m.f === sel).map((m) => m.t));
      },
      async click(i) {
        const s = getState();
        if (!canMove()) return;
        const p = s.b[i];
        const mine = p !== '.' && C.colorOf(p) === s.t;
        if (sel >= 0) {
          const moves = C.legal(s).filter((m) => m.f === sel && m.t === i);
          if (moves.length) {
            let m = moves[0];
            if (moves.length > 1) {
              const v = await pickPromo();
              if (!v) return;
              m = moves.find((x) => x.p === v) || m;
            }
            sel = -1;
            onMove(C.uci(m));
            return;
          }
        }
        sel = mine && sel !== i ? i : -1;
        if (sel >= 0) N.haptic('light');
        rerender();
      },
    };
  }

  /* ---------- пасхалка: первая победа ---------- */
  function won(how) {
    N.audio.win(); N.haptic('success');
    const F = flags();
    if (F.chess) return;
    F.chess = 1;
    N.save();
    N.fx.burst(innerWidth / 2, innerHeight * 0.4, 120);
    N.sheet({
      html: `${N.bigIco('cat', '#ffd27a')}<h2 class="center">Я котик, а ты?</h2>
        <p class="center">Первая победа в шахматах${how ? ` ${how}` : ''}. Котики так и делают: сначала мурчат, потом ставят мат.</p>`,
      actions: [{ label: 'Мяу', cls: 'btn-primary' }],
    });
    if (N.ach) setTimeout(() => N.ach.soon(), 400);
  }

  const RULES = `<h2>Шахматы</h2>
    <ul class="rules">
      <li>Обычные шахматы: рокировка, взятие на проходе, превращение пешки. Мат — победа. Пат, троекратное повторение, 50 ходов без взятий и ходов пешкой или нехватка фигур для мата — ничья.</li>
      <li><b>С котом</b>: без ставок. Котёнок ходит почти наугад, Кот думает на пару ходов, Хината играет всерьёз. Партия сохраняется, если выйти.</li>
      <li><b>Онлайн</b>: стол на двоих, ставка любая или без неё. Ставят оба, победитель забирает обе, при ничьей каждому возвращается своя.</li>
      <li>Часов нет. Кто пропадёт посреди партии на 3 минуты, тот проиграл. Выйти из-за стола во время партии — значит сдаться.</li>
      <li>Реванш — те же двое, цвета меняются.</li>
    </ul>`;

  /* =========================================================
     МЕНЮ  #/chess
     ========================================================= */
  let menuRoot = null, menuT = 0;
  function menuRender() {
    if (!menuRoot) return;
    const c = cfg(), g = S.chessGame;
    $('#chLevel', menuRoot).innerHTML = LEVELS.map(([k, n]) => `<button data-v="${k}" class="${c.level === k ? 'on' : ''}">${n}</button>`).join('');
    $('#chLevelHint', menuRoot).textContent = (LEVELS.find((x) => x[0] === c.level) || LEVELS[1])[2];
    $('#chColor', menuRoot).innerHTML = [['w', 'Белыми'], ['b', 'Чёрными'], ['r', 'Случайно']].map(([k, n]) => `<button data-v="${k}" class="${c.color === k ? 'on' : ''}">${n}</button>`).join('');
    $('#chResume', menuRoot).hidden = !(g && !g.result && g.moves.length);
    $('#chBet', menuRoot).value = c.bet ? String(c.bet) : '';
    $('#chBetChips', menuRoot).innerHTML = [0, 100, 1000, 10000, 100000].map((v) => `<button data-bet="${v}" class="${c.bet === v ? 'on' : ''}">${v ? short(v) : 'без'}</button>`).join('');
  }
  async function loadOpen() {
    if (!menuRoot) return;
    const box = $('#chList', menuRoot);
    try {
      const r = await api('GET', 'rooms');
      if (!menuRoot) return;
      const rows = r.rooms.filter((x) => x.game === 'chess');
      box.innerHTML = rows.length
        ? rows.map((x) => `
          <a class="row btn-row" href="#/chess/room/${x.code}">
            ${N.ico('chess', '#e6c27a', 'ic')}
            <span class="t">${esc(x.host || 'без хозяина')}<small>${x.settings.bet ? `ставка ${short(x.settings.bet)}` : 'без ставки'} · код ${x.code}</small></span>
            <span class="r">${x.n}/2<small>мест</small></span>
          </a>`).join('')
        : '<div class="empty">Открытых столов нет. Создай свой и позови друга</div>';
    } catch (e) {
      box.innerHTML = `<div class="empty">${esc(errText(e))}</div>`;
    }
  }

  function mountMenu(el) {
    menuRoot = el;
    el.innerHTML = `
      ${N.head('Шахматы')}
      <h2 class="section-title">С котом</h2>
      <div class="panel glass chess-pick">
        <div class="field-label"><span>Соперник</span><span class="muted" id="chLevelHint"></span></div>
        <div class="seg" id="chLevel"></div>
        <div class="field-label" style="margin-top:12px"><span>Играю</span></div>
        <div class="seg" id="chColor"></div>
        <button class="btn btn-primary block" id="chNew" style="margin-top:14px">${ic('cat')}Новая партия</button>
        <a class="btn btn-glass block" id="chResume" href="#/chess/bot" style="margin-top:8px" hidden>Продолжить партию</a>
      </div>
      <h2 class="section-title">Онлайн</h2>
      ${!N.account.user ? `
        <div class="acc-card glass">${N.ico('users', '#7aa2ff', 'acc-ic')}
          <div class="t"><b>Нужен аккаунт</b><span>Соперник увидит твой ник</span></div></div>
        <div class="acc-actions"><button class="btn btn-glass" data-auth="login">Войти</button><button class="btn btn-primary" data-auth="register">Создать аккаунт</button></div>` : ''}
      <div class="panel glass">
        <div class="field-label"><span>Ставка с каждого</span><span class="muted">0 — без ставки</span></div>
        <label class="bet-input chess-bet">${N.coin()}<input id="chBet" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" placeholder="без ставки" aria-label="Ставка"></label>
        <div class="seg chess-chips" id="chBetChips"></div>
        <button class="btn btn-primary block" id="chCreate" style="margin-top:14px">${ic('plus')}Создать стол</button>
      </div>
      <form class="panel glass code-form" id="chCode" autocomplete="off">
        <input class="text-input" id="chCodeIn" maxlength="4" placeholder="Код стола" autocapitalize="characters" autocorrect="off" spellcheck="false" aria-label="Код стола">
        <button class="btn btn-glass btn-sm" type="submit">Войти</button>
      </form>
      <h2 class="section-title">Открытые столы</h2>
      <div class="list glass" id="chList"><div class="empty">Загружаем…</div></div>`;
    N.onRules(el, RULES);
    el.addEventListener('click', (e) => {
      const a = e.target.closest('[data-auth]');
      if (a) { N.account.openAuth(a.dataset.auth); return; }
      const lv = e.target.closest('#chLevel [data-v]');
      if (lv) { cfg().level = lv.dataset.v; N.haptic('light'); N.save(); menuRender(); return; }
      const co = e.target.closest('#chColor [data-v]');
      if (co) { cfg().color = co.dataset.v; N.haptic('light'); N.save(); menuRender(); return; }
      const bt = e.target.closest('#chBetChips [data-bet]');
      if (bt) { cfg().bet = +bt.dataset.bet; N.haptic('light'); N.save(); menuRender(); return; }
      if (e.target.closest('#chNew')) {
        const c = cfg();
        const color = c.color === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : c.color;
        S.chessGame = { level: c.level, color, moves: [], result: null, at: Date.now() };
        N.save();
        location.hash = '#/chess/bot';
        return;
      }
      if (e.target.closest('#chCreate')) createRoom();
    });
    $('#chBet', el).addEventListener('input', (e) => {
      const d = e.target.value.replace(/\D/g, '').slice(0, 12);
      if (d !== e.target.value) e.target.value = d;
      cfg().bet = +d || 0;
      $$('#chBetChips [data-bet]', el).forEach((b) => b.classList.toggle('on', +b.dataset.bet === cfg().bet));
    });
    $('#chBet', el).addEventListener('blur', () => N.save());
    $('#chCode', el).addEventListener('submit', (e) => {
      e.preventDefault();
      const code = $('#chCodeIn', el).value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (code.length === 4) location.hash = '#/chess/room/' + code;
      else N.toast('В коде 4 символа');
    });
    menuRender();
    loadOpen();
    menuT = setInterval(loadOpen, 6000);
  }

  async function createRoom() {
    if (!N.account.user) { N.account.openAuth('register'); return; }
    const bet = Math.max(0, Math.floor(cfg().bet) || 0);
    if (bet > S.balance) { N.broke(); return; }
    const btn = $('#chCreate', menuRoot);
    btn.disabled = true;
    try {
      const v = await api('POST', 'rooms', { game: 'chess', settings: { bet } });
      pending = v;
      location.hash = '#/chess/room/' + v.code;
    } catch (e) {
      N.toast(esc(errText(e)), 'lose');
      btn.disabled = false;
    }
  }

  /* =========================================================
     С БОТОМ  #/chess/bot
     ========================================================= */
  let botRoot = null, worker = null, thinking = 0, botInput = null, botMount = 0;
  const botGame = () => S.chessGame;
  function botReplay() {
    const g = botGame();
    try { return C.replay(g.moves); } catch (e) { g.moves = []; return C.replay([]); }
  }
  function getWorker() {
    if (worker) return worker;
    try { worker = new Worker('assets/js/chess-ai.js'); } catch (e) { worker = null; }
    return worker;
  }
  // ход бота: в воркере; если воркер не завёлся — случайный ход, предпочитая взятия
  function askBot(fen, level, history) {
    return new Promise((resolve) => {
      const w = getWorker();
      const fallback = () => {
        const s = C.fromFen(fen), ms = C.legal(s);
        const caps = ms.filter((m) => m.x === 'c');
        const pool = caps.length && Math.random() < 0.7 ? caps : ms;
        resolve(pool.length ? C.uci(pool[Math.floor(Math.random() * pool.length)]) : null);
      };
      if (!w) { fallback(); return; }
      const id = ++thinking;
      const onMsg = (e) => {
        if (!e.data || e.data.id !== id) return;
        w.removeEventListener('message', onMsg);
        resolve(e.data.move);
      };
      w.addEventListener('message', onMsg);
      w.onerror = () => { w.removeEventListener('message', onMsg); worker = null; fallback(); };
      w.postMessage({ id, fen, level, history });
    });
  }

  function botRender() {
    if (!botRoot) return;
    const g = botGame();
    const r = botReplay();
    const s = r.st, mine = g.color;
    const myTurn = !g.result && s.t === mine && !botRoot.classList.contains('thinking');
    const lastM = r.list[r.list.length - 1];
    const status = g.result
      ? (g.result.winner === mine ? 'Победа!' : g.result.winner ? 'Кот победил' : 'Ничья') + ` · ${WHY[g.result.why] || ''}`
      : myTurn ? (C.inCheck(s) ? 'Шах! Твой ход' : 'Твой ход') : 'Кот думает…';
    $('#cbBody', botRoot).innerHTML = `
      <div class="chess-side top"><span class="ava bot">${ic('cat')}</span><div class="t"><b>${LEVEL_NAME[g.level] || 'Кот'}</b><small>${mine === 'w' ? 'чёрные' : 'белые'}</small></div>${takenHtml(s, mine === 'w' ? 'b' : 'w')}</div>
      ${boardHtml(s, { flip: mine === 'b', sel: botInput.sel, targets: botInput.targets(s), last: lastM, live: myTurn })}
      <div class="chess-side"><span class="ava" style="--h:30">${esc([...(N.account.user || 'Ты')][0].toUpperCase())}</span><div class="t"><b>Ты</b><small>${mine === 'w' ? 'белые' : 'чёрные'}</small></div>${takenHtml(s, mine)}</div>
      <div class="status ${g.result ? (g.result.winner === mine ? 'good' : g.result.winner ? 'bad' : '') : ''}">${status}</div>
      ${movesHtml(r.sans)}`;
    $('#cbCtrl', botRoot).innerHTML = g.result
      ? `<div class="play-row"><a class="btn btn-glass" href="#/chess">В меню</a><button class="btn btn-primary" data-a="again">Ещё партия</button></div>`
      : `<div class="play-row"><button class="btn btn-glass" data-a="undo" ${g.moves.length < 2 || botRoot.classList.contains('thinking') ? 'disabled' : ''}>Ход назад</button><button class="btn btn-red" data-a="resign">Сдаться</button></div>`;
  }

  function botFinish(s, keys) {
    const g = botGame();
    const st = C.status(s, keys);
    if (!st) return false;
    g.result = st === 'mate' ? { winner: s.t === 'w' ? 'b' : 'w', why: 'mate' } : { winner: null, why: st };
    N.save();
    if (g.result.winner === g.color) won({ easy: 'у котёнка', mid: 'у кота', hard: 'у Хинаты' }[g.level] || '');
    else if (g.result.winner) N.audio.lose();
    return true;
  }

  async function botTurn() {
    const g = botGame();
    if (!botRoot || !g || g.result) return;
    const r = botReplay();
    if (r.st.t === g.color || botRoot.classList.contains('thinking')) return;
    const mount = botMount, n0 = g.moves.length;
    botRoot.classList.add('thinking');
    botRender();
    const t0 = Date.now();
    const u = await askBot(C.toFen(r.st), g.level, r.keys.slice(-40));
    await new Promise((res) => setTimeout(res, Math.max(0, 380 - (Date.now() - t0))));
    // пока кот думал, игрок мог уйти, отменить ход или начать новую партию — тогда ответ не нужен
    if (!botRoot || mount !== botMount || botGame() !== g || g.result || g.moves.length !== n0) { if (botRoot && mount === botMount) { botRoot.classList.remove('thinking'); botRender(); } return; }
    botRoot.classList.remove('thinking');
    const m = u && C.find(r.st, u);
    if (!m) { botRender(); return; }
    g.moves.push(u);
    N.save();
    moveSound();
    const r2 = botReplay();
    botFinish(r2.st, r2.keys);
    botRender();
  }

  function mountBot(el) {
    botRoot = el;
    botMount++;
    if (!botGame()) { location.replace('#/chess'); return; }
    primeMove();
    el.innerHTML = `
      <div class="ghead">
        <a class="icon-btn glass" href="#/chess" aria-label="Назад">${ic('back')}</a>
        <h1>Шахматы</h1>
        <button class="icon-btn glass" data-rules aria-label="Правила">${ic('info')}</button>
      </div>
      <div id="cbBody"></div>
      <div id="cbCtrl" class="room-ctrl"></div>`;
    N.onRules(el, RULES);
    botInput = makeInput(() => botReplay().st, () => { const g = botGame(); return !g.result && botReplay().st.t === g.color && !el.classList.contains('thinking'); }, (u) => {
      const g = botGame();
      g.moves.push(u);
      N.save();
      moveSound(); N.haptic('light');
      const r = botReplay();
      if (!botFinish(r.st, r.keys)) setTimeout(botTurn, 60);
      botRender();
    }, botRender);
    el.addEventListener('click', async (e) => {
      const sq = e.target.closest('[data-sq]');
      if (sq) { botInput.click(+sq.dataset.sq); return; }
      const a = e.target.closest('[data-a]');
      if (!a || a.disabled) return;
      const g = botGame();
      if (a.dataset.a === 'undo') {
        // откатываем до своего хода: свой и ответ кота
        const r = botReplay();
        g.moves.length -= r.st.t === g.color ? 2 : 1;
        botInput.reset(); N.save(); botRender();
      } else if (a.dataset.a === 'resign') {
        if (!(await N.confirm('Сдаться?', 'Кот запишет победу на свой счёт.', 'Сдаться'))) return;
        g.result = { winner: g.color === 'w' ? 'b' : 'w', why: 'resign' };
        N.save(); N.audio.lose(); botRender();
      } else if (a.dataset.a === 'again') {
        S.chessGame = { level: g.level, color: cfg().color === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : g.color, moves: [], result: null, at: Date.now() };
        botInput.reset(); N.save(); botRender(); botTurn();
      }
    });
    botRender();
    botTurn();
  }

  /* =========================================================
     ОНЛАЙН  #/chess/room/КОД
     ========================================================= */
  let root = null, code = '', room = null, pending = null, pollT = 0, sending = false, input = null, optimistic = null, seenResult = '';
  const myColor = () => (room && room.chess ? (room.chess.white === room.me ? 'w' : room.chess.black === room.me ? 'b' : '') : '');
  const nameOf = (id) => ((room.players.find((p) => p.id === id) || {}).name || 'Игрок');
  const hue = (s) => { let h = 0; for (const ch of s) h = (h * 31 + ch.codePointAt(0)) % 360; return h; };
  const ava = (id) => {
    const name = nameOf(id);
    return `<span class="ava" style="--h:${hue(name)}">${esc([...name][0].toUpperCase())}${/^u_[\w-]+$/.test(id) ? `<img src="/api/avatar/${id}" alt="" onerror="this.remove()">` : ''}</span>`;
  };
  function moves() {
    const list = optimistic || (room.chess ? room.chess.moves : []);
    try { return C.replay(list); } catch (e) { optimistic = null; return C.replay(room.chess ? room.chess.moves : []); }
  }

  // ставки за столом: списываем ставку и зачисляем выигрыш ровно один раз (как у карточных столов)
  function reconcile(v) {
    const cl = (S.cl = S.cl || {});
    let touched = false;
    for (const e of v.ledger || []) {
      const key = v.code + ':' + e.r;
      const rec = cl[key] || (cl[key] = { d: 0, p: 0, t: Date.now() });
      if (e.stake > rec.d) { N.charge('chess', e.stake - rec.d); rec.d = e.stake; touched = true; }
      if (e.payout !== null && e.payout !== undefined && !rec.p) {
        rec.p = 1; touched = true;
        if (e.stake > 0 || e.payout > 0) N.settle('chess', e.stake, e.payout, e.stake ? e.payout / e.stake : 0);
      }
    }
    if (touched) N.save();
  }

  function apply(v) {
    if (!root) return;
    if (v.game !== 'chess') { location.replace('#/room/' + v.code); return; }
    const first = !room;
    const prevMoves = room && room.chess ? room.chess.moves.length : 0;
    const mine = optimistic ? optimistic.length : -1;   // свой ход уже прозвучал, когда его сделали
    room = v;
    if (optimistic && v.chess && v.chess.moves.length >= optimistic.length) optimistic = null;
    reconcile(v);
    if (!v.seated) { gone('Тебя нет за этим столом', 'Похоже, ты слишком долго отсутствовал(а). Зайди заново.'); return; }
    if (!first && v.chess && v.chess.moves.length > prevMoves && v.chess.moves.length !== mine) moveSound();
    const res = v.chess && v.chess.result;
    const resKey = res ? v.round + ':' + res.why : '';
    if (first) seenResult = resKey; // итог прошлой партии при входе за стол не празднуем
    if (res && resKey !== seenResult) {
      seenResult = resKey;
      if (res.winner === v.me) won('онлайн');
      else if (res.winner) N.audio.lose();
    }
    render();
  }

  function schedule(ms) { clearTimeout(pollT); pollT = setTimeout(poll, ms); }
  const interval = () => (room && room.phase === 'playing' ? 1200 : 2500);
  async function poll() {
    if (!root) return;
    if (document.hidden) { schedule(2500); return; }
    try {
      const r = await api('GET', `rooms/${code}?v=${room ? room.v : 0}`, null, { timeout: 8000 });
      if (!r.same) apply(r);
    } catch (e) {
      if (e.code === 'no_room') { gone('Стол закрыт', 'Все разошлись, и стол исчез.'); return; }
      if (e.code === 'unauthorized') { gone('Нужно войти', 'Сессия истекла.'); return; }
    }
    schedule(interval());
  }
  const onVis = () => { if (!document.hidden && root) poll(); };

  async function act(payload) {
    if (sending) return;
    sending = true;
    try {
      apply(await api('POST', `rooms/${code}/act`, payload));
    } catch (e) {
      optimistic = null;
      N.toast(esc(errText(e)), 'lose'); N.haptic('error');
      poll();
    } finally {
      sending = false;
    }
  }

  function gone(title, text) {
    clearTimeout(pollT);
    if (!root) return;
    $('#crBody', root).innerHTML = `<div class="empty-big">${N.bigIco('chess', '#e6c27a')}<h2>${esc(title)}</h2><p>${esc(text)}</p>
      <a class="btn btn-primary" href="#/chess">К шахматам</a></div>`;
    $('#crCtrl', root).innerHTML = '';
  }

  function render() {
    if (!root || !room) return;
    const s = room.settings, ch = room.chess;
    $('#crMeta', root).innerHTML = `<span class="code-chip">${room.code}</span><span>${s.bet ? `ставка ${short(s.bet)}` : 'без ставки'}</span><span>${ic('users')}${room.players.length}/2</span>`;
    const body = $('#crBody', root), ctrl = $('#crCtrl', root);
    const isHost = room.host === room.me;
    if (!ch || (room.phase !== 'playing' && room.phase !== 'done')) {
      const other = room.players.find((p) => p.id !== room.me);
      body.innerHTML = `
        <div class="chess-wait panel glass">
          <div class="chess-vs">${ava(room.me)}<b>${esc(nameOf(room.me))}</b><span class="vs">против</span>${other ? `${ava(other.id)}<b>${esc(other.name)}</b>` : '<span class="ava empty"></span><b class="muted">ждём соперника</b>'}</div>
          <p class="muted center">${other ? (isHost ? 'Можно начинать. Цвета выпадут случайно.' : 'Ждём, когда хозяин стола начнёт партию.') : `Позови друга: код стола <b>${room.code}</b>`}</p>
        </div>`;
      ctrl.innerHTML = isHost && other ? `<button class="btn btn-primary block" data-a="start">Начать партию${s.bet ? ` · ставка ${short(s.bet)}` : ''}</button>` : '';
      return;
    }
    const r = moves(), st = r.st, mine = myColor();
    const playing = room.phase === 'playing';
    const myTurn = playing && mine && st.t === mine && !optimistic;
    const oppId = mine === 'w' ? ch.black : mine === 'b' ? ch.white : ch.black;
    const meId = mine ? room.me : ch.white;
    const res = ch.result;
    const status = res
      ? (res.winner ? (res.winner === room.me ? 'Победа!' : `Победил ${nameOf(res.winner)}`) : 'Ничья') + ` · ${WHY[res.why] || ''}`
      : myTurn ? (C.inCheck(st) ? 'Шах! Твой ход' : 'Твой ход') : `Ходит ${nameOf(st.t === 'w' ? ch.white : ch.black)}`;
    const colorOf = (id) => (id === ch.white ? 'белые' : 'чёрные');
    body.innerHTML = `
      <div class="chess-side top">${ava(oppId)}<div class="t"><b>${esc(nameOf(oppId))}</b><small>${colorOf(oppId)}${room.players.some((p) => p.id === oppId && !p.online) ? ' · не в сети' : ''}</small></div>${takenHtml(st, oppId === ch.white ? 'w' : 'b')}</div>
      ${boardHtml(st, { flip: mine === 'b', sel: input.sel, targets: myTurn ? input.targets(st) : null, last: r.list[r.list.length - 1], live: myTurn })}
      <div class="chess-side">${ava(meId)}<div class="t"><b>${esc(nameOf(meId))}</b><small>${colorOf(meId)}</small></div>${takenHtml(st, meId === ch.white ? 'w' : 'b')}</div>
      <div class="status ${res ? (res.winner === room.me ? 'good' : res.winner ? 'bad' : '') : ''}">${status}</div>
      ${movesHtml(r.sans)}`;
    if (playing && mine) {
      const offerFromOpp = ch.draw && ch.draw !== room.me;
      ctrl.innerHTML = offerFromOpp
        ? `<div class="panel glass center"><b>${esc(nameOf(ch.draw))} предлагает ничью</b></div><div class="play-row"><button class="btn btn-glass" data-a="draw_decline">Играем дальше</button><button class="btn btn-primary" data-a="draw_accept">Согласен</button></div>`
        : `<div class="play-row"><button class="btn btn-glass" data-a="draw_offer" ${ch.draw === room.me ? 'disabled' : ''}>${ch.draw === room.me ? 'Ничья предложена' : 'Предложить ничью'}</button><button class="btn btn-red" data-a="resign">Сдаться</button></div>`;
    } else if (!playing) {
      const two = room.players.length === 2;
      ctrl.innerHTML = isHost
        ? `<button class="btn btn-primary block" data-a="start" ${two ? '' : 'disabled'}>${two ? 'Реванш' : 'Соперник ушёл'}${two && s.bet ? ` · ставка ${short(s.bet)}` : ''}</button>`
        : `<div class="muted center">${two ? 'Реванш начинает хозяин стола' : ''}</div>`;
    } else ctrl.innerHTML = '';
  }

  async function leave() {
    if (room && room.phase === 'playing' && myColor()) {
      const ok = await N.confirm('Уйти из-за стола?', `Партия идёт: уйти — значит сдаться${room.settings.bet ? ', ставка достанется сопернику' : ''}.`, 'Сдаться и уйти');
      if (!ok) return;
    }
    try { await api('POST', `rooms/${code}/leave`, null, { timeout: 5000 }); } catch (e) {}
    location.hash = '#/chess';
  }
  async function share() {
    const url = location.origin + location.pathname + '#/chess/room/' + code;
    const text = `Сыграем в шахматы в «Не для нью»? Код стола ${code}`;
    N.haptic('light');
    if (navigator.share) { try { await navigator.share({ title: 'Не для нью', text, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(url); N.toast('Ссылка на стол скопирована'); } catch (e) { N.toast(`Код стола: <b>${code}</b>`); }
  }

  async function mountRoom(el, c) {
    root = el; code = c; room = null; optimistic = null; seenResult = '';
    el.innerHTML = `
      <div class="ghead">
        <button class="icon-btn glass" id="crBack" aria-label="Выйти из-за стола">${ic('back')}</button>
        <h1>Шахматы</h1>
        <button class="icon-btn glass" id="crShare" aria-label="Позвать друга">${ic('share')}</button>
      </div>
      <div class="room-meta" id="crMeta"><span class="code-chip">${esc(code)}</span></div>
      <div id="crBody"><div class="empty">Садимся за стол…</div></div>
      <div id="crCtrl" class="room-ctrl"></div>`;
    primeMove();
    $('#crBack', el).addEventListener('click', leave);
    $('#crShare', el).addEventListener('click', share);
    input = makeInput(() => moves().st, () => room && room.phase === 'playing' && myColor() === moves().st.t && !optimistic && !sending, (u) => {
      optimistic = (room.chess.moves || []).concat(u);
      moveSound(); N.haptic('light');
      render();
      act({ type: 'move', m: u });
    }, render);
    $('#crBody', el).addEventListener('click', (e) => {
      const sq = e.target.closest('[data-sq]');
      if (sq) input.click(+sq.dataset.sq);
      const a = e.target.closest('[data-auth]');
      if (a) N.account.openAuth(a.dataset.auth);
    });
    $('#crCtrl', el).addEventListener('click', async (e) => {
      const b = e.target.closest('[data-a]');
      if (!b || b.disabled) return;
      const a = b.dataset.a;
      if (a === 'resign' && !(await N.confirm('Сдаться?', room.settings.bet ? 'Ставка достанется сопернику.' : 'Победа достанется сопернику.', 'Сдаться'))) return;
      if (a === 'start' && room.settings.bet > S.balance) { N.broke(); return; }
      input.reset();
      act({ type: a });
    });
    document.addEventListener('visibilitychange', onVis);
    if (!N.account.user) {
      $('#crBody', el).innerHTML = `<div class="empty-big">${N.bigIco('users', '#7aa2ff')}<h2>Войди, чтобы сесть за стол</h2><p>Онлайн-шахматы идут под твоим ником.</p>
        <button class="btn btn-primary" data-auth="register">Создать аккаунт</button></div>`;
      return;
    }
    try {
      const v = pending && pending.code === code ? pending : await api('POST', `rooms/${code}/join`);
      pending = null;
      if (v.game === 'chess' && v.settings.bet > S.balance && v.phase !== 'playing') N.toast(`Ставка за столом ${short(v.settings.bet)}, у тебя меньше`, 'lose');
      apply(v);
      schedule(interval());
    } catch (e) {
      gone(e.code === 'room_full' ? 'Мест нет' : e.code === 'in_progress' ? 'Партия уже идёт' : 'Не получилось сесть', errText(e));
    }
  }

  /* ---------- один раздел, три экрана ---------- */
  N.view('chess', {
    title: 'Шахматы',
    tab: 'lobby',
    mount(el) {
      const parts = location.hash.replace(/^#\/?/, '').split('/');
      if (parts[1] === 'bot') mountBot(el);
      else if (parts[1] === 'room' && /^[A-Z0-9]{4}$/i.test(parts[2] || '')) mountRoom(el, parts[2].toUpperCase());
      else mountMenu(el);
    },
    unmount() {
      clearInterval(menuT); menuRoot = null;
      botRoot = null;
      clearTimeout(pollT);
      document.removeEventListener('visibilitychange', onVis);
      root = null; room = null;
    },
  });
})();
