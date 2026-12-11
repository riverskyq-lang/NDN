/* Аккаунты, облачная синхронизация и общий рейтинг (сервер — Netlify Functions + Blobs) */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  const { $, $$, fmt, short, esc, ic, coin } = N;

  const AUTH_KEY = 'ndn.auth.v1', SYNC_KEY = 'ndn.sync.v1', DEV_KEY = 'ndn.device', API_KEY = 'ndn.api';
  const PUSH_EVERY = 45e3;

  const readLS = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
  const writeLS = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };

  let auth = readLS(AUTH_KEY);                 // { token, name, ava } — общий с хабом (/)
  let sync = readLS(SYNC_KEY) || { rev: 0, at: 0 };
  let device = null;
  try {
    device = localStorage.getItem(DEV_KEY);
    if (!device) { device = Array.from({ length: 16 }, () => Math.floor(N.rnd() * 16).toString(16)).join(''); localStorage.setItem(DEV_KEY, device); }
  } catch (e) { device = 'nostorage'; }

  let status = auth ? 'idle' : 'guest';        // guest | idle | syncing | ok | error | offline
  let social = null, isMod = false;            // с сервера вместе с сохранением: мнения/лайки в хабе, права модератора
  let badges = [];                             // значки в профиле (с сервера, BADGES в lib.mjs)
  let tgLinked = false;                        // аккаунт привязан к Telegram (вход в мини-приложении без пароля)
  let lastPushed = '', lastPushAt = 0, pushing = false, pushT = 0;
  const subs = new Set();
  const setStatus = (s) => { status = s; subs.forEach((f) => { try { f(s); } catch (e) {} }); };

  const ERR = {
    bad_name: 'Ник от 3 до 20 символов: буквы, цифры, «_», «.» или «-»',
    bad_password: 'Пароль от 6 символов',
    taken: 'Такой ник уже занят',
    bad_credentials: 'Неверный ник или пароль',
    no_api: 'Сервер аккаунтов недоступен: сайт задеплоен без функций',
    network: 'Нет связи с сервером',
    timeout: 'Сервер не ответил, попробуй ещё раз',
    unauthorized: 'Сессия истекла, войди снова',
    too_big: 'Сохранение слишком большое',
    server: 'Ошибка сервера, попробуй позже',
    busy: 'Сервер занят, попробуй ещё раз',
    bad_image: 'Не получилось прочитать картинку',
    image_too_big: 'Картинка больше 1 МБ',
    no_player: 'Такого игрока уже нет',
    forbidden: 'Это может только модератор',
    self: 'Свой аккаунт так удалить нельзя',
    is_mod: 'Аккаунт модератора удалить нельзя',
    already_mod: 'Он уже модератор',
    bad_old_password: 'Текущий пароль не подходит',
    root_only: 'Снимать модераторов могут только riverskyq и vitaincc',
    is_root: 'Постоянного модератора снять нельзя',
    not_mod: 'Он уже не модератор',
    no_trash: 'Этого аккаунта уже нет в корзине',
    bad_amount: 'Выдать можно от 1 монеты до 1 трлн за раз',
    self_give: 'Выдавать монеты себе могут только riverskyq и vitaincc',
  };
  const inHours = (t) => {
    const m = Math.max(1, Math.ceil((t - Date.now()) / 60000));
    return m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч${m % 60 ? ' ' + (m % 60) + ' мин' : ''}`;
  };
  const dateLong = (t) => new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  const errText = (e) => {
    if (e && e.code === 'name_locked' && e.data && e.data.until) return `Этот ник недавно удалили. Он освободится ${dateLong(e.data.until)}`;
    if (e && e.code === 'promote_soon' && e.data && e.data.next) return `Назначать модераторов можно раз в сутки, снова через ${inHours(e.data.next)}`;
    if (e && e.code === 'login_limit' && e.data && e.data.next) return `Слишком много неверных паролей. Попробуй через ${inHours(e.data.next)}`;
    return ERR[e && e.code] || 'Что-то пошло не так';
  };
  function setAva(url) {
    if (!auth) return;
    auth = { ...auth, ava: url || null };
    writeLS(AUTH_KEY, auth);
    subs.forEach((f) => { try { f(status); } catch (e) {} });
  }

  async function api(method, path, body, { keepalive = false, timeout = 12000 } = {}) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeout);
    try {
      const headers = { 'content-type': 'application/json' };
      if (auth) headers.authorization = 'Bearer ' + auth.token;
      const res = await fetch('/api/' + path, {
        method, headers, keepalive, cache: 'no-store', signal: ctrl.signal,
        body: body ? JSON.stringify(body) : undefined,
      });
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) { remember(false); throw Object.assign(new Error('no_api'), { code: 'no_api' }); }
      remember(true);
      const data = await res.json();
      if (!res.ok) throw Object.assign(new Error(data.error || 'error'), { code: data.error || 'server', status: res.status, data });
      return data;
    } catch (e) {
      if (e.name === 'AbortError') e.code = 'timeout';
      if (!e.code) e.code = 'network';
      throw e;
    } finally {
      clearTimeout(t);
    }
  }
  function remember(ok) { try { sessionStorage.setItem(API_KEY, ok ? 'ok' : 'no'); } catch (e) {} }
  const apiKnownMissing = () => { try { return sessionStorage.getItem(API_KEY) === 'no'; } catch (e) { return false; } };

  /* ---------- синхронизация ---------- */
  const snapshot = () => JSON.stringify(S);

  function schedule() {
    if (!auth || pushT) return;
    const wait = Math.max(5000, PUSH_EVERY - (Date.now() - lastPushAt));
    pushT = setTimeout(() => { pushT = 0; push(); }, wait);
  }
  N.onWrite = schedule;

  async function push(force = false, keepalive = false) {
    if (!auth || pushing) return;
    const snap = snapshot();
    if (!force && snap === lastPushed) return;
    pushing = true;
    if (!keepalive) setStatus('syncing');
    try {
      const r = await api('PUT', 'save', { save: S, rev: sync.rev, device }, { keepalive });
      sync = { rev: r.rev, at: Date.now() };
      writeLS(SYNC_KEY, sync);
      lastPushed = snap;
      lastPushAt = Date.now();
      setStatus('ok');
    } catch (e) {
      if (e.code === 'conflict' && e.data) adopt(e.data, 'Прогресс обновлён с другого устройства');
      else if (e.code === 'unauthorized') expire();
      else setStatus(e.code === 'no_api' ? 'offline' : 'error');
    } finally {
      pushing = false;
    }
  }

  function adopt(data, msg) {
    try { sessionStorage.setItem('ndn.msg', msg); } catch (e) {}
    sync = { rev: data.rev, at: Date.now() };
    writeLS(SYNC_KEY, sync);
    N.importRaw(data.save);
    location.reload();
  }

  function expire() {
    auth = null;
    writeLS(AUTH_KEY, null);
    writeLS(SYNC_KEY, null);
    sync = { rev: 0, at: 0 };
    setStatus('guest');
    N.toast('Сессия истекла. Войди снова, прогресс в облаке цел', 'lose long');
  }

  async function pull() {
    if (!auth) return;
    setStatus('syncing');
    try {
      const r = await api('GET', 'save');
      if (auth && (auth.ava || null) !== (r.ava || null)) setAva(r.ava);
      social = r.social || null;
      const bNow = Array.isArray(r.badges) ? r.badges.filter((id) => BADGES[id]) : [];
      if (bNow.join() !== badges.join()) { badges = bNow; subs.forEach((f) => { try { f(status); } catch (e) {} }); }
      const tgNow = !!(r.shop && r.shop.tg);
      if (isMod !== !!r.mod || tgLinked !== tgNow) { isMod = !!r.mod; tgLinked = tgNow; subs.forEach((f) => { try { f(status); } catch (e) {} }); }
      if (r.shop && (r.shop.pending || r.shop.gifts) && N.stars) setTimeout(() => N.stars.claim(), 300);   // оплаченное за звёзды
      if (r.rev > sync.rev && r.device !== device) { adopt(r, 'Прогресс подтянут из облака'); return; }
      if (r.rev > sync.rev) { sync = { rev: r.rev, at: Date.now() }; writeLS(SYNC_KEY, sync); }
      lastPushed = '';
      lastPushAt = 0;
      setStatus('ok');
      push();
    } catch (e) {
      if (e.code === 'unauthorized') expire();
      else setStatus(e.code === 'no_api' ? 'offline' : 'error');
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (!auth) return;
    if (document.hidden) push(false, true);
    else pull();
  });
  addEventListener('pagehide', () => { if (auth) push(false, true); });

  /* ---------- вход / регистрация / выход ---------- */
  const hasGuestProgress = () => S.stats.bets > 0 || S.tapper.taps > 0 || S.balance !== 1000;

  async function register(name, password) {
    const r = await api('POST', 'register', { username: name, password, save: { ...S, name }, device });
    auth = { token: r.token, name: r.name, ava: null };
    writeLS(AUTH_KEY, auth);
    sync = { rev: r.rev, at: Date.now() };
    writeLS(SYNC_KEY, sync);
    S.name = r.name;
    N.save(true);
    lastPushed = '';
    lastPushAt = Date.now();
    setStatus('ok');
    N.toast(`Аккаунт <b>${esc(r.name)}</b> создан`, 'win');
    N.fx.burst(innerWidth / 2, innerHeight * 0.45, 90);
    N.audio.win();
    N.route();
    if (window.NDNAnniv) window.NDNAnniv.claim();   // 13 декабря — значок-торт
  }

  async function login(name, password) {
    const r = await api('POST', 'login', { username: name, password });
    auth = { token: r.token, name: r.name, ava: r.ava || null };
    writeLS(AUTH_KEY, auth);
    adopt(r, `С возвращением, ${r.name}!`);
  }

  async function logout() {
    const ok = await N.confirm('Выйти из аккаунта?', 'Прогресс сохранён в облаке. На этом устройстве начнётся новая гостевая игра.', 'Выйти');
    if (!ok) return;
    await push(true);
    try { await api('POST', 'logout', null, { timeout: 5000 }); } catch (e) {}
    writeLS(AUTH_KEY, null);
    writeLS(SYNC_KEY, null);
    N.wipe();
    location.hash = '#/';
    location.reload();
  }

  function changePassword() {
    N.sheet({
      html: `<h2>Смена пароля</h2><p>После смены на всех других устройствах аккаунт выйдет, здесь останешься.</p>
        <form id="pwForm" class="auth-form" novalidate>
          <input type="text" name="username" autocomplete="username" value="${esc(auth.name)}" hidden>
          <label class="fld"><span>Текущий пароль</span><input id="pwOld" type="password" autocomplete="current-password" maxlength="128"></label>
          <label class="fld"><span>Новый пароль</span><input id="pwNew" type="password" autocomplete="new-password" maxlength="128" placeholder="минимум 6 символов"></label>
          <label class="fld"><span>Новый пароль ещё раз</span><input id="pwNew2" type="password" autocomplete="new-password" maxlength="128"></label>
          <p class="auth-err" id="pwErr" role="alert"></p>
          <button class="btn btn-primary block" id="pwGo" type="submit">Сменить пароль</button>
        </form>`,
      actions: [{ label: 'Отмена' }],
      onOpen(wrap, close) {
        const err = $('#pwErr', wrap), go = $('#pwGo', wrap);
        $('#pwForm', wrap).addEventListener('submit', async (e) => {
          e.preventDefault();
          const old = $('#pwOld', wrap).value, a = $('#pwNew', wrap).value, b = $('#pwNew2', wrap).value;
          if (a.length < 6) { err.textContent = ERR.bad_password; N.haptic('error'); return; }
          if (a !== b) { err.textContent = 'Новые пароли не совпадают'; N.haptic('error'); return; }
          go.disabled = true; go.textContent = 'Секунду…'; err.textContent = '';
          try {
            const r = await api('POST', 'password', { old, password: a });
            close(true);
            N.toast(r.sessions ? `Пароль изменён. Вышли устройства: ${r.sessions}` : 'Пароль изменён', 'win');
            N.haptic('success');
          } catch (ex) {
            if (ex.code === 'unauthorized') { close(null); expire(); return; }
            err.textContent = errText(ex); N.haptic('error');
            go.disabled = false; go.textContent = 'Сменить пароль';
          }
        });
      },
    });
  }

  async function toggleTg() {
    const TG = window.NDN_TG;
    if (!TG || !TG.active) return;
    if (tgLinked) {
      const ok = await N.confirm('Отвязать Telegram?', 'Входить в мини-приложении придётся по нику и паролю.', 'Отвязать');
      if (!ok) return;
      try { await api('POST', 'tg/unlink'); tgLinked = false; N.toast('Telegram отвязан'); }
      catch (e) { N.toast(esc(errText(e)), 'lose'); }
    } else {
      const W = await TG.ready;
      if (!W) { N.toast('Открой казино из бота @kiskis_ndn_bot', 'lose'); return; }
      try {
        const r = await api('POST', 'tg/link', { initData: W.initData });
        tgLinked = true;
        N.toast(`Готово: ${esc(r.tgName)} входит без пароля`, 'win');
        N.haptic('success');
      } catch (e) { N.toast(esc(e.code === 'no_bot' ? 'Бот ещё не подключён к сайту' : errText(e)), 'lose long'); }
    }
    subs.forEach((f) => { try { f(status); } catch (e) {} });
  }

  async function logoutAll() {
    const ok = await N.confirm('Выйти на всех устройствах?', 'Аккаунт выйдет везде, и здесь тоже. Прогресс останется в облаке.', 'Выйти везде');
    if (!ok) return;
    await push(true);
    try { await api('POST', 'logout-all', null, { timeout: 15000 }); }
    catch (e) { if (e.code !== 'unauthorized') { N.toast(esc(errText(e)), 'lose long'); return; } }
    writeLS(AUTH_KEY, null);
    writeLS(SYNC_KEY, null);
    N.wipe();
    try { sessionStorage.setItem('ndn.msg', 'Ты вышел на всех устройствах'); } catch (e) {}
    location.hash = '#/';
    location.reload();
  }

  function openAuth(mode = 'login') {
    N.sheet({
      html: `
        <h2 id="aTitle"></h2>
        <div class="seg" id="aSeg" style="margin:6px 0 14px">
          <button type="button" data-m="login">Вход</button>
          <button type="button" data-m="register">Регистрация</button>
        </div>
        <form id="aForm" class="auth-form" novalidate>
          <label class="fld"><span>Ник</span>
            <input id="aName" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="20" enterkeyhint="next" placeholder="например, neNew_777">
          </label>
          <label class="fld"><span>Пароль</span>
            <input id="aPass" name="password" type="password" maxlength="128" enterkeyhint="go" placeholder="минимум 6 символов">
          </label>
          <p class="auth-note" id="aNote"></p>
          <p class="auth-err" id="aErr" role="alert"></p>
          <button class="btn btn-primary block" id="aGo" type="submit"></button>
        </form>`,
      onOpen(wrap, close) {
        const name = $('#aName', wrap), pass = $('#aPass', wrap), go = $('#aGo', wrap), err = $('#aErr', wrap);
        const set = (m) => {
          mode = m;
          $$('#aSeg button', wrap).forEach((b) => b.classList.toggle('on', b.dataset.m === m));
          $('#aTitle', wrap).textContent = m === 'login' ? 'Вход в аккаунт' : 'Новый аккаунт';
          go.textContent = m === 'login' ? 'Войти' : 'Создать аккаунт';
          pass.setAttribute('autocomplete', m === 'login' ? 'current-password' : 'new-password');
          $('#aNote', wrap).textContent = m === 'login'
            ? (hasGuestProgress() ? 'Гостевой прогресс на этом устройстве заменится прогрессом аккаунта. Чтобы его сохранить, лучше создай новый аккаунт.' : 'Прогресс аккаунта загрузится на это устройство.')
            : 'Ник будет виден в общем рейтинге и под комментариями в хабе. Текущий прогресс перенесётся в аккаунт, и войти можно будет с любого устройства.';
          err.textContent = '';
        };
        $('#aSeg', wrap).addEventListener('click', (e) => { const b = e.target.closest('[data-m]'); if (b) { N.haptic('light'); set(b.dataset.m); } });
        name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); pass.focus(); } });
        $('#aForm', wrap).addEventListener('submit', async (e) => {
          e.preventDefault();
          const n = name.value.trim(), p = pass.value;
          if (!/^[A-Za-zА-Яа-яЁё0-9_.-]{3,20}$/.test(n)) { err.textContent = ERR.bad_name; N.haptic('error'); return; }
          if (p.length < 6) { err.textContent = ERR.bad_password; N.haptic('error'); return; }
          go.disabled = true;
          const label = go.textContent;
          go.textContent = 'Секунду…';
          err.textContent = '';
          try {
            if (mode === 'login') await login(n, p);
            else { await register(n, p); close(true); }
          } catch (ex) {
            err.textContent = errText(ex);
            N.haptic('error');
            go.disabled = false;
            go.textContent = label;
          }
        });
        set(mode);
      },
    });
  }

  /* ---------- карточка аккаунта для профиля ---------- */
  function statusText() {
    if (status === 'syncing') return 'Синхронизация…';
    if (status === 'error') return 'Нет связи, прогресс сохранён здесь';
    if (status === 'offline') return 'Сервер недоступен, прогресс сохранён здесь';
    if (sync.at) {
      const s = Math.floor((Date.now() - sync.at) / 1000);
      return 'В облаке · ' + (s < 60 ? 'только что' : s < 3600 ? Math.floor(s / 60) + ' мин назад' : Math.floor(s / 3600) + ' ч назад');
    }
    return 'Аккаунт подключён';
  }
  function card(el) {
    const draw = () => {
      if (!el.isConnected) { subs.delete(draw); clearInterval(iv); return; }
      if (!auth) {
        el.innerHTML = `
          <div class="acc-card glass">
            ${N.ico('cloud', '#7aa2ff', 'acc-ic')}
            <div class="t"><b>Гостевой режим</b><span>Прогресс хранится только на этом устройстве. Войди, чтобы играть где угодно и попасть в рейтинг.</span></div>
          </div>
          <div class="acc-actions">
            <button class="btn btn-glass" data-auth="login">Войти</button>
            <button class="btn btn-primary" data-auth="register">Создать аккаунт</button>
          </div>`;
      } else {
        el.innerHTML = `
          <div class="acc-card glass">
            ${N.ico('cloud', '#32d74b', 'acc-ic')}
            <div class="t"><b>${esc(auth.name)}</b><span class="${status === 'error' || status === 'offline' ? 'c-red' : ''}">${statusText()}</span></div>
          </div>
          <div class="acc-actions">
            <button class="btn btn-glass" data-sync>Синхронизировать</button>
            <button class="btn btn-glass" data-logout>Выйти</button>
          </div>
          <div class="list glass acc-more">
            ${isMod ? `<a class="row btn-row" href="#/mod">${N.ico('crown', '#ffd27a', 'ic')}<span class="t">Меню модератора<small>Игроки, модераторы, корзина, журнал, предложка</small></span>${ic('chev')}</a>` : ''}
            ${window.NDN_TG && window.NDN_TG.active ? `<button class="row btn-row" data-tglink>${N.ico('star', '#4fd1e8', 'ic')}<span class="t">${tgLinked ? 'Telegram привязан' : 'Входить через Telegram'}<small>${tgLinked ? 'Нажми, чтобы отвязать' : 'В мини-приложении без пароля'}</small></span>${ic('chev')}</button>` : ''}
            <button class="row btn-row" data-pass>${N.ico('lock', '#7aa2ff', 'ic')}<span class="t">Сменить пароль</span>${ic('chev')}</button>
            <button class="row btn-row" data-logout-all>${N.ico('logout', '#ff8a3d', 'ic')}<span class="t">Выйти на всех устройствах<small>Если вошёл где-то не у себя</small></span>${ic('chev')}</button>
          </div>`;
      }
    };
    el.addEventListener('click', (e) => {
      const a = e.target.closest('[data-auth]');
      if (a) { N.haptic('light'); openAuth(a.dataset.auth); return; }
      if (e.target.closest('[data-sync]')) { N.haptic('light'); pull(); return; }
      if (e.target.closest('[data-logout]')) logout();
      if (e.target.closest('[data-pass]')) { N.haptic('light'); changePassword(); }
      if (e.target.closest('[data-logout-all]')) logoutAll();
      if (e.target.closest('[data-tglink]')) toggleTg();
    });
    subs.add(draw);
    const iv = setInterval(draw, 15000);
    draw();
  }

  /* ---------- значки в профиле ----------
     Даются навсегда за вход в особый день (POST /api/badge из /assets/anniv.js, BADGES в lib.mjs).
     Картинка — маска в стиле логотипа (.badge в style.css). */
  const BADGES = {
    cake2: { t: 'Сегодня мне 2', d: 'Был(а) на сайте 13 декабря 2026, в день, когда чату исполнилось два года' },
  };
  const badgeHtml = (list, cls = '') => (list || []).filter((id) => BADGES[id])
    .map((id) => `<i class="badge badge--${id} ${cls}" role="img" aria-label="Значок «${BADGES[id].t}»" title="${BADGES[id].t}"></i>`).join('');
  const badgeChips = (list) => (list || []).filter((id) => BADGES[id])
    .map((id) => `<span class="badge-chip">${badgeHtml([id])}${BADGES[id].t}</span>`).join('');
  const badgeCards = (list) => (list || []).filter((id) => BADGES[id])
    .map((id) => `<div class="pl-badge glass">${badgeHtml([id], 'badge--xl')}<span class="t"><b>${BADGES[id].t}</b><small>${BADGES[id].d}</small></span></div>`).join('');
  // значок только что выдан (anniv.js): обновим профиль и рейтинг и скажем об этом
  addEventListener('ndn-badge', (e) => {
    const d = e.detail || {};
    if (!auth || !BADGES[d.id] || String(d.name).toLowerCase() !== String(auth.name).toLowerCase()) return;
    if (!badges.includes(d.id)) badges = badges.concat(d.id);
    lbData = null;
    if (lbRoot) lbLoad();
    subs.forEach((f) => { try { f(status); } catch (err) {} });
    N.toast(`${badgeHtml([d.id])} <b>Чату НДН сегодня 2 года!</b> Значок-торт теперь навсегда в твоём профиле`, 'win long');
  });

  /* ---------- рейтинг ---------- */
  const MEDALS = ['#ffcc4d', '#d7dbe3', '#e0915a'];
  const hue = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.codePointAt(0)) % 360; return h; };
  const ava = (name, url, cls = '') =>
    `<span class="ava ${cls}" style="--h:${hue(name)}">${esc([...name][0].toUpperCase())}${url ? `<img src="${esc(url)}" alt="" loading="lazy" onerror="this.remove()">` : ''}</span>`;

  let lbData = null, lbMode = 'balance', lbRoot = null, lbLoading = false;

  function lbRow(x, i) {
    const lvl = `ур. ${x.level}`;
    return `<button type="button" class="row lb-row ${x.me ? 'me' : ''}" data-player="${esc(x.name)}" aria-label="Статистика игрока ${esc(x.name)}">
      <span class="rank${i < 3 ? ' medal' : ''}"${i < 3 ? ` style="--c:${MEDALS[i]}"` : ''}>${i + 1}</span>
      ${ava(x.name, x.ava)}
      <span class="t">${esc(x.name)}${badgeHtml(x.badges)}${x.me ? ' <span class="me-pill">ты</span>' : ''}
        <small>${lbMode === 'balance' ? `${lvl} · ${x.levelName}` : `${x.levelName} · ${short(x.balance)} монет`}</small></span>
      <span class="r">${lbMode === 'balance' ? `<span class="lb-bal">${coin()}${short(x.balance)}</span>` : `<span class="lb-lvl">${x.level}</span>`}</span>
    </button>`;
  }
  function lbRender() {
    if (!lbRoot) return;
    const list = $('#lbList', lbRoot), me = $('#lbMe', lbRoot), foot = $('#lbFoot', lbRoot);
    $$('#lbSeg button', lbRoot).forEach((b) => b.classList.toggle('on', b.dataset.s === lbMode));
    if (!auth) {
      me.innerHTML = `<div class="acc-card glass">
          ${N.ico('trophy', '#ffb340', 'acc-ic')}
          <div class="t"><b>Тебя пока нет в рейтинге</b><span>С аккаунтом ты появишься здесь, а прогресс будет на всех устройствах.</span></div>
        </div>
        <div class="acc-actions"><button class="btn btn-glass" data-auth="login">Войти</button><button class="btn btn-primary" data-auth="register">Создать аккаунт</button></div>`;
    } else if (lbData && lbData.me) {
      const m = lbData.me;
      me.innerHTML = `<div class="acc-card glass lb-me" data-player="${esc(m.name)}" role="button" tabindex="0">
          ${ava(m.name, m.ava)}
          <div class="t"><b>${esc(m.name)}${badgeHtml(m.badges)}</b><span>ур. ${m.level} · ${m.levelName}</span></div>
          <div class="lb-ranks"><div><b>#${m.rankBalance}</b><span>баланс</span></div><div><b>#${m.rankLevel}</b><span>уровень</span></div></div>
        </div>`;
    } else me.innerHTML = '';
    if (lbLoading && !lbData) { list.innerHTML = '<div class="empty">Загружаем рейтинг…</div>'; return; }
    if (!lbData) return;
    if (lbData.error) { list.innerHTML = `<div class="empty">${lbData.error}</div>`; foot.textContent = ''; return; }
    const arr = lbMode === 'balance' ? lbData.byBalance : lbData.byLevel;
    list.innerHTML = arr.length ? arr.map(lbRow).join('') : '<div class="empty">Пока никого</div>';
    foot.textContent = `Игроков: ${lbData.total}`;
  }
  async function lbLoad() {
    if (lbLoading) return;
    lbLoading = true;
    lbRender();
    try {
      if (auth) await push();
      lbData = await api('GET', 'leaderboard');
      const m = lbData.me;
      if (m && lbData.total > 10 && (m.rankBalance <= 10 || m.rankLevel <= 10) && S.track) { S.track.flags.top10 = 1; if (N.ach) N.ach.soon(); }
    } catch (e) {
      lbData = { error: e.code === 'no_api' ? 'Рейтинг работает, когда сайт задеплоен на Netlify вместе с функциями (см. README).' : errText(e) };
    }
    lbLoading = false;
    lbRender();
  }
  function levelsSheet() {
    const L = N.tapper.LEVELS, cur = N.tapper.levelIndex();
    N.sheet({
      html: `<h2>Все 50 уровней</h2><p>Уровень растёт от монет, заработанных в тапалке: тапы и доход в час. Выигрыши в казино не считаются.</p>
        <div class="lvl-list">${L.map((l, i) => `<div class="${i === cur ? 'cur' : i < cur ? 'done' : ''}"><span>${i + 1}</span><b>${l.name}</b><em>${short(l.at)}</em></div>`).join('')}</div>`,
      actions: [{ label: 'Закрыть', cls: 'btn-primary' }],
      onOpen(wrap) { const c = $('.lvl-list .cur', wrap); if (c) setTimeout(() => c.scrollIntoView({ block: 'center' }), 400); },
    });
  }

  /* ---------- статистика другого игрока ---------- */
  const GAME_NAME = { slots: 'Слоты', crash: 'Краш', mines: 'Минёр', plinko: 'Плинко', dice: 'Дайс', bj: 'Блэкджек', durak: 'Дурак', chess: 'Шахматы', roulette: 'Рулетка', rr: 'Русская рулетка' };
  const since = (t) => new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

  /** Котэк игрока: миниатюра в его текущем окрасе и одежде (с сервера), имя, уровень и что надето. */
  function kotekHtml(k) {
    const inv = N.inv, row = (slot, label) => {
      const x = k[slot], it = x && inv && inv.item(x.it);
      return `<small>${label}: ${it ? `<em style="color:${inv.qual(x.q).color}">${esc(it.name)}${x.lvl ? ' +' + x.lvl : ''}</em>` : 'нет'}</small>`;
    };
    const eq = { skin: k.skin ? k.skin.it : '', body: k.body ? k.body.it : '' };
    return `<div class="pl-kotek">
      <span class="pl-kotek__cat" aria-hidden="true">${N.kotek ? N.kotek.catHtml(eq, 'm') : ''}</span>
      <span class="pl-kotek__t"><b>${esc(k.name || 'Хината')} · ур. ${k.lvl}</b>${row('skin', 'Окрас')}${row('body', 'Одежда')}</span>
    </div>`;
  }
  function playerHtml(p) {
    const st = p.stats, net = st.won - st.wagered;
    const items = [
      ['Баланс', N.fmt(p.balance)],
      ['Ставок сделано', N.fmt(st.bets)],
      ['Поставлено', short(st.wagered)],
      ['Выиграно', short(st.won)],
      ['Итог казино', `<span class="${net >= 0 ? 'c-green' : 'c-red'}">${net >= 0 ? '+' : '−'}${short(Math.abs(net))}</span>`],
      ['Лучший выигрыш', short(st.bestWin)],
      ['Макс. множитель', st.bestMult ? N.fmtX(st.bestMult) : 'нет'],
      ['Тапов', N.fmt(p.tapper.taps)],
      ['Заработано тапалкой', short(p.tapper.earned)],
      ['Доход в час', '+' + short(N.tapper.rateOf ? N.tapper.rateOf(p.tapper.cards) : 0)],
    ];
    const games = Object.entries(st.byGame || {}).filter(([, g]) => g.n > 0).sort((a, b) => b[1].n - a[1].n).slice(0, 3);
    // права смотрящего приходят с сервера: модераторы — riverskyq, vitaincc и те, кого они назначили
    const v = p.viewer;
    const canBan = !!(v && v.mod && !p.me && !p.mod);
    const canGive = !!(v && v.mod && (!p.me || v.root));   // выдавать монеты себе могут только постоянные модераторы
    const promoteWait = v && v.promoteNext > Date.now() ? v.promoteNext : 0;
    return `
      <div class="pl-head">
        ${ava(p.name, p.ava, 'ava-xl')}
        <div class="t">
          <b>${esc(p.name)}${badgeHtml(p.badges)}${p.mod ? ' <span class="mod-pill">модератор</span>' : ''}${p.me ? ' <span class="me-pill">ты</span>' : ''}</b>
          <span>ур. ${p.level} · ${esc(p.levelName)}</span>
          <span>в казино с ${since(p.playingSince || p.joinedAt)}</span>
        </div>
      </div>
      <div class="pl-ranks">
        <div><b>#${p.rankBalance}</b><span>по балансу</span></div>
        <div><b>#${p.rankLevel}</b><span>по уровню</span></div>
        <div><b>${p.total}</b><span>игроков</span></div>
      </div>
      ${badgeCards(p.badges)}
      ${p.kotek ? kotekHtml(p.kotek) : ''}
      <h3 class="section-title">Статистика</h3>
      <div class="stats-grid">${items.map(([k, v]) => `<div class="stat"><span>${k}</span><b>${v}</b></div>`).join('')}</div>
      ${N.ach ? N.ach.playerHtml(p.ach) : ''}
      ${games.length ? `<h3 class="section-title">Любимые игры</h3>
        <div class="list glass pl-games">${games.map(([g, x]) => {
          const pr = x.p - x.w;
          return `<div class="row"><span class="t">${GAME_NAME[g] || esc(g)}<small>${N.fmt(x.n)} ${x.n % 10 === 1 && x.n % 100 !== 11 ? 'ставка' : [2, 3, 4].includes(x.n % 10) && ![12, 13, 14].includes(x.n % 100) ? 'ставки' : 'ставок'}</small></span>
            <span class="r ${pr > 0 ? 'c-green' : pr < 0 ? 'muted' : ''}">${pr > 0 ? '+' : pr < 0 ? '−' : ''}${short(Math.abs(pr))}</span></div>`;
        }).join('')}</div>` : ''}
      ${canBan || canGive ? `<div class="pl-mod"><p>${canBan ? 'Ты модератор. Можно выдать игроку монеты, назначить его модератором (раз в сутки) или удалить аккаунт. Удалённый аккаунт 14 дней лежит в корзине «Меню модератора», оттуда его можно вернуть.' : 'Ты модератор, можешь выдать монеты.'}</p>
        ${canGive ? `<button class="btn btn-glass block pl-give" type="button" data-give>${ic('coin')} Выдать монеты</button>` : ''}
        ${canBan ? `<button class="btn btn-glass block" type="button" data-promote ${promoteWait ? 'disabled' : ''} style="margin-top:8px">${promoteWait ? `Назначить модератора через ${inHours(promoteWait)}` : 'Сделать модератором'}</button>
        <button class="btn btn-red block" type="button" data-ban style="margin-top:8px">Удалить аккаунт</button>` : ''}</div>` : ''}`;
  }

  function openPlayer(name) {
    N.sheet({
      html: '<div class="pl-body"><div class="empty">Загружаем статистику…</div></div>',
      actions: [{ label: 'Закрыть', cls: 'btn-primary' }],
      async onOpen(wrap, close) {
        const box = $('.pl-body', wrap);
        let p;
        try { p = await api('GET', 'player?name=' + encodeURIComponent(name)); }
        catch (e) { box.innerHTML = `<div class="empty">${esc(errText(e))}</div>`; return; }
        box.innerHTML = playerHtml(p);
        const give = $('[data-give]', box);
        if (give) give.addEventListener('click', () => { close(null); if (N.modmenu) N.modmenu.give(p.name, !!p.me); });
        const prom = $('[data-promote]', box);
        if (prom) prom.addEventListener('click', async () => {
          const ok = await N.confirm(`Сделать ${esc(p.name)} модератором?`, 'Модератор сможет удалять комментарии и аккаунты, читать предложку и сам назначать модераторов. Следующего назначить получится только через сутки.', 'Назначить', 'btn-primary');
          if (!ok) return;
          try {
            await api('POST', 'admin/promote', { name: p.name });
            N.toast(`<b>${esc(p.name)}</b> теперь модератор`, 'win');
            close(null);
            if (N.current === 'mod') N.route();
          } catch (e) { N.toast(esc(errText(e)), 'lose long'); }
        });
        const ban = $('[data-ban]', box);
        if (ban) ban.addEventListener('click', async () => {
          const ok = await N.confirm(`Удалить аккаунт ${esc(p.name)}?`, 'Пропадут прогресс, место в рейтинге, аватарка и комментарии в хабе. 14 дней аккаунт лежит в корзине «Меню модератора» и его можно вернуть, потом ник освободится.', 'Удалить');
          if (!ok) return;
          try {
            await api('POST', 'admin/delete-user', { name: p.name });
            N.toast(`Аккаунт <b>${esc(p.name)}</b> удалён`, 'win');
            close(null);
            lbData = null;
            if (lbRoot) lbLoad();
            if (N.current === 'mod') N.route();
          } catch (e) { N.toast(esc(errText(e)), 'lose long'); }
        });
      },
    });
  }

  /* ---------- аватарка ---------- */
  const AVA_MAX = 1024 * 1024;
  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
      img.src = url;
    });
  }
  async function avatarData(file) {
    const img = await loadImage(file);
    const SZ = 320;
    const c = document.createElement('canvas');
    c.width = c.height = SZ;
    const g = c.getContext('2d');
    g.fillStyle = '#1c1c22';
    g.fillRect(0, 0, SZ, SZ);
    const w = img.naturalWidth, h = img.naturalHeight, side = Math.min(w, h);
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, SZ, SZ);
    let data = c.toDataURL('image/webp', 0.86);
    if (!data.startsWith('data:image/webp')) data = c.toDataURL('image/jpeg', 0.86);
    return data;
  }
  async function uploadAvatar(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) { N.toast('Это не картинка', 'lose'); return; }
    if (file.size > AVA_MAX) { N.toast(`Файл весит ${(file.size / 1048576).toFixed(1).replace('.', ',')} МБ, а можно до 1 МБ`, 'lose long'); return; }
    let data;
    try { data = await avatarData(file); } catch (e) { N.toast('Не получилось открыть картинку', 'lose'); return; }
    try {
      const r = await api('PUT', 'avatar', { image: data }, { timeout: 20000 });
      setAva(r.ava);
      N.toast('Аватарка обновлена', 'win');
      N.haptic('success');
      if (lbData) lbData = null;
    } catch (e) {
      if (e.code === 'unauthorized') expire();
      N.toast(esc(errText(e)), 'lose long');
    }
  }
  function avatarMenu() {
    if (!auth) { N.toast('Аватарку можно поставить после входа в аккаунт'); openAuth('register'); return; }
    const has = !!auth.ava;
    N.sheet({
      html: `<h2>Аватарка</h2><p>Её видно всем: в рейтинге, за карточными столами и под комментариями в хабе. Файл до 1 МБ.</p>
        <label class="btn btn-primary block ava-pick">Выбрать фото<input type="file" accept="image/*" hidden></label>
        ${has ? '<button class="btn btn-glass block ava-drop" type="button" style="margin-top:10px">Убрать фото</button>' : ''}`,
      actions: [{ label: 'Отмена' }],
      onOpen(wrap, close) {
        const inp = $('.ava-pick input', wrap);
        inp.addEventListener('change', () => { const f = inp.files && inp.files[0]; close(null); uploadAvatar(f); });
        const drop = $('.ava-drop', wrap);
        if (drop) drop.addEventListener('click', async () => {
          close(null);
          try { await api('DELETE', 'avatar'); setAva(null); N.toast('Аватарка убрана'); }
          catch (e) { if (e.code === 'unauthorized') expire(); N.toast(esc(errText(e)), 'lose long'); }
        });
      },
    });
  }

  N.view('top', {
    title: 'Рейтинг',
    mount(el) {
      lbRoot = el;
      el.innerHTML = `
        <div class="ghead"><h1>Рейтинг</h1><button class="icon-btn glass" id="lbRefresh" aria-label="Обновить">${ic('refresh')}</button></div>
        <div id="lbMe"></div>
        <div class="lb-bar">
          <div class="seg" id="lbSeg"><button data-s="balance">По балансу</button><button data-s="level">По уровню</button></div>
          <button class="chip" id="lbLevels">1–50</button>
        </div>
        <div class="list glass" id="lbList"></div>
        <p class="footnote" id="lbFoot"></p>`;
      $('#lbSeg', el).addEventListener('click', (e) => { const b = e.target.closest('[data-s]'); if (b) { lbMode = b.dataset.s; N.haptic('light'); lbRender(); } });
      $('#lbRefresh', el).addEventListener('click', () => { N.haptic('light'); lbLoad(); });
      $('#lbLevels', el).addEventListener('click', () => { N.haptic('light'); levelsSheet(); });
      el.addEventListener('click', (e) => {
        const a = e.target.closest('[data-auth]');
        if (a) { N.haptic('light'); openAuth(a.dataset.auth); return; }
        const p = e.target.closest('[data-player]');
        if (p) { N.haptic('light'); openPlayer(p.dataset.player); }
      });
      lbRender();
      lbLoad();
    },
    unmount() { lbRoot = null; },
  });

  function init() {
    try {
      const m = sessionStorage.getItem('ndn.msg');
      if (m) { sessionStorage.removeItem('ndn.msg'); setTimeout(() => N.toast(esc(m), 'win'), 300); }
    } catch (e) {}
    if (auth) pull();
  }

  N.account = {
    init, openAuth, card, levelsSheet, api, errText, openPlayer, avatarMenu, ava, badgeHtml, badgeChips,
    get badges() { return auth ? badges : []; },
    syncNow: () => (auth ? push(true) : Promise.resolve()),
    get tgLinked() { return tgLinked; },
    onChange: (f) => { subs.add(f); return () => subs.delete(f); },
    get user() { return auth ? auth.name : null; },
    get social() { return social; },
    get isMod() { return isMod; },
    get avatar() { return auth ? auth.ava || null : null; },
    get apiMissing() { return apiKnownMissing(); },
  };
})();
