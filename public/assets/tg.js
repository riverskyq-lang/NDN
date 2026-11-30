/* Мини-приложение Telegram (@kiskis_ndn_bot): общий скрипт хаба, лора и казино.
   Вне Telegram ничего не делает и ничего не грузит. Внутри Telegram:
   — подключает скрипт Telegram, разворачивает окно, красит шапку в цвет сайта, отключает закрытие свайпом вниз;
   — кнопка «Назад» Telegram ведёт на хаб (в казино — сначала в лобби);
   — внешние ссылки открывает браузером Telegram;
   — если аккаунт привязан к Telegram (Профиль казино), входит в него сам.
   Для казино: window.NDN_TG = { active, ready, initData(), openInvoice(url) }. */
(() => {
  'use strict';
  const FLAG = 'ndn.tg';
  let active = /tgWebApp/.test(location.hash);
  try {
    if (active) sessionStorage.setItem(FLAG, '1');
    else active = sessionStorage.getItem(FLAG) === '1';
  } catch (e) {}

  let resolveReady;
  const ready = new Promise((r) => (resolveReady = r));
  const api = {
    active,
    ready,                      // → Telegram.WebApp или null
    app: null,
    initData: () => (api.app && api.app.initData) || '',
    /** Открывает счёт в звёздах. → 'paid' | 'cancelled' | 'failed' | 'pending' | 'external' */
    openInvoice(url) {
      const W = api.app;
      if (W && W.initData && W.openInvoice && W.isVersionAtLeast && W.isVersionAtLeast('6.1')) {
        return new Promise((res) => W.openInvoice(url, (status) => res(status)));
      }
      // в обычном браузере счёт откроется в приложении Telegram
      window.open(url, '_blank', 'noopener');
      return Promise.resolve('external');
    },
    haptic(kind) {
      const h = api.app && api.app.HapticFeedback;
      if (!h) return;
      try { kind === 'success' || kind === 'error' ? h.notificationOccurred(kind) : h.impactOccurred('light'); } catch (e) {}
    },
  };
  window.NDN_TG = api;
  if (!active) { resolveReady(null); return; }

  const s = document.createElement('script');
  s.src = 'https://telegram.org/js/telegram-web-app.js';
  s.async = true;
  s.onerror = () => resolveReady(null);
  s.onload = () => {
    const W = window.Telegram && window.Telegram.WebApp;
    if (!W || !W.initData) { resolveReady(null); return; }
    api.app = W;
    document.documentElement.classList.add('in-tg');
    const v = (x) => W.isVersionAtLeast && W.isVersionAtLeast(x);
    try {
      W.ready();
      W.expand();
      if (v('6.1')) { W.setHeaderColor('#000000'); W.setBackgroundColor('#000000'); }
      if (v('7.10')) W.setBottomBarColor('#000000');
      if (v('7.7')) W.disableVerticalSwipes();   // иначе тапалка и прокрутка сворачивают окно
    } catch (e) {}
    setupBack(W, v);
    setupLinks(W);
    resolveReady(W);
    autoLogin(W);
  };
  document.head.appendChild(s);

  /* ---------- «Назад» ---------- */
  function setupBack(W, v) {
    if (!v('6.1') || !W.BackButton) return;
    const atHub = () => location.pathname === '/' || location.pathname === '/index.html';
    const inCasino = () => location.pathname.startsWith('/casino');
    const lobby = () => !location.hash || location.hash === '#/' || location.hash === '#';
    const update = () => (atHub() ? W.BackButton.hide() : W.BackButton.show());
    W.BackButton.onClick(() => {
      if (inCasino() && !lobby()) location.hash = '#/';
      else location.href = '/';
    });
    update();
    addEventListener('hashchange', update);
  }

  /* ---------- внешние ссылки ---------- */
  function setupLinks(W) {
    document.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('a[href]');
      if (!a) return;
      let u;
      try { u = new URL(a.href, location.href); } catch (err) { return; }
      if (u.origin === location.origin) return;
      e.preventDefault();
      if (u.hostname === 't.me' && W.openTelegramLink) W.openTelegramLink(u.href);
      else W.openLink(u.href);
    }, true);
  }

  /* ---------- вход через привязанный Telegram ---------- */
  async function autoLogin(W) {
    let auth = null;
    try { auth = JSON.parse(localStorage.getItem('ndn.auth.v1')); } catch (e) {}
    if (auth && auth.token) return;
    try { if (sessionStorage.getItem('ndn.tg.tried')) return; sessionStorage.setItem('ndn.tg.tried', '1'); } catch (e) {}
    try {
      const r = await fetch('/api/tg/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ initData: W.initData }) });
      const d = await r.json();
      if (!d.token) return;
      // как обычный вход: аккаунт, сохранение казино и номер версии сохранения
      localStorage.setItem('ndn.auth.v1', JSON.stringify({ token: d.token, name: d.name, ava: d.ava || null }));
      if (d.save && Number.isFinite(d.save.balance)) localStorage.setItem('ndn.save.v1', JSON.stringify(d.save));
      localStorage.setItem('ndn.sync.v1', JSON.stringify({ rev: d.rev, at: Date.now() }));
      try { sessionStorage.setItem('ndn.msg', `Вошли через Telegram: ${d.name}`); } catch (e) {}
      location.reload();
    } catch (e) {}
  }
})();
