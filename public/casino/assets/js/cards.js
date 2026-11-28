/* Карточные игры по сети: блэкджек и подкидной дурак. Раздаёт и проверяет ходы сервер. */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  const { $, $$, fmt, short, esc, ic, coin } = N;

  const GAME = { bj: 'Блэкджек', durak: 'Дурак' };
  const RANK_LABEL = { T: '10', J: 'В', Q: 'Д', K: 'К', A: 'Т' };
  const SUIT_NAME = { S: 'пики', H: 'черви', D: 'бубны', C: 'трефы' };
  const RED = { H: 1, D: 1 };
  const RV = '23456789TJQKA';
  const rv = (c) => RV.indexOf(c[0]);
  const beats = (a, b, ts) => (a[1] === b[1] && rv(a) > rv(b)) || (a[1] === ts && b[1] !== ts);
  const DECK_STYLES = [['classic', 'Классика'], ['night', 'Ночь'], ['ndn', 'НДН']];
  const ERR = {
    no_room: 'Стол не найден — возможно, все разошлись',
    room_full: 'За столом нет мест',
    in_progress: 'Партия уже идёт — подожди конца',
    not_your_turn: 'Сейчас не твой ход',
    host_only: 'Это может только хозяин стола',
    need_players: 'Нужно хотя бы 2 игрока — добавь кота',
    table_full: 'Больше подкидывать нельзя',
    bad_card: 'Такую карту подкинуть нельзя',
    cant_beat: 'Этой картой не побить',
    not_now: 'Сейчас так нельзя',
    already_bet: 'Ставка уже сделана',
    bad_bet: 'Неверная ставка',
    busy: 'Стол занят, попробуй ещё раз',
    not_seated: 'Ты не за этим столом',
  };
  const errText = (e) => ERR[e && e.code] || N.account.errText(e);

  const cfg = () => (S.cardsCfg = Object.assign({ game: 'durak', decks: 2, deck: 36, max: 4, bet: 100, style: 'classic' }, S.cardsCfg || {}));
  const api = (...a) => N.account.api(...a);

  /* ---------- карты ---------- */
  function card(c, cls = '', key = '') {
    const k = key ? ` data-k="${key}"` : '';
    if (!c || c === '??') return `<div class="pc back ${cls}"${k}></div>`;
    const s = c[1];
    return `<div class="pc ${RED[s] ? 'red' : 'blk'} ${cls}" data-c="${c}"${k}><span class="pc-r">${RANK_LABEL[c[0]] || c[0]}</span><svg class="pc-s"><use href="#s-${s}"/></svg><svg class="pc-m"><use href="#s-${s}"/></svg></div>`;
  }
  const suitIcon = (s, cls = '') => `<svg class="suit ${RED[s] ? 'red' : ''} ${cls}"><use href="#s-${s}"/></svg>`;
  const hue = (s) => { let h = 0; for (const ch of s) h = (h * 31 + ch.codePointAt(0)) % 360; return h; };
  // аватарка игрока за столом: картинку отдаёт /api/avatar/ID, если её нет — остаётся буква
  const ava = (p) => (p.bot ? `<span class="ava bot">${ic('cat')}</span>`
    : `<span class="ava" style="--h:${hue(p.name)}">${esc([...p.name][0].toUpperCase())}${/^u_[\w-]+$/.test(p.id) ? `<img src="/api/avatar/${p.id}" alt="" onerror="this.remove()">` : ''}</span>`);

  /* =========================================================
     ЛОББИ СТОЛОВ  #/cards/bj  #/cards/durak
     ========================================================= */
  let lobbyRoot = null, lobbyT = 0;

  function settingsHtml(c) {
    if (c.game === 'bj') {
      return `
        <div class="field-label"><span>Колод в шузе</span></div>
        <div class="seg" data-set="decks">${[1, 2, 6].map((n) => `<button data-v="${n}" class="${c.decks === n ? 'on' : ''}">${n}</button>`).join('')}</div>
        <p class="hint">Дилер останавливается на 17, блэкджек платит 3:2. До 5 игроков за столом, ставки — в начале каждой раздачи.</p>`;
    }
    const cap = c.deck === 24 ? 4 : 6;
    if (c.max > cap) c.max = cap;
    return `
      <div class="field-label"><span>Колода</span></div>
      <div class="seg" data-set="deck">${[24, 36, 52].map((n) => `<button data-v="${n}" class="${c.deck === n ? 'on' : ''}">${n} карт${n === 24 ? 'ы' : ''}</button>`).join('')}</div>
      <div class="field-label" style="margin-top:12px"><span>Игроков максимум</span></div>
      <div class="seg" data-set="max">${[2, 3, 4, 5, 6].filter((n) => n <= cap).map((n) => `<button data-v="${n}" class="${c.max === n ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="field-label" style="margin-top:12px"><span>Ставка с каждого</span></div>
      <div class="seg" data-set="bet">${[0, 100, 500, 1000, 5000].map((n) => `<button data-v="${n}" class="${c.bet === n ? 'on' : ''}">${n ? short(n) : 'без'}</button>`).join('')}</div>
      <p class="hint">Подкидной. Дурак отдаёт ставку, банк делят остальные. Свободные места можно занять котами-ботами.</p>`;
  }

  function lobbyRender() {
    if (!lobbyRoot) return;
    const c = cfg();
    $('#cgSeg', lobbyRoot).innerHTML = Object.entries(GAME).map(([g, n]) => `<button data-g="${g}" class="${c.game === g ? 'on' : ''}">${n}</button>`).join('');
    $('#cgSettings', lobbyRoot).innerHTML = settingsHtml(c);
    $('#cgCreate', lobbyRoot).innerHTML = `${ic('plus')}Создать стол · ${GAME[c.game]}`;
    $$('#cgStyles button', lobbyRoot).forEach((b) => b.classList.toggle('on', b.dataset.s === c.style));
  }

  async function loadOpen() {
    if (!lobbyRoot) return;
    const box = $('#cgList', lobbyRoot);
    try {
      const r = await api('GET', 'rooms');
      if (!lobbyRoot) return;
      const rows = r.rooms;
      box.innerHTML = rows.length
        ? rows.map((x) => `
          <a class="row btn-row" href="#/room/${x.code}">
            ${N.ico(x.game === 'bj' ? 'cards' : 'fan', x.game === 'bj' ? '#32d74b' : '#4fd1e8', 'ic')}
            <span class="t">${GAME[x.game]} · ${esc(x.host || '—')}<small>${x.game === 'bj' ? `${x.settings.decks} кол.` : `${x.settings.deck} карт · ставка ${x.settings.bet ? short(x.settings.bet) : 'без'}`} · код ${x.code}</small></span>
            <span class="r">${x.n}/${x.max}<small>мест</small></span>
          </a>`).join('')
        : '<div class="empty">Открытых столов нет. Создай свой и позови друзей</div>';
    } catch (e) {
      box.innerHTML = `<div class="empty">${esc(errText(e))}</div>`;
    }
  }

  N.view('cards', {
    title: 'Карты',
    tab: 'lobby',
    mount(el) {
      lobbyRoot = el;
      const c = cfg();
      const g = location.hash.split('/')[2];
      if (g === 'bj' || g === 'durak') c.game = g;
      el.innerHTML = `
        ${N.head('Карты')}
        ${!N.account.user ? `
          <div class="acc-card glass">${N.ico('users', '#7aa2ff', 'acc-ic')}
            <div class="t"><b>Нужен аккаунт</b><span>Карты — онлайн: соперники видят твой ник, а сервер честно раздаёт.</span></div></div>
          <div class="acc-actions"><button class="btn btn-glass" data-auth="login">Войти</button><button class="btn btn-primary" data-auth="register">Создать аккаунт</button></div>` : ''}
        <div class="seg big-seg" id="cgSeg"></div>
        <div class="panel glass">
          <div id="cgSettings"></div>
          <button class="btn btn-primary block" id="cgCreate" style="margin-top:14px"></button>
        </div>
        <form class="panel glass code-form" id="cgCode" autocomplete="off">
          <input class="text-input" id="cgCodeIn" maxlength="4" placeholder="Код стола" autocapitalize="characters" autocorrect="off" spellcheck="false" aria-label="Код стола">
          <button class="btn btn-glass btn-sm" type="submit">Войти</button>
        </form>
        <h2 class="section-title">Открытые столы</h2>
        <div class="list glass" id="cgList"><div class="empty">Загружаем…</div></div>
        <h2 class="section-title">Колода</h2>
        <div class="deck-pick" id="cgStyles">
          ${DECK_STYLES.map(([k, n]) => `<button data-s="${k}" class="deck-${k}"><span class="pair-demo">${card('AS')}${card('??')}</span><b>${n}</b></button>`).join('')}
        </div>`;
      N.onRules(el, `<h2>Карты</h2>
        <ul class="rules">
          <li><b>Блэкджек</b>: набери больше дилера, но не больше 21. Туз — 1 или 11, картинки — 10. Блэкджек (туз + десятка) платит 3:2. «Удвоить» — ставка ×2 и ровно одна карта.</li>
          <li><b>Дурак</b> (подкидной): отбивайся старшей картой той же масти или козырем. Подкидывать можно карты тех же достоинств, что уже на столе. Последний с картами — дурак.</li>
          <li>Колоды для дурака: 24 карты (с девяток), 36 (с шестёрок) или 52.</li>
          <li>На ход даётся 25–30 секунд. Ушёл посреди партии в дурака — за тебя доиграет кот.</li>
        </ul>`);
      el.addEventListener('click', async (e) => {
        const a = e.target.closest('[data-auth]');
        if (a) { N.account.openAuth(a.dataset.auth); return; }
        const gb = e.target.closest('#cgSeg [data-g]');
        if (gb) { cfg().game = gb.dataset.g; N.haptic('light'); N.save(); lobbyRender(); return; }
        const sb = e.target.closest('[data-set] [data-v]');
        if (sb) { cfg()[sb.parentElement.dataset.set] = +sb.dataset.v; N.haptic('light'); N.save(); lobbyRender(); return; }
        const st = e.target.closest('#cgStyles [data-s]');
        if (st) { cfg().style = st.dataset.s; N.haptic('light'); N.save(); lobbyRender(); return; }
        if (e.target.closest('#cgCreate')) create();
      });
      $('#cgCode', el).addEventListener('submit', (e) => {
        e.preventDefault();
        const code = $('#cgCodeIn', el).value.toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (code.length === 4) location.hash = '#/room/' + code;
        else N.toast('Код — 4 символа');
      });
      lobbyRender();
      loadOpen();
      lobbyT = setInterval(loadOpen, 6000);
    },
    unmount() { clearInterval(lobbyT); lobbyRoot = null; },
  });

  async function create() {
    if (!N.account.user) { N.account.openAuth('register'); return; }
    const c = cfg();
    if (c.game === 'durak' && c.bet > S.balance) { N.broke(); return; }
    const btn = $('#cgCreate', lobbyRoot);
    btn.disabled = true;
    try {
      const settings = c.game === 'bj' ? { decks: c.decks } : { deck: c.deck, max: c.max, bet: c.bet };
      const v = await api('POST', 'rooms', { game: c.game, settings });
      pending = v;
      location.hash = '#/room/' + v.code;
    } catch (e) {
      N.toast(esc(errText(e)), 'lose');
      btn.disabled = false;
    }
  }

  /* =========================================================
     СТОЛ  #/room/CODE
     ========================================================= */
  let root = null, code = '', room = null, pending = null, pollT = 0, timerT = 0, skew = 0, sending = false;
  let selected = null, ctrlMode = '', betCtl = null, prevKeys = new Set(), lastLogT = 0;

  const meP = () => room && room.players.find((p) => p.id === room.me);
  const nameOf = (id) => ((room.players.find((p) => p.id === id) || {}).name || 'Игрок');
  const serverNow = () => Date.now() + skew;

  function reconcile(v) {
    const cl = (S.cl = S.cl || {});
    let touched = false;
    for (const e of v.ledger || []) {
      const key = v.code + ':' + e.r;
      const rec = cl[key] || (cl[key] = { d: 0, p: 0, t: Date.now() });
      if (e.stake > rec.d) { N.charge(v.game, e.stake - rec.d); rec.d = e.stake; touched = true; }
      if (e.payout !== null && e.payout !== undefined && !rec.p) {
        rec.p = 1; touched = true;
        if (e.stake > 0 || e.payout > 0) N.settle(v.game, e.stake, e.payout, e.stake ? e.payout / e.stake : 0);
        if (e.payout > e.stake) { N.audio.win(); N.haptic('success'); }
        else if (e.payout < e.stake) N.audio.lose();
      }
    }
    const keys = Object.keys(cl);
    if (keys.length > 80) keys.sort((a, b) => cl[a].t - cl[b].t).slice(0, keys.length - 80).forEach((k) => delete cl[k]);
    if (touched) N.save();
  }

  function apply(v) {
    if (!root) return;
    skew = v.now - Date.now();
    const prev = room;
    room = v;
    reconcile(v);
    // звуки событий
    const newLog = (v.log || []).filter((l) => l.t > lastLogT);
    if (prev && newLog.length) N.audio.click();
    if (v.log && v.log.length) lastLogT = v.log[v.log.length - 1].t;
    if (!v.seated) { renderGone('Тебя нет за этим столом', 'Похоже, ты слишком долго отсутствовал(а). Зайди заново.'); return; }
    render();
  }

  function schedule(ms) {
    clearTimeout(pollT);
    pollT = setTimeout(poll, ms);
  }
  const interval = () => (!room ? 2500 : room.phase === 'playing' ? 1200 : room.phase === 'betting' ? 1500 : 2500);
  async function poll() {
    if (!root) return;
    if (document.hidden) { schedule(2500); return; }
    try {
      const r = await api('GET', `rooms/${code}?v=${room ? room.v : 0}`, null, { timeout: 8000 });
      if (!r.same) apply(r);
    } catch (e) {
      if (e.code === 'no_room') { renderGone('Стол закрыт', 'Все разошлись, и стол исчез.'); return; }
      if (e.code === 'unauthorized') { renderGone('Нужно войти', 'Сессия истекла.'); return; }
    }
    schedule(interval());
  }
  const onVis = () => { if (!document.hidden && root) poll(); };

  async function act(payload, quiet) {
    if (sending) return;
    sending = true;
    root.classList.add('sending');
    try {
      const v = await api('POST', `rooms/${code}/act`, payload);
      selected = null;
      apply(v);
    } catch (e) {
      if (!quiet) { N.toast(esc(errText(e)), 'lose'); N.haptic('error'); }
      poll();
    } finally {
      sending = false;
      if (root) root.classList.remove('sending');
    }
  }

  function renderGone(title, text) {
    clearTimeout(pollT);
    if (!root) return;
    $('#rBody', root).innerHTML = `<div class="empty-big">${N.bigIco('cards', '#7aa2ff')}<h2>${esc(title)}</h2><p>${esc(text)}</p>
      <a class="btn btn-primary" href="#/cards">К столам</a></div>`;
    $('#rCtrl', root).innerHTML = '';
    ctrlMode = '';
  }

  N.view('room', {
    title: 'Стол',
    tab: 'lobby',
    async mount(el) {
      root = el;
      code = (location.hash.split('/')[2] || '').toUpperCase();
      room = null; selected = null; ctrlMode = ''; prevKeys = new Set(); lastLogT = 0;
      el.innerHTML = `
        <div class="ghead">
          <button class="icon-btn glass" id="rBack" aria-label="Выйти из-за стола">${ic('back')}</button>
          <h1 id="rTitle">Стол</h1>
          <button class="icon-btn glass" id="rShare" aria-label="Позвать друзей">${ic('share')}</button>
        </div>
        <div class="room-meta" id="rMeta"><span class="code-chip">${esc(code)}</span></div>
        <div id="rBody" class="deck-${cfg().style}"><div class="empty">Садимся за стол…</div></div>
        <div id="rCtrl" class="room-ctrl"></div>`;
      $('#rBack', el).addEventListener('click', leave);
      $('#rShare', el).addEventListener('click', share);
      $('#rBody', el).addEventListener('click', onBodyClick);
      $('#rCtrl', el).addEventListener('click', onCtrlClick);
      document.addEventListener('visibilitychange', onVis);
      timerT = setInterval(tickTimer, 200);
      if (!N.account.user) {
        $('#rBody', el).innerHTML = `<div class="empty-big">${N.bigIco('users', '#7aa2ff')}<h2>Войди, чтобы сесть за стол</h2><p>Карточные игры идут онлайн, соперникам нужен твой ник.</p>
          <button class="btn btn-primary" data-auth="register">Создать аккаунт</button></div>`;
        $('#rBody', el).addEventListener('click', (e) => { const a = e.target.closest('[data-auth]'); if (a) N.account.openAuth(a.dataset.auth); });
        return;
      }
      try {
        const v = pending && pending.code === code ? pending : await api('POST', `rooms/${code}/join`);
        pending = null;
        apply(v);
        schedule(interval());
      } catch (e) {
        renderGone(e.code === 'room_full' ? 'Мест нет' : e.code === 'in_progress' ? 'Партия уже идёт' : 'Не получилось сесть', errText(e));
      }
    },
    unmount() {
      clearTimeout(pollT);
      clearInterval(timerT);
      document.removeEventListener('visibilitychange', onVis);
      if (betCtl) { betCtl.destroy(); betCtl = null; }
      root = null; room = null;
    },
  });

  async function leave() {
    const inGame = room && ((room.game === 'durak' && room.phase === 'playing' && room.durak && room.durak.hand && room.durak.hand.length) ||
      (room.game === 'bj' && room.phase === 'playing' && room.bj.seats[room.me]));
    if (inGame) {
      const ok = await N.confirm('Уйти из-за стола?', room.game === 'durak' ? 'Партия идёт. За тебя доиграет кот, а ставка останется на столе.' : 'Раздача идёт — твоя рука доиграется автоматически («хватит»).', 'Уйти');
      if (!ok) return;
    }
    const g = room ? room.game : 'durak';
    try { await api('POST', `rooms/${code}/leave`, null, { timeout: 5000 }); } catch (e) {}
    location.hash = '#/cards/' + g;
  }

  async function share() {
    const url = location.origin + location.pathname + '#/room/' + code;
    const text = `Садись за стол «${room ? GAME[room.game] : 'Карты'}» в «Не для нью» — код ${code}`;
    N.haptic('light');
    if (navigator.share) { try { await navigator.share({ title: 'Не для нью', text, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(url); N.toast('Ссылка на стол скопирована'); } catch (e) { N.toast(`Код стола: <b>${code}</b>`); }
  }

  function tickTimer() {
    if (!root || !room) return;
    const bar = $('.tbar i', root);
    if (!bar) return;
    const dl = +bar.dataset.dl, total = +bar.dataset.total;
    if (!dl) { bar.style.width = '0%'; return; }
    const left = Math.max(0, dl - serverNow());
    bar.style.width = ((left / total) * 100).toFixed(1) + '%';
    bar.classList.toggle('low', left < 6000);
    const lbl = $('.tleft', root);
    if (lbl) lbl.textContent = Math.ceil(left / 1000) + ' с';
  }
  const timer = (dl, total) => `<div class="tbar"><i data-dl="${dl || 0}" data-total="${total}"></i></div>`;

  /* ---------- общий рендер ---------- */
  function render() {
    if (!root || !room) return;
    $('#rTitle', root).textContent = GAME[room.game];
    const s = room.settings;
    $('#rMeta', root).innerHTML = `<span class="code-chip">${room.code}</span><span>${room.game === 'bj' ? `${s.decks} кол. в шузе` : `${s.deck} карт · ставка ${s.bet ? short(s.bet) : 'без'}`}</span><span>${ic('users')}${room.players.length}</span>`;
    const body = $('#rBody', root);
    body.className = 'deck-' + cfg().style;
    if (room.game === 'bj') renderBJ(body);
    else renderDurak(body);
    // анимация только для новых карт
    const keys = new Set();
    $$('.pc[data-k]', body).forEach((el) => {
      const k = el.dataset.k;
      keys.add(k);
      if (!prevKeys.has(k)) el.classList.add('deal');
    });
    prevKeys = keys;
    layoutHand();
    tickTimer();
  }

  function setCtrl(mode, html, after) {
    const box = $('#rCtrl', root);
    if (mode === ctrlMode) return false;
    ctrlMode = mode;
    if (betCtl) { betCtl.destroy(); betCtl = null; }
    box.innerHTML = html;
    if (after) after(box);
    return true;
  }

  /* ---------- блэкджек ---------- */
  function renderBJ(body) {
    const g = room.bj, me = room.me, mine = g.seats[me];
    const ph = room.phase;
    let status = '', dl = 0, total = 1;
    if (ph === 'betting') {
      status = mine ? 'Ставка принята — ждём остальных' : 'Делай ставку';
      if (g.betDeadline) { dl = g.betDeadline; total = 12e3; }
    } else if (ph === 'playing') {
      status = g.turn === me ? 'Твой ход' : `Ходит ${esc(nameOf(g.turn))}`;
      dl = g.deadline; total = 25e3;
    } else if (ph === 'done') {
      if (mine) {
        const r = mine.res;
        status = r === 'bj' ? `Блэкджек! +${fmt(mine.payout)}` : r === 'win' ? `Победа · +${fmt(mine.payout)}` : r === 'push' ? 'Ничья — ставка вернулась' : 'Дилер забрал ставку';
      } else status = `У дилера ${g.dealerTotal > 21 ? 'перебор' : g.dealerTotal}`;
      dl = g.doneAt; total = 7e3;
    }
    const hidden = g.dealer.includes('??');
    const others = room.players.filter((p) => p.id !== me);
    body.innerHTML = `
      <div class="felt bj-felt">
        <div class="zone">
          <div class="zone-h"><span>Дилер</span>${g.dealer.length ? `<b class="total">${g.dealerTotal}${hidden ? '+' : ''}</b>` : ''}</div>
          <div class="hand-row">${g.dealer.length ? g.dealer.map((c, i) => card(c, '', 'd' + i + c)).join('') : '<div class="pc ghost"></div><div class="pc ghost"></div>'}</div>
        </div>
        <div class="bj-mid"><div class="status ${ph === 'done' && mine ? (mine.payout > mine.bet ? 'good' : mine.payout < mine.bet ? 'bad' : '') : ''}">${status} <span class="tleft"></span></div>${timer(dl, total)}</div>
        <div class="zone me-zone ${g.turn === me ? 'active' : ''}">
          <div class="zone-h"><span>Ты</span>${mine && mine.hand.length ? `<b class="total ${mine.total > 21 ? 'bad' : ''}">${mine.total}</b>` : ''}${mine ? `<span class="bet-chip">${coin()}${short(mine.bet)}</span>` : ''}</div>
          <div class="hand-row">${mine && mine.hand.length ? mine.hand.map((c, i) => card(c, '', 'm' + room.round + i + c)).join('') : `<div class="pc ghost"></div><div class="pc ghost"></div>`}</div>
        </div>
      </div>
      ${others.length ? `<div class="others">${others.map((p) => {
        const s = g.seats[p.id];
        const res = s && s.res ? { win: 'выиграл', bj: 'блэкджек', push: 'ничья', lose: 'проиграл' }[s.res] : s ? (s.st === 'bust' ? 'перебор' : s.st === 'play' ? (g.turn === p.id ? 'ходит…' : ph === 'betting' ? 'поставил' : 'ждёт') : 'стоп') : ph === 'betting' ? 'думает' : 'не играет';
        return `<div class="oseat ${g.turn === p.id ? 'active' : ''} ${p.online ? '' : 'off'}">
          ${ava(p)}<div class="t"><b>${esc(p.name)}</b><small>${s ? `${coin()}${short(s.bet)} · ` : ''}${res}</small></div>
          <div class="mini-hand">${s && s.hand.length ? s.hand.map((c) => card(c, 'mini')).join('') : ''}</div>
          ${s && s.hand.length ? `<b class="total sm">${s.total}</b>` : ''}
        </div>`;
      }).join('')}</div>` : `<p class="hint center">Один за столом — играй против дилера или позови друзей кнопкой вверху.</p>`}`;

    // управление
    if (ph === 'betting' && !mine) {
      setCtrl('bet', `<div id="bjBet"></div><button class="btn btn-primary block" data-a="bet">Поставить</button>`, (box) => { betCtl = N.betControl($('#bjBet', box), 'bj', 100); });
    } else if (ph === 'playing' && g.turn === me && mine) {
      const canDouble = mine.hand.length === 2 && S.balance >= mine.bet;
      const changed = setCtrl('turn' + room.v, `<div class="act-row">
        <button class="btn btn-glass" data-a="stand">Хватит</button>
        <button class="btn btn-primary" data-a="hit">Ещё</button>
        <button class="btn btn-amber" data-a="double" ${canDouble ? '' : 'disabled'}>×2</button></div>`);
      if (changed) N.haptic('medium');
    } else {
      setCtrl('none', '');
    }
  }

  /* ---------- дурак ---------- */
  const sortHand = (h, ts) => [...h].sort((a, b) => (a[1] === ts) - (b[1] === ts) || 'SCDH'.indexOf(a[1]) - 'SCDH'.indexOf(b[1]) || rv(a) - rv(b));

  function durakState() {
    const d = room.durak, me = room.me;
    if (!d || room.phase !== 'playing') return null;
    const hand = d.hand || [];
    const und = d.table.map((x, i) => (!x.d ? i : -1)).filter((i) => i >= 0);
    const ranks = new Set(d.table.flatMap((x) => (x.d ? [x.a[0], x.d[0]] : [x.a[0]])));
    const canAdd = d.table.length < d.limit && und.length < (d.counts[d.def] || 0);
    const isDef = me === d.def;
    const playable = new Set();
    if (isDef) {
      if (!d.taking) for (const c of hand) if (und.some((i) => beats(c, d.table[i].a, d.ts))) playable.add(c);
    } else if (hand.length) {
      if (!d.table.length) { if (me === d.att) hand.forEach((c) => playable.add(c)); }
      else if (canAdd && !d.passed.includes(me)) for (const c of hand) if (ranks.has(c[0])) playable.add(c);
    }
    return { d, me, hand, und, isDef, playable };
  }

  function renderDurak(body) {
    const d = room.durak, me = room.me;
    const isHost = room.host === me;
    if (room.phase !== 'playing') {
      // лобби или итоги
      let result = '';
      if (room.phase === 'done' && d) {
        const myLed = (room.ledger || []).find((x) => x.r === room.round);
        const delta = myLed ? myLed.payout - myLed.stake : 0;
        result = `<div class="result-banner ${d.loser === me ? 'bad' : 'good'}">
          ${d.draw ? '<b>Ничья</b><span>Все вышли одновременно</span>' : d.loser === me ? '<b>Ты дурак</b><span>Бывает. Реванш?</span>' : `<b>Дурак — ${esc(nameOf(d.loser))}</b><span>Ты не дурак!</span>`}
          ${myLed && myLed.stake ? `<em class="${delta >= 0 ? 'c-green' : 'c-red'}">${delta >= 0 ? '+' : '−'}${short(Math.abs(delta))}</em>` : ''}
        </div>`;
      }
      body.innerHTML = `${result}
        <div class="list glass seats">${room.players.map((p) => `
          <div class="row">${ava(p)}<span class="t">${esc(p.name)}${p.id === me ? ' <span class="me-pill">ты</span>' : ''}<small>${p.id === room.host ? 'хозяин стола' : p.bot ? 'кот-бот' : p.online ? 'в сети' : 'отошёл'}</small></span>
            ${p.id === room.host ? `<span class="crown">${ic('crown')}</span>` : ''}
            ${isHost && p.bot ? `<button class="icon-btn sm" data-a="bot_remove" data-id="${p.id}" aria-label="Убрать бота">${ic('close')}</button>` : ''}
          </div>`).join('')}
          ${Array.from({ length: Math.max(0, room.settings.max - room.players.length) }, () => `<div class="row free"><span class="ava empty"></span><span class="t">Свободное место</span></div>`).join('')}
        </div>
        <p class="hint center">${isHost ? 'Позови друзей кнопкой вверху или добавь котов-ботов, потом жми «Начать».' : 'Ждём, пока хозяин стола начнёт игру.'}</p>`;
      const full = room.players.length >= room.settings.max;
      if (isHost) {
        setCtrl(`host${room.players.length}${room.phase}`, `<div class="act-row">
          <button class="btn btn-glass" data-a="bot_add" ${full ? 'disabled' : ''}>${ic('cat')}Кот</button>
          <button class="btn btn-primary" data-a="start" ${room.players.length < 2 ? 'disabled' : ''}>${room.phase === 'done' ? 'Ещё партию' : 'Начать'}</button></div>`);
      } else setCtrl('wait', '');
      return;
    }

    const st = durakState();
    const order = [];
    const i0 = d.seats.indexOf(me);
    for (let k = 1; k < d.seats.length; k++) order.push(d.seats[(Math.max(0, i0) + k) % d.seats.length]);
    if (i0 < 0) order.unshift(...d.seats.filter((x) => !order.includes(x)));
    const role = (id) => (d.out.includes(id) ? 'вышел' : id === d.def ? (d.taking ? 'берёт' : 'отбивается') : id === d.att ? 'ходит' : d.passed.includes(id) ? 'пас' : '');
    const allBeaten = d.table.length && st.und.length === 0;
    const iOut = !st.hand.length && !d.deck;
    let status;
    if (iOut) status = 'Ты вышел — ждём конца партии';
    else if (st.isDef) status = d.taking ? 'Берёшь — сейчас подкинут' : st.und.length ? (st.playable.size ? 'Отбивайся' : 'Нечем крыть — бери') : 'Отбился — ждём «бито»';
    else if (!d.table.length) status = d.att === me ? 'Твой ход — заходи' : `Заходит ${esc(nameOf(d.att))}`;
    else if (d.passed.includes(me)) status = 'Ты спасовал';
    else if (d.taking) status = st.playable.size ? 'Соперник берёт — можно подкинуть' : 'Соперник берёт';
    else if (allBeaten) status = st.playable.size ? 'Подкинь или жми «Бито»' : 'Жми «Бито»';
    else status = `Отбивается ${esc(nameOf(d.def))}`;
    const myTurnish = st.playable.size > 0 || (st.isDef && st.und.length && !d.taking);

    body.innerHTML = `
      <div class="opps">${order.map((id) => {
        const p = room.players.find((x) => x.id === id) || { id, name: '—' };
        const r = role(id);
        return `<div class="opp ${id === d.def ? 'def' : ''} ${id === d.att ? 'att' : ''} ${p.online ? '' : 'off'}">
          ${ava(p)}<b>${esc(p.name)}</b>
          <span class="opp-cards">${d.counts[id] ? `<i class="pc back mini"></i>${d.counts[id]}` : '—'}</span>
          ${r ? `<span class="role">${r}</span>` : ''}
        </div>`;
      }).join('')}</div>
      <div class="felt durak-felt">
        <div class="deckpile">
          ${d.deck ? `<div class="trump-card">${card(d.trump)}</div>${d.deck > 1 ? card('??', 'pile') : ''}<span class="deck-n">${d.deck}</span>` : `<div class="trump-only">${suitIcon(d.ts)}</div>`}
          <span class="trump-name">козырь · ${SUIT_NAME[d.ts]}</span>
        </div>
        <div class="table-cards ${selected ? 'picking' : ''}">
          ${d.table.length ? d.table.map((x, i) => `
            <div class="pair ${!x.d && selected && beats(selected, x.a, d.ts) ? 'target' : ''}" data-i="${i}">
              ${card(x.a, '', 'a' + x.a)}${x.d ? card(x.d, 'cover', 'd' + x.d) : ''}
            </div>`).join('') : '<div class="table-empty">Стол пуст</div>'}
        </div>
      </div>
      <div class="d-status ${myTurnish ? 'mine' : ''}">${status} <span class="tleft"></span></div>
      ${timer(d.deadline, 30e3)}
      <div class="myhand ${st.isDef ? 'def' : ''}" id="dHand">
        ${sortHand(st.hand, d.ts).map((c) => card(c, `${st.playable.has(c) ? 'ok' : myTurnish ? 'no' : ''} ${selected === c ? 'sel' : ''} ${c[1] === d.ts ? 'trump' : ''}`, 'h' + c)).join('')}
      </div>`;

    let btns = '';
    if (st.isDef && st.und.length && !d.taking) btns = `<button class="btn btn-red block" data-a="take">Беру</button>`;
    else if (!st.isDef && st.hand.length && d.table.length && !d.passed.includes(me)) {
      btns = `<button class="btn ${allBeaten && !d.taking ? 'btn-green' : 'btn-glass'} block" data-a="pass">${d.taking ? 'Хватит, пусть берёт' : allBeaten ? 'Бито' : 'Пас'}</button>`;
    }
    setCtrl('d' + btns, btns);
  }

  function layoutHand() {
    const h = $('#dHand', root);
    if (!h) return;
    const cards = h.children.length;
    const cw = parseFloat(getComputedStyle(h).getPropertyValue('--cw')) || 58;
    const W = h.clientWidth;
    const step = cards > 1 ? Math.min(cw + 6, (W - cw) / (cards - 1)) : cw;
    h.style.setProperty('--step', step + 'px');
  }
  addEventListener('resize', () => { if (root) layoutHand(); });

  function onBodyClick(e) {
    if (!room || sending) return;
    const btn = e.target.closest('[data-a]');
    if (btn) return onCtrlClick(e);
    if (room.game !== 'durak' || room.phase !== 'playing') return;
    const st = durakState();
    const pc = e.target.closest('#dHand .pc');
    if (pc) {
      const c = pc.dataset.c;
      if (!st.playable.has(c)) { N.haptic('error'); pc.classList.remove('shake'); void pc.offsetWidth; pc.classList.add('shake'); return; }
      N.haptic('light');
      if (!st.isDef) { act({ type: 'play', card: c }); return; }
      const targets = st.und.filter((i) => beats(c, st.d.table[i].a, st.d.ts));
      if (targets.length === 1) { act({ type: 'beat', card: c, i: targets[0] }); return; }
      selected = selected === c ? null : c;
      render();
      if (selected) N.toast('Выбери, какую карту побить');
      return;
    }
    const pair = e.target.closest('.pair.target');
    if (pair && selected) { act({ type: 'beat', card: selected, i: +pair.dataset.i }); }
  }

  function onCtrlClick(e) {
    const b = e.target.closest('[data-a]');
    if (!b || b.disabled || !room) return;
    const a = b.dataset.a;
    N.haptic('light');
    if (a === 'bet') {
      const v = betCtl ? betCtl.value : 0;
      if (v > S.balance) { N.broke(); return; }
      act({ type: 'bet', amount: v });
    } else if (a === 'double') {
      const mine = room.bj.seats[room.me];
      if (!mine || S.balance < mine.bet) { N.broke(); return; }
      act({ type: 'double' });
    } else if (a === 'bot_remove') act({ type: 'bot_remove', id: b.dataset.id });
    else if (a === 'start') {
      if (room.settings.bet > S.balance) { N.broke(); return; }
      act({ type: 'start' });
    } else act({ type: a });
  }
})();
