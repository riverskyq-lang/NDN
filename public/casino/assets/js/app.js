/* Лобби, профиль и запуск */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  const { $, $$, fmt, short, fmtX, coin, ic, esc } = N;

  const LORE_URL = '/lore/';
  const HUB_URL = '/';
  const GAMES = [
    { id: 'slots', name: 'Слоты', sub: '3×3 · 5 линий', icon: 'slots', c: '#ffb340', tag: '×250' },
    { id: 'crash', name: 'Краш', sub: 'Забери до взлёта', icon: 'crash', c: '#ff5a4f', tag: '×1000' },
    { id: 'cards/bj', name: 'Блэкджек', sub: 'Против дилера', icon: 'cards', c: '#32d74b', tag: 'онлайн' },
    { id: 'cards/durak', name: 'Дурак', sub: 'С друзьями и котами', icon: 'fan', c: '#4fd1e8', tag: 'онлайн' },
    { id: 'chess', name: 'Шахматы', sub: 'С котом или онлайн', icon: 'chess', c: '#e6c27a', tag: 'онлайн' },
    { id: 'mines', name: 'Минёр', sub: 'Алмазы и мины', icon: 'mines', c: '#3ee08f' },
    { id: 'plinko', name: 'Плинко', sub: 'Шарик решит', icon: 'plinko', c: '#7aa2ff', tag: '×1000' },
    { id: 'dice', name: 'Дайс', sub: 'Больше или меньше', icon: 'dice', c: '#a07bff' },
    { id: 'roulette', name: 'Рулетка', sub: 'Европейская, одно зеро', icon: 'roulette', c: '#32d74b', tag: '×36' },
    { id: 'rr', name: 'Русская рулетка', sub: 'Шесть гнёзд, нервы', icon: 'rr', c: '#ff8a3d', tag: '×19' },
    { id: 'wheel', name: 'Колесо', sub: 'Халява раз в 3 часа', icon: 'wheel', c: '#ff6b9a' },
  ];
  const GAME_NAME = { slots: 'Слоты', crash: 'Краш', mines: 'Минёр', plinko: 'Плинко', dice: 'Дайс', bj: 'Блэкджек', durak: 'Дурак', chess: 'Шахматы', roulette: 'Рулетка', rr: 'Русская рулетка' };
  // мини-игры: без ставок, монеты за очки (mini.js)
  const MINI = [
    { id: 'blocks', name: 'Блоки', sub: 'Собирай линии', icon: 'blocks', c: '#4fd1e8' },
    { id: '2048', name: '2048', sub: 'Складывай плитки', icon: 'g2048', c: '#ffd60a' },
  ];
  const GAME_ICON = { bj: 'cards', durak: 'fan', chess: 'chess' };
  const tapLine = () => `ур. ${N.tapper.levelIndex() + 1} · ${N.tapper.levelName()} · +${short(N.tapper.rate())} в час`;

  /* ---------- Лобби ---------- */
  let offLobby = null;
  N.view('lobby', {
    title: '',
    mount(el) {
      const wheelReady = Date.now() >= S.bonus.wheelReady;
      el.innerHTML = `
        <section class="hero glass">
          <button class="hero-logo-btn" id="lLogo" type="button" aria-label="Не для нью"><img class="hero-logo" src="${N.LOGO}" alt="" width="900" height="399" draggable="false"></button>
        </section>
        <div id="lBp">${N.bp ? N.bp.ctaHtml() : ''}</div>
        <a class="promo glass" href="#/tap">
          <span class="promo-art" style="--art:url(/assets/img/door-casino.png);--d:2s" aria-hidden="true"><span class="promo-art__fill"></span><span class="promo-art__sheen"></span></span>
          <div class="t"><b>Тапалка</b><span id="lTap">${tapLine()}</span></div>
          ${ic('chev')}
        </a>
        <a class="promo glass" href="${LORE_URL}">
          <span class="promo-art" style="--art:url(/assets/img/door-lore.png);--d:3.2s" aria-hidden="true"><span class="promo-art__fill"></span><span class="promo-art__sheen"></span></span>
          <div class="t"><b>Ознакомиться с лором</b><span>Музы, кош, біль</span></div>
          ${ic('chev')}
        </a>
        <a class="promo glass hub-cta" href="${HUB_URL}">
          <span class="promo-art" style="--art:url(/casino/assets/img/hub-art.png);--d:4.4s" aria-hidden="true"><span class="promo-art__fill"></span><span class="promo-art__sheen"></span></span>
          <div class="t"><b>НДН хаб</b><span>Мнения о Жанне и НДН</span></div>
          ${ic('chev')}
        </a>
        ${!N.account.user && !N.account.apiMissing ? `
        <button class="promo glass cloud-cta" id="lCloud">
          ${N.ico('cloud', '#7aa2ff', 'cloud-ic')}
          <div class="t"><b>Играй с любого устройства</b><span>Аккаунт, рейтинг и игры с друзьями</span></div>
          ${ic('chev')}
        </button>` : ''}
        <div class="games">
          ${GAMES.map((g) => `
            <a class="tile glass" href="#/${g.id}" style="--tint:${g.c}">
              <div class="tile-ic">${ic(g.icon)}</div>
              ${g.id === 'wheel' ? (wheelReady ? '<span class="tag">готово</span>' : '') : g.tag ? `<span class="tag">${g.tag}</span>` : ''}
              <div><b>${g.name}</b><span>${g.sub}</span></div>
            </a>`).join('')}
        </div>
        <h2 class="section-title">Мини-игры</h2>
        <div class="games">
          ${MINI.map((g) => `
            <a class="tile glass" href="#/${g.id}" style="--tint:${g.c}">
              <div class="tile-ic">${ic(g.icon)}</div>
              ${(S[g.id === '2048' ? 'g2048' : g.id] || {}).best ? `<span class="tag">рекорд ${short((S[g.id === '2048' ? 'g2048' : g.id] || {}).best)}</span>` : ''}
              <div><b>${g.name}</b><span>${g.sub}</span></div>
            </a>`).join('')}
        </div>
        <button class="footnote egg" id="lNote" type="button">${NOTE}</button>`;
      const cta = $('#lCloud', el);
      if (cta) cta.addEventListener('click', () => { N.haptic('light'); N.account.openAuth('register'); });
      $('#lLogo', el).addEventListener('click', (e) => eggLogo(e.currentTarget));
      if (S.eggs.logo) eggSound(true);   // пасхалка уже найдена — подгружаем звук заранее
      $('#lNote', el).addEventListener('click', (e) => eggNote(e.currentTarget));
      offLobby = N.onBalance(() => {
        const t = $('#lTap', el);
        if (t) t.textContent = tapLine();
      });
    },
    unmount() { if (offLobby) offLobby(); offLobby = null; clearTimeout(noteT); noteWin = false; },
  });

  /* ---------- Пасхалки лобби: каждая платит один раз (флаги в S.eggs, едут в облако вместе с сохранением) ---------- */
  const NOTE = 'Жанна разбань vitaincc';
  const NOTE_WIN = 4000; // сколько секунд горит «Музы вами гордятся» и можно нажать ещё раз
  const VITA_TG = 'https://t.me/vitainccc'; // когда оба бонуса надписи забраны, она ведёт в канал Виталии
  let noteT = 0, noteWin = false;
  const pop = (node, cls) => { node.classList.remove(cls); void node.offsetWidth; node.classList.add(cls); };
  const burstAt = (node, n) => { const r = node.getBoundingClientRect(); N.fx.burst(r.left + r.width / 2, r.top + r.height / 2, n); };

  // звук логотипа: играет при каждом нажатии после того, как пасхалка найдена и монеты забраны
  let eggSnd = null;
  function eggSound(preloadOnly) {
    if (!eggSnd) {
      eggSnd = new Audio();
      eggSnd.preload = 'auto';
      eggSnd.src = eggSnd.canPlayType('audio/mp4') ? 'assets/sound/logo-egg.m4a' : 'assets/sound/logo-egg.mp3';
    }
    if (preloadOnly || !S.settings.sound) return;
    try {
      eggSnd.pause();
      eggSnd.currentTime = 0;
      const p = eggSnd.play();
      if (p && p.catch) p.catch(() => {});
    } catch (e) {}
  }

  function eggLogo(btn) {
    pop(btn, 'boing');
    if (S.eggs.logo) { eggSound(); return; }
    S.eggs.logo = 1;
    N.addCoins(500);
    burstAt(btn, 40);
    N.audio.coin(); N.haptic('success');
    N.toast(`Это было легко: <b>+${fmt(500)}</b>`, 'win');
  }

  function noteShow(el, text, amount, ms, timer) {
    clearTimeout(noteT);
    el.innerHTML = `<span>${text}</span> <b>+${fmt(amount)}</b>`;
    el.style.setProperty('--ms', ms + 'ms');
    el.classList.add('lit');
    el.classList.toggle('timer', timer);
    pop(el, 'pop');
    noteT = setTimeout(() => {
      noteWin = false;
      el.classList.remove('lit', 'timer', 'pop');
      el.textContent = NOTE;
    }, ms);
  }

  function eggNote(el) {
    const E = S.eggs;
    if (noteWin && !E.note2) {
      noteWin = false;
      E.note2 = 1;
      N.addCoins(8888);
      noteShow(el, 'А ты настойчивый)', 8888, 3200, false);
      burstAt(el, 90);
      N.audio.big(); N.haptic('success');
      return;
    }
    if (E.note) {
      if (!E.note2 || noteWin || el.classList.contains('lit')) return; // пока горит «А ты настойчивый)» — не уводим
      pop(el, 'pop'); N.haptic('light');
      const tg = window.Telegram && window.Telegram.WebApp;
      if (tg && tg.openTelegramLink && tg.initData) tg.openTelegramLink(VITA_TG);
      else window.open(VITA_TG, '_blank', 'noopener');
      return;
    }
    E.note = 1;
    noteWin = true;
    N.addCoins(25000);
    noteShow(el, 'Музы вами гордятся', 25000, NOTE_WIN, true);
    burstAt(el, 50);
    N.audio.win(); N.haptic('success');
  }

  /* ---------- Профиль ---------- */
  function ago(t) {
    const s = (Date.now() - t) / 1000;
    if (s < 60) return 'только что';
    if (s < 3600) return Math.floor(s / 60) + ' мин назад';
    if (s < 86400) return Math.floor(s / 3600) + ' ч назад';
    return new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
  }
  function historyHtml() {
    if (!S.history.length) return '<div class="empty">Ставок пока нет</div>';
    return S.history.slice(0, 30).map((h) => {
      const profit = h.p - h.b;
      return `<div class="row">
        <span class="ic">${ic(GAME_ICON[h.g] || h.g)}</span>
        <span class="t">${GAME_NAME[h.g] || h.g}<small>${ago(h.t)} · ставка ${short(h.b)}</small></span>
        <span class="r ${profit > 0 ? 'c-green' : profit < 0 ? 'muted' : ''}">${profit > 0 ? '+' : profit < 0 ? '−' : ''}${short(Math.abs(profit))}<small>${h.p > 0 ? fmtX(h.m) : 'мимо'}</small></span>
      </div>`;
    }).join('');
  }
  function statsHtml() {
    const st = S.stats, T = S.tapper;
    const net = st.won - st.wagered;
    const items = [
      ['Баланс', fmt(S.balance)],
      ['Ставок сделано', fmt(st.bets)],
      ['Поставлено', short(st.wagered)],
      ['Выиграно', short(st.won)],
      ['Итог казино', `<span class="${net >= 0 ? 'c-green' : 'c-red'}">${net >= 0 ? '+' : '−'}${short(Math.abs(net))}</span>`],
      ['Лучший выигрыш', short(st.bestWin)],
      ['Макс. множитель', st.bestMult ? fmtX(st.bestMult) : 'нет'],
      ['Тапов', fmt(T.taps)],
      ['Заработано тапалкой', short(T.earned)],
      ['Доход в час', '+' + short(N.tapper.rate())],
      ['Котэк', 'ур. ' + S.kotek.lvl],
      ['Достижений', N.ach.count() + ' из ' + N.ach.LIST.length],
    ];
    return items.map(([k, v]) => `<div class="stat"><span>${k}</span><b>${v}</b></div>`).join('');
  }

  let offProf = null, offAva = null;
  // своя аватарка (если есть аккаунт и она загружена), иначе — фото по умолчанию
  const profAva = () => {
    const url = N.account.avatar;
    return `<img src="${url ? esc(url) : 'assets/img/avatar.jpg'}" alt="" onerror="this.src='assets/img/avatar.jpg'"><span class="cam">${ic('camera')}</span>`;
  };
  N.view('profile', {
    title: 'Профиль',
    mount(el) {
      const lvl = N.tapper.levelName();
      const since = new Date(S.createdAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
      el.innerHTML = `
        <div class="ghead"><h1>Профиль</h1></div>
        <div class="prof-head glass">
          <button class="prof-ava" id="pAva" type="button" aria-label="Аватарка">${profAva()}</button>
          <div class="t">
            <input class="name-input" id="pName" value="${esc(N.account.user || S.name)}" maxlength="24" aria-label="Имя" autocomplete="off" spellcheck="false" enterkeyhint="done" ${N.account.user ? 'readonly' : ''}>
            <span>ур. ${N.tapper.levelIndex() + 1} · ${lvl} · с ${since}</span>
            <span class="prof-badges" id="pBadges">${N.account.badgeChips(N.account.badges)}</span>
          </div>
        </div>
        <div id="pAcc" class="acc-wrap"></div>
        <h2 class="section-title">Достижения</h2>
        <div id="pAch">${N.ach.summaryHtml()}</div>
        ${N.promo ? N.promo.html() : ''}
        <h2 class="section-title">Статистика</h2>
        <div class="stats-grid" id="pStats">${statsHtml()}</div>
        <h2 class="section-title">Последние ставки</h2>
        <div class="list glass" id="pHist">${historyHtml()}</div>
        <h2 class="section-title">Настройки</h2>
        <div class="list glass">
          <button class="row btn-row" id="pKotek">${N.ico('cat', '#ffb340', 'ic')}<span class="t">Имя котэка<small id="pKotekName">${esc(N.kotek ? N.kotek.name : 'Хината')}</small></span>${ic('chev')}</button>
          <label class="row">${N.ico('sound', '#ffb340', 'ic')}<span class="t">Звук</span><span class="switch"><input type="checkbox" id="sSound" ${S.settings.sound ? 'checked' : ''}><i></i></span></label>
          <label class="row">${N.ico('vibrate', '#a07bff', 'ic')}<span class="t">Вибрация<small>На iPhone с iOS 18</small></span><span class="switch"><input type="checkbox" id="sHap" ${S.settings.haptics ? 'checked' : ''}><i></i></span></label>
          <button class="row btn-row" id="pInstall">${N.ico('plus-sq', '#32d74b', 'ic')}<span class="t">Установить как приложение</span>${ic('chev')}</button>
          <button class="row btn-row" id="pExport">${N.ico('upload', '#7aa2ff', 'ic')}<span class="t">Экспорт сохранения</span>${ic('chev')}</button>
          <button class="row btn-row" id="pImport">${N.ico('download', '#4fd1e8', 'ic')}<span class="t">Импорт сохранения</span>${ic('chev')}</button>
          <button class="row btn-row danger" id="pReset">${N.ico('trash', '#ff5a4f', 'ic')}<span class="t">Сбросить прогресс</span></button>
        </div>
        <p class="footnote">«Не для нью» шуточный проект. Монеты ничего не стоят, их нельзя купить или вывести.<br>В настоящие казино лучше не играть.</p>
        <div class="lore-links"><a class="lore-link" href="${HUB_URL}">← ндн хаб</a><a class="lore-link" href="${LORE_URL}">лор ндн</a></div>`;
      N.account.card($('#pAcc', el));
      if (N.promo) N.promo.bind(el);
      $('#pAva', el).addEventListener('click', () => { N.haptic('light'); N.account.avatarMenu(); });
      offAva = N.account.onChange(() => {
        const b = $('#pAva', el); if (b) b.innerHTML = profAva();
        const g = $('#pBadges', el); if (g) g.innerHTML = N.account.badgeChips(N.account.badges);
      });

      const name = $('#pName', el);
      if (N.account.user) name.addEventListener('click', () => N.toast('Ник аккаунта поменять нельзя'));
      name.addEventListener('input', () => { S.name = name.value.slice(0, 24); N.save(); });
      name.addEventListener('blur', () => { S.name = name.value.trim() || 'Не нью'; name.value = S.name; N.save(); });
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); });
      $('#sSound', el).addEventListener('change', (e) => { S.settings.sound = e.target.checked; N.save(); if (S.settings.sound) N.audio.coin(); });
      $('#sHap', el).addEventListener('change', (e) => { S.settings.haptics = e.target.checked; N.save(); N.haptic('medium'); });
      $('#pInstall', el).addEventListener('click', installHelp);
      $('#pKotek', el).addEventListener('click', () => { if (N.kotek) N.kotek.renameSheet(); });
      $('#pExport', el).addEventListener('click', exportSave);
      $('#pImport', el).addEventListener('click', importSave);
      $('#pReset', el).addEventListener('click', async () => {
        const ok = await N.confirm('Сбросить всё?', 'Баланс, тапалка, статистика и история удалятся без возврата. Ты снова станешь нью.', 'Сбросить');
        if (!ok) return;
        N.wipe();
        location.hash = '#/';
        location.reload();
      });
      let tm = 0;
      offProf = N.onBalance(() => {
        if (tm) return;
        tm = setTimeout(() => {
          tm = 0;
          const s = $('#pStats', el), h = $('#pHist', el), a = $('#pAch', el);
          if (s) s.innerHTML = statsHtml();
          if (a) a.innerHTML = N.ach.summaryHtml();
          if (h) h.innerHTML = historyHtml();
        }, 400);
      });
    },
    unmount() { if (offProf) offProf(); if (offAva) offAva(); offProf = offAva = null; },
  });

  /* Код сохранения шифрует и проверяет сервер (POST /api/save/export и /api/save/import): исправить его руками нельзя.
     Работает только с аккаунтом и только для своего аккаунта. */
  const codeErr = (e) => ({
    old_code: 'Код старого формата больше не подходит. Сделай новый экспорт',
    bad_code: 'Код не подходит. Проверь, что скопировал целиком и ничего не менял',
    other_account: 'Это код другого аккаунта, загрузить можно только свой',
    flagged: 'Модераторы проверяют твоё сохранение, экспорт пока закрыт',
    no_api: 'Нет связи с сервером', unauthorized: 'Сначала войди в аккаунт',
  }[e && e.code] || 'Не получилось. Попробуй ещё раз');
  async function exportSave() {
    if (!N.account.user) { N.toast('Для экспорта войди в аккаунт'); N.account.openAuth(); return; }
    N.save(true);
    let code;
    try {
      await N.account.syncNow();
      code = (await N.account.api('POST', 'save/export')).code;
    } catch (e) { N.toast(codeErr(e), 'lose'); return; }
    N.sheet({
      html: `<h2>Экспорт сохранения</h2><p>Скопируй код и сохрани где-нибудь. Это резервная копия, загрузить её можно только в этот же аккаунт.</p><textarea id="exp" readonly>${code}</textarea>`,
      actions: [
        { label: 'Закрыть' },
        {
          label: 'Скопировать', cls: 'btn-primary',
          onClick(wrap) {
            const ta = $('#exp', wrap);
            const done = () => N.toast('Скопировано');
            if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(done, () => { ta.select(); document.execCommand('copy'); done(); });
            else { ta.select(); document.execCommand('copy'); done(); }
            return false;
          },
        },
      ],
    });
  }
  function importSave() {
    if (!N.account.user) { N.toast('Для импорта войди в аккаунт'); N.account.openAuth(); return; }
    N.sheet({
      html: `<h2>Импорт сохранения</h2><p>Вставь код из экспорта этого аккаунта. Текущий прогресс заменится.</p><textarea id="imp" placeholder="NDN2:…" autocomplete="off" spellcheck="false"></textarea>`,
      actions: [
        { label: 'Отмена' },
        {
          label: 'Загрузить', cls: 'btn-primary',
          onClick(wrap) { (async () => {
            try {
              const r = await N.account.api('POST', 'save/import', { code: $('#imp', wrap).value });
              N.importRaw(r.save);
              localStorage.setItem('ndn.sync.v1', JSON.stringify({ rev: r.rev, at: Date.now() }));
              location.hash = '#/profile';
              location.reload();
            } catch (e) {
              N.toast(codeErr(e), 'lose');
              N.haptic('error');
            }
          })(); return false; },
        },
      ],
    });
  }
  function installHelp() {
    N.sheet({
      html: `${N.bigIco('plus-sq', '#32d74b')}
        <h2 class="center">Казино на экране «Домой»</h2>
        <ul class="rules">
          <li><b>iPhone (Safari):</b> кнопка «Поделиться» → «На экран „Домой“».</li>
          <li><b>Android (Chrome):</b> меню ⋮ → «Добавить на главный экран».</li>
          <li>Откроется без адресной строки, как настоящее приложение, и будет работать офлайн.</li>
        </ul>`,
      actions: [{ label: 'Понятно', cls: 'btn-primary' }],
    });
  }

  function welcome() {
    N.sheet({
      html: `<img class="welcome-logo" src="${N.LOGO}" alt="Не для нью" style="width:70%;margin:10px auto 18px">
        <h2 class="center">Добро пожаловать</h2>
        <p class="center">Тебе выдали <b style="color:var(--text)">1 000 монет</b>. Они ненастоящие: ничего нельзя купить или вывести.</p>
        <p class="center">Кончатся, иди в тапалку. Там фото, по которому надо тапать. Да, это и есть экономика.</p>`,
      // если вход уже сделан в хабе, кнопка «У меня аккаунт» не нужна
      actions: N.account.user ? [{ label: 'Погнали', cls: 'btn-primary' }] : [{ label: 'У меня аккаунт', value: 'login' }, { label: 'Погнали', cls: 'btn-primary' }],
    }).then((v) => { if (v === 'login') N.account.openAuth('login'); });
  }

  /* ---------- запуск ---------- */
  N.emitBalance({ instant: true });
  addEventListener('hashchange', N.route);
  N.route();
  N.tapper.tick();
  setInterval(N.tapper.tick, 1000);
  N.account.init();
  if (N.inv) N.inv.init();
  if (N.isNew) setTimeout(welcome, 350);

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
