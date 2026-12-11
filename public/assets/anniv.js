/* Годовщина НДН: 13 декабря 2026 чату два года.
   - В этот день (по часам устройства) вместо логотипов — торт «Сегодня мне 2» в стиле логотипа: на <html> ставится класс
     `anniv`, страницы меняют картинку сами (hub.css, лор, новелла, казино через NDNAnniv.logo()). В другие дни ничего не меняется.
   - Каждому, кто в этот день зашёл с аккаунтом, сервер навсегда даёт значок-торт `cake2` (POST /api/badge, BADGES в lib.mjs):
     он виден в рейтинге и статистике игрока. Сервер сам проверяет, что 13 декабря где-то на Земле ещё идёт.
   Подключается обычным <script> в <head> (без defer), чтобы класс стоял до первой отрисовки.
   На стенде (localhost) день можно включить: localStorage['ndn.anniv.test'] = '1'. */
(function () {
  'use strict';
  var BADGE = 'cake2', DAY = '2026-12-13';
  var CAKE = '/assets/img/cake2.webp';
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  var d = new Date();
  var today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  var on = today === DAY;
  try { if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && localStorage.getItem('ndn.anniv.test')) { on = true; today = DAY; } } catch (e) {}

  var A = window.NDNAnniv = {
    on: on,
    cake: CAKE,
    badge: BADGE,
    // картинка логотипа для <img> и canvas: в день годовщины — торт
    logo: function (src) { return on ? CAKE : src; },
    claim: claim,
  };
  if (!on) return;
  document.documentElement.classList.add('anniv');

  // значок: просим один раз на аккаунт и устройство (повтор безопасен — сервер выдаёт значок один раз)
  var busy = false;
  function claim() {
    var auth = null, done = {};
    try {
      auth = JSON.parse(localStorage.getItem('ndn.auth.v1') || 'null');
      done = JSON.parse(localStorage.getItem('ndn.badge.v1') || '{}') || {};
    } catch (e) {}
    if (!auth || !auth.token || busy) return;
    var who = String(auth.name || '').toLowerCase();
    if (done[who] && done[who][BADGE]) return;
    busy = true;
    fetch('/api/badge', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth.token },
      body: JSON.stringify({ id: BADGE, day: today }),
    }).then(function (r) { return r.ok ? r.json() : null; }).then(function (res) {
      busy = false;
      if (!res || !res.badges || res.badges.indexOf(BADGE) < 0) return;
      done[who] = done[who] || {};
      done[who][BADGE] = 1;
      try { localStorage.setItem('ndn.badge.v1', JSON.stringify(done)); } catch (e) {}
      if (res.fresh) window.dispatchEvent(new CustomEvent('ndn-badge', { detail: { id: BADGE, name: auth.name } }));
    }).catch(function () { busy = false; });
  }
  // картинку торта заранее, чтобы логотип не мигал
  var pre = document.createElement('link');
  pre.rel = 'preload'; pre.as = 'image'; pre.href = CAKE; pre.type = 'image/webp';
  document.head.appendChild(pre);
  // картинки логотипа в разметке (<img data-anniv-logo>) — на торт
  function ready() {
    var imgs = document.querySelectorAll('img[data-anniv-logo]');
    for (var i = 0; i < imgs.length; i++) imgs[i].src = CAKE;
    claim();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready); else ready();
  // вошёл в аккаунт на другой странице или во вкладке — попробуем ещё раз
  window.addEventListener('storage', function (e) { if (e.key === 'ndn.auth.v1') claim(); });
})();
