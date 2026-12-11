/* НДН хаб: вход в общий с казино аккаунт, комментарии раз в 30 дней, аватарки, модерация */
(() => {
  'use strict';

  /* ---------- общие с казино ключи localStorage (тот же сайт — тот же аккаунт) ---------- */
  const AUTH_KEY = 'ndn.auth.v1';   // { token, name, ava }
  const SYNC_KEY = 'ndn.sync.v1';   // { rev, at } — версия облачного сохранения казино
  const DEV_KEY = 'ndn.device';
  const SAVE_KEY = 'ndn.save.v1';   // сохранение казино на этом устройстве
  const DRAFT_KEY = 'ndn.hub.draft';

  const MAX = 500;
  const DAY = 864e5;
  const COOLDOWN = 30 * DAY;
  const NAME_RE = /^[A-Za-zА-Яа-яЁё0-9_.-]{3,20}$/;
  const AVA_MAX = 1024 * 1024;

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const len = (s) => [...s].length;
  const readLS = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
  const writeLS = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };

  let auth = readLS(AUTH_KEY);
  let me = null;            // { name, admin, next, ava } от сервера
  let items = [];           // загруженные комментарии
  let more = false, total = 0, loading = false, apiOk = true, loadErr = '';

  function device() {
    let d = null;
    try { d = localStorage.getItem(DEV_KEY); } catch (e) {}
    if (!d) {
      const b = new Uint8Array(8);
      crypto.getRandomValues(b);
      d = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
      try { localStorage.setItem(DEV_KEY, d); } catch (e) {}
    }
    return d;
  }

  /* ---------- текст и даты ---------- */
  const plural = (n, one, few, many) => {
    const a = Math.abs(n) % 100, b = a % 10;
    return a > 10 && a < 20 ? many : b > 1 && b < 5 ? few : b === 1 ? one : many;
  };
  const dateLong = (t) => new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', ...(new Date(t).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
  function ago(t) {
    const s = (Date.now() - t) / 1000;
    if (s < 60) return 'только что';
    if (s < 3600) return Math.floor(s / 60) + ' мин назад';
    if (s < 86400) return Math.floor(s / 3600) + ' ч назад';
    if (s < 2 * 86400) return 'вчера';
    return dateLong(t);
  }
  const daysLeft = (t) => Math.max(1, Math.ceil((t - Date.now()) / DAY));
  const hue = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.codePointAt(0)) % 360; return h; };
  const ava = (name, url, cls = '') =>
    `<span class="ava ${cls}" style="--h:${hue(name)}">${esc([...name][0].toUpperCase())}${url ? `<img src="${esc(url)}" alt="" loading="lazy" onerror="this.remove()">` : ''}</span>`;

  /* ---------- API ---------- */
  const ERR = {
    bad_name: 'Ник: 3–20 символов — буквы, цифры, «_», «.» или «-»',
    bad_password: 'Пароль — минимум 6 символов',
    taken: 'Такой ник уже занят',
    bad_credentials: 'Неверный ник или пароль',
    unauthorized: 'Сессия истекла, войди снова',
    too_soon: 'Писать можно раз в 30 дней',
    too_long: `Не больше ${MAX} символов`,
    empty: 'Комментарий пустой',
    forbidden: 'Это может только модератор',
    no_comment: 'Комментарий уже удалён',
    no_player: 'Такого аккаунта уже нет',
    bad_image: 'Не получилось прочитать картинку',
    image_too_big: 'Картинка больше 1 МБ',
    too_big: 'Картинка слишком большая',
    no_api: 'Сервер недоступен: сайт задеплоен без функций Netlify',
    network: 'Нет связи с сервером',
    timeout: 'Сервер не ответил, попробуй ещё раз',
    busy: 'Сервер занят, попробуй ещё раз',
    already_mod: 'Он уже модератор',
    is_mod: 'Аккаунт модератора удалить нельзя',
    self: 'Свой аккаунт так удалить нельзя',
    server: 'Ошибка сервера, попробуй позже',
    own_comment: 'Свой комментарий лайкнуть нельзя',
  };
  const inHours = (t) => {
    const m = Math.max(1, Math.ceil((t - Date.now()) / 60000));
    return m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч${m % 60 ? ' ' + (m % 60) + ' мин' : ''}`;
  };
  function errText(e) {
    if (e && e.code === 'name_locked' && e.data && e.data.until) return `Этот ник недавно удалили. Он освободится ${dateLong(e.data.until)}`;
    if (e && e.code === 'promote_soon' && e.data && e.data.next) return `Назначать модераторов можно раз в сутки — снова через ${inHours(e.data.next)}`;
    if (e && e.code === 'suggest_soon' && e.data && e.data.next) return `Не больше трёх предложений в сутки — снова через ${inHours(e.data.next)}`;
    if (e && e.code === 'login_limit' && e.data && e.data.next) return `Слишком много неверных паролей. Попробуй через ${inHours(e.data.next)}`;
    return ERR[e && e.code] || 'Что-то пошло не так';
  }
  async function api(method, path, body, { timeout = 12000 } = {}) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeout);
    try {
      const headers = { 'content-type': 'application/json' };
      if (auth) headers.authorization = 'Bearer ' + auth.token;
      const res = await fetch('/api/' + path, { method, headers, cache: 'no-store', signal: ctrl.signal, body: body ? JSON.stringify(body) : undefined });
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) throw Object.assign(new Error('no_api'), { code: 'no_api' });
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

  /* ---------- тосты и шиты ---------- */
  function toast(text, bad = false) {
    const box = $('#toasts');
    while (box.children.length >= 3) box.firstChild.remove();
    const el = document.createElement('div');
    el.className = 'toast' + (bad ? ' bad' : '');
    el.textContent = text;
    box.appendChild(el);
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('in')));
    const kill = () => { el.classList.remove('in'); setTimeout(() => el.remove(), 400); };
    setTimeout(kill, bad ? 4200 : 2800);
    el.addEventListener('click', kill);
  }

  function sheet(html, onOpen) {
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.className = 'sheet-wrap';
      wrap.innerHTML = `<div class="sheet-wrap__bg"></div><div class="sheet" role="dialog" aria-modal="true"><span class="sheet__grip"></span>${html}</div>`;
      document.body.appendChild(wrap);
      document.body.classList.add('is-locked');
      const opened = Date.now();
      let done = false;
      const close = (v) => {
        if (done) return;
        done = true;
        wrap.classList.remove('is-open');
        wrap.style.pointerEvents = 'none';
        document.removeEventListener('keydown', onKey);
        setTimeout(() => { wrap.remove(); if (!$('.sheet-wrap')) document.body.classList.remove('is-locked'); }, 450);
        resolve(v);
      };
      const onKey = (e) => { if (e.key === 'Escape') close(null); };
      document.addEventListener('keydown', onKey);
      $('.sheet-wrap__bg', wrap).addEventListener('click', () => { if (Date.now() - opened > 350) close(null); });
      wrap.addEventListener('click', (e) => {
        const b = e.target.closest('[data-v]');
        if (b && Date.now() - opened > 350) close(b.dataset.v);
      });
      requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.add('is-open')));
      if (onOpen) onOpen(wrap, close);
    });
  }
  const ask = (title, text, ok, { danger = false, cancel = 'Отмена', quote = '' } = {}) =>
    sheet(`<h2>${title}</h2><p>${text}</p>${quote ? `<div class="sheet__quote">${esc(quote)}</div>` : ''}
      <div class="sheet__acts sheet__acts--2">
        <button class="btn btn--glass" data-v="no" type="button">${cancel}</button>
        <button class="btn ${danger ? 'btn--red' : 'btn--main'}" data-v="yes" type="button">${ok}</button>
      </div>`).then((v) => v === 'yes');

  /* ---------- аккаунт ---------- */
  const localSave = () => readLS(SAVE_KEY);
  const hasGuestProgress = () => {
    const s = localSave();
    return !!(s && ((s.stats && s.stats.bets > 0) || (s.tapper && s.tapper.taps > 0) || s.balance !== 1000));
  };
  function setAuth(a) {
    auth = a;
    writeLS(AUTH_KEY, a);
    if (a && window.NDNAnniv) window.NDNAnniv.claim();   // 13 декабря — значок-торт
  }

  async function login(name, password) {
    const r = await api('POST', 'login', { username: name, password });
    setAuth({ token: r.token, name: r.name, ava: r.ava || null });
    // кладём прогресс аккаунта в казино на этом устройстве — как это делает вход в самом казино
    if (r.save && Number.isFinite(r.save.balance)) writeLS(SAVE_KEY, r.save);
    else writeLS(SAVE_KEY, null);
    writeLS(SYNC_KEY, { rev: r.rev, at: Date.now() });
    toast(`С возвращением, ${r.name}!`);
  }

  async function register(name, password) {
    const local = localSave();
    const save = local && Number.isFinite(local.balance) ? { ...local, name } : { balance: 1000, createdAt: Date.now(), name };
    const r = await api('POST', 'register', { username: name, password, save, device: device() });
    setAuth({ token: r.token, name: r.name, ava: null });
    if (local) writeLS(SAVE_KEY, { ...local, name: r.name });
    writeLS(SYNC_KEY, { rev: r.rev, at: Date.now() });
    toast(`Аккаунт ${r.name} создан`);
  }

  async function logout() {
    const ok = await ask('Выйти из аккаунта?', 'Аккаунт общий с казино, так что выйдешь и там. Прогресс сохранён в облаке, а казино на этом устройстве начнётся заново.', 'Выйти', { danger: true });
    if (!ok) return;
    const s = localSave(), sync = readLS(SYNC_KEY);
    if (s && sync) { try { await api('PUT', 'save', { save: s, rev: sync.rev, device: device() }, { timeout: 6000 }); } catch (e) {} }
    try { await api('POST', 'logout', null, { timeout: 5000 }); } catch (e) {}
    setAuth(null);
    writeLS(SYNC_KEY, null);
    writeLS(SAVE_KEY, null);
    me = null;
    renderComposer();
    renderFeed();
    toast('Ты вышел из аккаунта');
  }

  function expire() {
    // сессия больше не действует (истекла или аккаунт удалили) — прогресс казино не трогаем
    setAuth(null);
    writeLS(SYNC_KEY, null);
    me = null;
  }

  function openAuth(mode = 'login') {
    sheet(`
      <h2 id="aTitle"></h2>
      <div class="seg" id="aSeg"><button type="button" data-m="login">Вход</button><button type="button" data-m="register">Регистрация</button></div>
      <form id="aForm" novalidate>
        <label class="fld"><span>Ник</span><input id="aName" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="20" enterkeyhint="next" placeholder="например, neNew_777"></label>
        <label class="fld"><span>Пароль</span><input id="aPass" type="password" maxlength="128" enterkeyhint="go" placeholder="минимум 6 символов"></label>
        <p class="auth-note" id="aNote"></p>
        <p class="auth-err" id="aErr" role="alert"></p>
        <button class="btn btn--main btn--block" id="aGo" type="submit"></button>
      </form>`, (wrap, close) => {
      const name = $('#aName', wrap), pass = $('#aPass', wrap), go = $('#aGo', wrap), err = $('#aErr', wrap);
      const set = (m) => {
        mode = m;
        $$('#aSeg button', wrap).forEach((b) => b.classList.toggle('on', b.dataset.m === m));
        $('#aTitle', wrap).textContent = m === 'login' ? 'Вход' : 'Новый аккаунт';
        go.textContent = m === 'login' ? 'Войти' : 'Создать аккаунт';
        pass.setAttribute('autocomplete', m === 'login' ? 'current-password' : 'new-password');
        $('#aNote', wrap).textContent = m === 'login'
          ? (hasGuestProgress()
            ? 'Аккаунт общий с казино. Гостевой прогресс казино на этом устройстве заменится прогрессом аккаунта.'
            : 'Аккаунт общий с казино: тот же ник и пароль.')
          : (hasGuestProgress()
            ? 'Ник увидят все: под комментариями и в рейтинге казино. Гостевой прогресс казино перенесётся в аккаунт.'
            : 'Ник увидят все: под комментариями и в рейтинге казино. С этим аккаунтом можно играть и в казино.');
        err.textContent = '';
      };
      $('#aSeg', wrap).addEventListener('click', (e) => { const b = e.target.closest('[data-m]'); if (b) set(b.dataset.m); });
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); pass.focus(); } });
      $('#aForm', wrap).addEventListener('submit', async (e) => {
        e.preventDefault();
        const n = name.value.trim(), p = pass.value;
        if (!NAME_RE.test(n)) { err.textContent = ERR.bad_name; return; }
        if (p.length < 6) { err.textContent = ERR.bad_password; return; }
        go.disabled = true;
        const label = go.textContent;
        go.textContent = 'Секунду…';
        err.textContent = '';
        try {
          if (mode === 'login') await login(n, p); else await register(n, p);
          close(true);
          load(true);
        } catch (ex) {
          err.textContent = errText(ex);
          go.disabled = false;
          go.textContent = label;
        }
      });
      set(mode);
      setTimeout(() => name.focus(), 450);
    });
  }

  /* ---------- аватарка ---------- */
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
    const S = 320;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    g.fillStyle = '#1a1214';
    g.fillRect(0, 0, S, S);
    const w = img.naturalWidth, h = img.naturalHeight, side = Math.min(w, h);
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, S, S);
    let data = c.toDataURL('image/webp', 0.86);
    if (!data.startsWith('data:image/webp')) data = c.toDataURL('image/jpeg', 0.86);
    return data;
  }
  async function changeAvatar() {
    const has = !!(me && me.ava);
    const v = await sheet(`<h2>Аватарка</h2><p>Её видно всем: в комментариях, в рейтинге и за столами казино. Файл — до 1 МБ.</p>
      <div class="sheet__acts">
        <label class="btn btn--main" for="ava-file" data-v="pick">Выбрать фото</label>
        ${has ? '<button class="btn btn--glass" data-v="drop" type="button">Убрать фото</button>' : ''}
        <button class="btn btn--glass" data-v="no" type="button">Отмена</button>
      </div>`);
    if (v === 'drop') {
      try { await api('DELETE', 'avatar'); me.ava = null; syncAva(null); toast('Аватарка убрана'); renderComposer(); renderFeed(); }
      catch (e) { if (e.code === 'unauthorized') { expire(); renderComposer(); } toast(errText(e), true); }
      return;
    }
  }
  // выбор файла идёт через <label for="ava-file"> — так надёжнее всего открывается галерея на iPhone
  async function uploadAvatar(file) {
    if (!file || !me) return;
    if (!/^image\//.test(file.type)) { toast('Это не картинка', true); return; }
    if (file.size > AVA_MAX) { toast(`Файл весит ${(file.size / 1048576).toFixed(1).replace('.', ',')} МБ — нужен до 1 МБ`, true); return; }
    let data;
    try { data = await avatarData(file); } catch (e) { toast('Не получилось открыть картинку', true); return; }
    try {
      const r = await api('PUT', 'avatar', { image: data }, { timeout: 20000 });
      me.ava = r.ava;
      syncAva(r.ava);
      toast('Аватарка обновлена');
      renderComposer();
      renderFeed();
    } catch (e) {
      if (e.code === 'unauthorized') { expire(); renderComposer(); }
      toast(errText(e), true);
    }
  }
  function syncAva(url) {
    if (auth) setAuth({ ...auth, ava: url || null });
    items.forEach((c) => { if (c.mine) c.ava = url || null; });
  }

  /* ---------- форма ---------- */
  const icRule = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3 2"/></svg>';
  const icCam = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7.5h3L8.5 5h7L17 7.5h3a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8.5a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="3.5"/></svg>';

  function renderComposer() {
    const box = $('#composer');
    // плавная смена содержимого формы (скелет → форма → «уже написал»)
    box.classList.remove('is-swap'); void box.offsetWidth; box.classList.add('is-swap');
    if (!apiOk) {
      box.innerHTML = `<div class="wait"><b>Комментарии недоступны</b><span>${ERR.no_api}.</span></div>`;
      return;
    }
    if (!auth || !me) {
      if (auth && !me) {
        box.innerHTML = loadErr
          ? `<div class="wait"><b>Не загрузилось</b><span>${esc(loadErr)}</span></div><button class="btn btn--glass btn--block" id="retry" type="button" style="margin-top:10px">Повторить</button>`
          : '<div class="composer__skel"></div>';
        return;
      }
      box.innerHTML = `<div class="guest">
        <p>Чтобы написать, войди в аккаунт. Он общий с казино: если играешь там с аккаунтом — используй те же ник и пароль.</p>
        <div class="btns"><button class="btn btn--glass" data-auth="login" type="button">Войти</button><button class="btn btn--main" data-auth="register" type="button">Создать аккаунт</button></div>
      </div>`;
      return;
    }
    const who = `<div class="who">
      <button class="ava-btn" id="avaBtn" type="button" aria-label="Сменить аватарку">${ava(me.name, me.ava, 'ava--lg')}<span class="cam">${icCam}</span></button>
      <div class="who__t"><b>${esc(me.name)}${me.admin ? ' <span class="pill pill--mod">модератор</span>' : ''}</b><span>Нажми на аватарку, чтобы её сменить</span></div>
      <button class="link-btn" id="logout" type="button">Выйти</button>
    </div>`;
    if (me.next && me.next > Date.now()) {
      const d = daysLeft(me.next);
      box.innerHTML = `${who}<div class="wait"><b>Своё мнение ты уже оставил(а)</b>
        <span>Следующий комментарий можно написать через ${d} ${plural(d, 'день', 'дня', 'дней')} — ${dateLong(me.next)}.</span></div>`;
      return;
    }
    const draft = (() => { try { return localStorage.getItem(DRAFT_KEY) || ''; } catch (e) { return ''; } })();
    box.innerHTML = `${who}
      <div class="field">
        <label class="sr-only" for="txt">Твой комментарий</label>
        <textarea id="txt" rows="4" placeholder="Что думаешь о Жанне и НДН?" enterkeyhint="enter">${esc(draft)}</textarea>
        <span class="field__count" id="cnt"></span>
      </div>
      <div class="rule">${icRule}<span>Писать можно <b>раз в 30 дней</b>. Отредактировать или удалить комментарий потом не получится.</span></div>
      <button class="btn btn--main btn--block" id="send" type="button">Отправить</button>`;
    const txt = $('#txt', box), cnt = $('#cnt', box), send = $('#send', box);
    const upd = () => {
      const n = len(txt.value.trim());
      cnt.textContent = `${len(txt.value)} / ${MAX}`;
      cnt.classList.toggle('is-over', len(txt.value) > MAX);
      send.disabled = !n || len(txt.value.trim()) > MAX;
      try { localStorage.setItem(DRAFT_KEY, txt.value); } catch (e) {}
    };
    txt.addEventListener('input', upd);
    send.addEventListener('click', () => submit(txt, send));
    upd();
  }

  async function submit(txt, send) {
    const text = txt.value.trim();
    if (!text) return;
    if (len(text) > MAX) { toast(ERR.too_long, true); return; }
    const until = Date.now() + COOLDOWN;
    const ok = await ask(
      'Точно отправить?',
      `Следующий комментарий получится написать только через 30 дней — ${dateLong(until)}. Исправить или удалить этот потом не выйдет.`,
      'Отправить',
      { cancel: 'Ещё подумаю', quote: text }
    );
    if (!ok) { txt.focus(); return; }
    send.disabled = true;
    send.textContent = 'Отправляем…';
    try {
      const r = await api('POST', 'comments', { text });
      try { localStorage.removeItem(DRAFT_KEY); } catch (e) {}
      me.next = r.next;
      items.unshift(r.comment);
      total++;
      renderComposer();
      renderFeed();
      toast('Комментарий опубликован');
    } catch (e) {
      if (e.code === 'too_soon' && e.data && e.data.next) { me.next = e.data.next; renderComposer(); }
      else if (e.code === 'unauthorized') { expire(); renderComposer(); }
      else { send.disabled = false; send.textContent = 'Отправить'; }
      toast(errText(e), true);
    }
  }

  /* ---------- лента ---------- */
  const icHeart = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.3S4.4 15.7 2.5 11.1C1.2 7.9 3.2 4.6 6.6 4.6c2.3 0 3.7 1.3 4.6 2.7.9-1.4 2.3-2.7 4.6-2.7 3.4 0 5.4 3.3 4.1 6.5-1.9 4.6-9.5 9.2-9.5 9.2Z"/></svg>';
  function likeHtml(c) {
    const n = c.likes || 0;
    const label = c.mine ? `Лайков: ${n}` : c.liked ? 'Убрать лайк' : 'Лайкнуть';
    return `<button class="like${c.liked ? ' is-on' : ''}${c.mine ? ' is-own' : ''}" data-like="${esc(c.id)}" type="button" aria-pressed="${c.liked ? 'true' : 'false'}" aria-label="${label}">${icHeart}<span class="like__n">${n || ''}</span></button>`;
  }
  const likeBusy = new Set();
  async function toggleLike(btn) {
    const id = btn.dataset.like;
    const c = items.find((x) => x.id === id);
    if (!c) return;
    if (c.mine) { toast(ERR.own_comment); return; }
    if (!auth || !me) { toast('Лайкать могут те, кто вошёл в аккаунт'); openAuth('login'); return; }
    if (likeBusy.has(id)) return;
    likeBusy.add(id);
    const was = { liked: !!c.liked, likes: c.likes || 0 };
    const paint = () => {
      const b = $(`.like[data-like="${CSS.escape(id)}"]`);
      if (!b) return;
      b.classList.toggle('is-on', !!c.liked);
      b.setAttribute('aria-pressed', c.liked ? 'true' : 'false');
      b.setAttribute('aria-label', c.liked ? 'Убрать лайк' : 'Лайкнуть');
      $('.like__n', b).textContent = c.likes || '';
    };
    // сразу показываем результат, сервер подтверждает
    c.liked = !was.liked;
    c.likes = Math.max(0, was.likes + (c.liked ? 1 : -1));
    paint();
    if (c.liked) { btn.classList.remove('is-pop'); void btn.offsetWidth; btn.classList.add('is-pop'); }
    try {
      const r = await api('POST', `comments/${encodeURIComponent(id)}/like`, { on: c.liked });
      c.likes = r.likes;
      c.liked = r.liked;
    } catch (e) {
      Object.assign(c, was);
      if (e.code === 'unauthorized') { expire(); renderComposer(); }
      toast(errText(e), true);
    } finally {
      likeBusy.delete(id);
      paint();
    }
  }

  function cmtHtml(c, i = 0) {
    const admin = me && me.admin;
    return `<li class="cmt glass" data-id="${esc(c.id)}" style="--i:${Math.min(i, 8)}">
      <div class="cmt__head">
        ${ava(c.name, c.ava)}
        <div class="cmt__who"><b>${esc(c.name)}</b>${c.mod ? '<span class="pill pill--mod">модератор</span>' : ''}${c.mine ? '<span class="pill">ты</span>' : ''}
          <time datetime="${new Date(c.at).toISOString()}" title="${esc(new Date(c.at).toLocaleString('ru-RU'))}">${ago(c.at)}</time></div>
      </div>
      <p class="cmt__text">${esc(c.text)}</p>
      <div class="cmt__foot">${likeHtml(c)}</div>
      ${admin ? `<div class="cmt__mod">
        <button class="mod-btn" data-del="${esc(c.id)}" type="button">Удалить комментарий</button>
        ${c.mod ? '' : `<button class="mod-btn" data-ban="${esc(c.name)}" type="button">Удалить аккаунт</button>
        <button class="mod-btn mod-btn--ok" data-promote="${esc(c.name)}" type="button">Сделать модератором</button>`}
      </div>` : ''}
    </li>`;
  }
  function renderFeed() {
    const list = $('#feed');
    $('#feed-count').textContent = total ? `${total} ${plural(total, 'мнение', 'мнения', 'мнений')}` : '';
    if (!items.length) {
      const msg = !apiOk ? 'Комментарии появятся, когда сайт будет работать на Netlify.' : loadErr ? 'Не получилось загрузить комментарии.' : 'Пока никто ничего не написал. Будь первым.';
      list.innerHTML = loading ? '' : `<li class="empty glass">${msg}</li>`;
    } else {
      // анимация появления только у новых карточек, уже показанные не мигают
      const seen = new Set($$('.cmt', list).map((x) => x.dataset.id));
      let k = 0;
      list.innerHTML = items.map((c) => cmtHtml(c, seen.has(c.id) ? 0 : k++)).join('');
      if (seen.size) $$('.cmt', list).forEach((x) => { if (seen.has(x.dataset.id)) x.classList.add('is-seen'); });
    }
    $('#more').hidden = !more;
  }

  async function load(reset) {
    if (loading) return;
    loading = true;
    const before = !reset && items.length ? items[items.length - 1].at : '';
    const btn = $('#more');
    if (!reset) { btn.disabled = true; btn.textContent = 'Загружаем…'; }
    try {
      const r = await api('GET', `comments?limit=20${before ? '&before=' + before : ''}`);
      apiOk = true;
      loadErr = '';
      if (auth && !r.me) { expire(); toast('Сессия истекла — войди снова', true); }   // сессия больше не действует
      me = r.me;
      if (me && auth && (auth.ava || null) !== (me.ava || null)) setAuth({ ...auth, ava: me.ava || null });
      items = reset ? r.list : items.concat(r.list);
      more = r.more;
      total = r.total;
    } catch (e) {
      if (e.code === 'no_api') apiOk = false;
      else { loadErr = errText(e); if (items.length) toast(loadErr, true); }
    } finally {
      loading = false;
      btn.disabled = false;
      btn.textContent = 'Показать ещё';
    }
    renderComposer();
    renderFeed();
  }

  /* ---------- модерация ---------- */
  async function delComment(id) {
    const c = items.find((x) => x.id === id);
    if (!c) return;
    const ok = await ask('Удалить комментарий?', `Комментарий от ${esc(c.name)} пропадёт у всех. Срок до следующего комментария у автора не сбросится.`, 'Удалить', { danger: true, quote: c.text });
    if (!ok) return;
    try {
      await api('DELETE', 'comments/' + encodeURIComponent(id));
      items = items.filter((x) => x.id !== id);
      total = Math.max(0, total - 1);
      renderFeed();
      toast('Комментарий удалён');
    } catch (e) {
      if (e.code === 'no_comment') { items = items.filter((x) => x.id !== id); renderFeed(); }
      toast(errText(e), true);
    }
  }
  async function delUser(name) {
    const ok = await ask(`Удалить аккаунт ${esc(name)}?`,
      'Пропадут прогресс и место в рейтинге казино, аватарка и все комментарии. 14 дней аккаунт лежит в корзине: вернуть его можно в «Меню модератора» в профиле казино. Потом ник освободится.',
      'Удалить аккаунт', { danger: true });
    if (!ok) return;
    try {
      const r = await api('POST', 'admin/delete-user', { name });
      items = items.filter((x) => x.name.toLowerCase() !== name.toLowerCase());
      total = Math.max(0, total - r.removedComments);
      renderFeed();
      toast(`Аккаунт ${r.name} удалён`);
    } catch (e) {
      toast(errText(e), true);
    }
  }

  async function promote(name) {
    if (me && me.promoteNext && me.promoteNext > Date.now()) {
      toast(`Назначать модераторов можно раз в сутки — снова через ${inHours(me.promoteNext)}`, true);
      return;
    }
    const ok = await ask(`Сделать ${esc(name)} модератором?`,
      'Модератор сможет удалять комментарии и аккаунты, читать предложку и сам назначать модераторов. Назначить следующего ты сможешь только через сутки.',
      'Назначить');
    if (!ok) return;
    try {
      const r = await api('POST', 'admin/promote', { name });
      me.promoteNext = r.next;
      items.forEach((c) => { if (c.name.toLowerCase() === name.toLowerCase()) c.mod = true; });
      renderFeed();
      toast(`${r.name} теперь модератор`);
    } catch (e) {
      if (e.code === 'promote_soon' && e.data) me.promoteNext = e.data.next;
      toast(errText(e), true);
    }
  }

  const SUG_MAX = 1000;
  function openSuggest() {
    const mod = !!(me && me.admin);
    sheet(`<h2>Предложка</h2>
      <p>Идеи и предложения по проекту: что добавить, что поправить. Их прочитают модераторы.${auth ? '' : ' Можно без аккаунта — тогда анонимно.'}</p>
      <form class="sug-form" id="sugForm" novalidate>
        <label class="sr-only" for="sugTxt">Предложение</label>
        <textarea id="sugTxt" maxlength="${SUG_MAX * 2}" placeholder="Например: добавьте в казино рулетку"></textarea>
        <span class="field__count" id="sugCnt">0 / ${SUG_MAX}</span>
        <button class="btn btn--main btn--block" id="sugGo" type="submit" disabled>Отправить</button>
      </form>
      ${mod ? '<h3>Предложения за 7 дней</h3><ol class="sug-list" id="sugList"><li class="empty">Загружаем…</li></ol>' : ''}
      <div class="sheet__acts" style="margin-top:12px"><button class="btn btn--glass" data-v="no" type="button">Закрыть</button></div>`,
    (wrap, close) => {
      const txt = $('#sugTxt', wrap), go = $('#sugGo', wrap), cnt = $('#sugCnt', wrap);
      txt.addEventListener('input', () => {
        const n = len(txt.value);
        cnt.textContent = `${n} / ${SUG_MAX}`;
        cnt.classList.toggle('is-over', n > SUG_MAX);
        go.disabled = !txt.value.trim() || n > SUG_MAX;
      });
      $('#sugForm', wrap).addEventListener('submit', async (e) => {
        e.preventDefault();
        const text = txt.value.trim();
        if (!text) return;
        go.disabled = true;
        go.textContent = 'Отправляем…';
        try {
          await api('POST', 'suggestions', { text });
          close(true);
          toast('Спасибо! Предложение отправлено');
        } catch (ex) {
          toast(errText(ex), true);
          go.disabled = false;
          go.textContent = 'Отправить';
        }
      });
      if (mod) {
        const box = $('#sugList', wrap);
        api('GET', 'suggestions').then((r) => {
          box.innerHTML = r.list.length ? r.list.map((x) => `<li>
            <div class="meta"><b>${x.name ? esc(x.name) : 'аноним'}</b><span title="${esc(new Date(x.at).toLocaleString('ru-RU'))}">${ago(x.at)} · удалится ${dateLong(x.until)}</span></div>
            <p>${esc(x.text)}</p></li>`).join('') : '<li class="empty">За последние 7 дней предложений нет.</li>';
        }).catch((ex) => { box.innerHTML = `<li class="empty">${esc(errText(ex))}</li>`; });
      }
    });
  }

  /* ---------- звук логотипа: каждое нажатие — проиграть один раз с начала ---------- */
  const logoBtn = $('#logoBtn'), logoSound = $('#logoSound');
  logoBtn.addEventListener('click', () => {
    try {
      logoSound.pause();
      logoSound.currentTime = 0;
      const p = logoSound.play();
      if (p && p.catch) p.catch(() => {});
    } catch (e) {}
    logoBtn.classList.remove('is-pop');
    void logoBtn.offsetWidth;   // перезапуск анимации нажатия
    logoBtn.classList.add('is-pop');
  });

  /* ---------- события ---------- */
  $('#ava-file').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    uploadAvatar(f);
  });
  document.addEventListener('click', (e) => {
    const t = e.target;
    const a = t.closest('[data-auth]');
    if (a) { openAuth(a.dataset.auth); return; }
    if (t.closest('#logout')) { logout(); return; }
    if (t.closest('#avaBtn')) { changeAvatar(); return; }
    const lk = t.closest('[data-like]');
    if (lk) { toggleLike(lk); return; }
    const d = t.closest('[data-del]');
    if (d) { delComment(d.dataset.del); return; }
    const b = t.closest('[data-ban]');
    if (b) { delUser(b.dataset.ban); return; }
    const pr = t.closest('[data-promote]');
    if (pr) { promote(pr.dataset.promote); return; }
    if (t.closest('#suggest')) { openSuggest(); return; }
    if (t.closest('#more')) { load(false); return; }
    if (t.closest('#retry')) { loadErr = ''; renderComposer(); load(true); }
  });
  // вернулись на вкладку (например, из казино) — обновим ленту и статус входа
  let lastLoad = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || Date.now() - lastLoad < 30e3) return;
    lastLoad = Date.now();
    auth = readLS(AUTH_KEY);
    load(true);
  });
  addEventListener('pageshow', (e) => { if (e.persisted) { auth = readLS(AUTH_KEY); load(true); } });

  // 13 декабря: значок-торт выдан (/assets/anniv.js) — скажем об этом; без аккаунта — подскажем, как его получить
  addEventListener('ndn-badge', () => toast('Чату НДН сегодня 2 года! Значок-торт теперь навсегда в твоём профиле'));
  if (window.NDNAnniv && window.NDNAnniv.on && !auth) {
    let shown = '';
    try { shown = sessionStorage.getItem('ndn.anniv.hint') || ''; sessionStorage.setItem('ndn.anniv.hint', '1'); } catch (e) {}
    if (!shown) setTimeout(() => toast('Чату НДН сегодня 2 года! Войди в аккаунт сегодня — и в профиле навсегда останется значок-торт'), 1500);
  }

  renderFeed();
  load(true);
})();
