/* Тапалка: тапай фото, копи монеты, качай пассивный доход */
(() => {
  'use strict';
  const N = NDN, S = N.S, T = S.tapper;
  const { $, $$, fmt, short, coin, ic } = N;

  const OFFLINE_CAP = 3 * 3600;          // офлайн-доход максимум за 3 часа
  const TURBO_MS = 15000, TURBO_CD = 30 * 60e3, REFILL_CD = 60 * 60e3;

  // 50 уровней — в levels.js (те же формула и названия, что на сервере)
  const LV = self.NDN_LEVELS;
  const LEVELS = LV.LEVELS;
  const LARP_AT = 40; // индекс 41-го уровня

  const CARDS = [
    { id: 'wine', i: 'wine', col: '#ffcf6b', name: 'Бокал белого', d: 'Для храбрости перед ставкой', c: 100, p: 40, lvl: 1 },
    { id: 'nails', i: 'polish', col: '#ff6b9a', name: 'Чёрный маникюр', d: 'Стильно тапаешь, больше тапаешь', c: 300, p: 100, lvl: 1 },
    { id: 'lamp', i: 'bulb', col: '#ffb340', name: 'Лампа-абажур', d: 'Тёплый свет, тёплый доход', c: 800, p: 240, lvl: 2 },
    { id: 'camera', i: 'camera', col: '#7aa2ff', name: 'Беззеркалка', d: 'Контент сам себя не снимет', c: 2000, p: 550, lvl: 3 },
    { id: 'mic', i: 'mic', col: '#a07bff', name: 'Петличка', d: 'Чтобы все слышали, как ты выиграл', c: 5000, p: 1200, lvl: 5 },
    { id: 'guitar', i: 'music', col: '#4fd1e8', name: 'Уличный гитарист', d: 'Играет, пока ты богатеешь', c: 12000, p: 2600, lvl: 7 },
    { id: 'table', i: 'dish', col: '#32d74b', name: 'Столик на террасе', d: 'Лучшее место. Всегда твоё', c: 30000, p: 6000, lvl: 9 },
    { id: 'alarm', i: 'siren', col: '#ff5a4f', name: 'Сигнализация 24h', d: 'Охраняет твои фантики', c: 75000, p: 14000, lvl: 12 },
    { id: 'trip', i: 'plane', col: '#5bc0ff', name: 'Тур по Испании', d: 'Ужин на узкой улочке', c: 200000, p: 34000, lvl: 15 },
    { id: 'franchise', i: 'skate', col: '#ffd27a', name: 'Франшиза «Не для нью»', d: 'Теперь ты система', c: 1e6, p: 150000, lvl: 20 },
  ];

  function nice(n) {
    if (n < 100) return Math.round(n);
    const m = Math.pow(10, Math.floor(Math.log10(n)) - 1);
    return Math.round(n / m) * m;
  }
  /* Сила тапа растёт вместе с доходом в час: тап = мультитап × (1 + доход в час / TAP_SHARE).
     Тап стоит 1 энергию. При тапе ~5 раз в секунду это примерно вдвое больше дохода в час, пока тапаешь,
     а полный заряд — около часа пассивного дохода. Быстрее зарядки (до 12/с) не натапаешь даже автокликером. */
  const TAP_SHARE = 216000;
  const tapPower = () => T.tapLvl * (1 + baseRate() / TAP_SHARE);
  // сколько монет даёт тап: сила тапа × турбо × бонус котэка × буст за звёзды
  const tapGain = (tb) => Math.max(1, Math.round(tapPower() * (tb ? 5 : 1) * (N.kotek ? N.kotek.tapMult() : 1) * (N.stars ? N.stars.boostMult() : 1)));
  const energyMax = () => 1000 + 500 * (T.energyLvl - 1);
  const regen = () => 2 + T.regenLvl;
  const turboOn = () => Date.now() < T.turboUntil;
  // энергия регенерирует по своему таймстампу, пассивный доход — по T.last
  function syncEnergy(t = Date.now()) {
    const dt = (t - (T.eLast || T.last || t)) / 1000;
    if (dt > 0) T.energy = Math.min(energyMax(), T.energy + regen() * dt);
    T.eLast = t;
  }

  const UPG = {
    tap: { i: 'tap', col: '#ffb340', name: 'Мультитап', d: () => `Сила тапа ×${T.tapLvl} → ×${Math.min(T.tapLvl + 1, 30)} · сейчас +${fmt(tapGain(false))} за тап`, lvl: () => T.tapLvl, cost: (L) => nice(150 * Math.pow(1.62, L - 1)), max: 30, key: 'tapLvl' },
    energy: { i: 'battery', col: '#32d74b', name: 'Батарейка', d: () => `+500 тапов в запасе · сейчас ${fmt(energyMax())}`, lvl: () => T.energyLvl, cost: (L) => nice(200 * Math.pow(1.6, L - 1)), max: 30, key: 'energyLvl' },
    regen: { i: 'bolt', col: '#7aa2ff', name: 'Зарядка', d: () => `+1 тап/сек к восстановлению · сейчас ${regen()}`, lvl: () => T.regenLvl, cost: (L) => nice(1000 * Math.pow(2.4, L - 1)), max: 10, key: 'regenLvl' },
  };

  const cardProfit = (c, L) => { let s = 0; for (let i = 0; i < L; i++) s += c.p * Math.pow(1.12, i); return Math.round(s); };
  const cardGain = (c, L) => Math.round(c.p * Math.pow(1.12, L));
  const cardCost = (c, L) => nice(c.c * Math.pow(1.55, L));
  const baseRate = () => CARDS.reduce((s, c) => s + cardProfit(c, T.cards[c.id] || 0), 0);
  // доход в час сейчас — с бонусом котэка, если он сыт
  const rate = () => Math.floor(baseRate() * (N.kotek ? N.kotek.incomeMult() : 1));
  const levelIndex = () => LV.indexOf(T.earned);
  const levelName = () => LV.nameOf(T.earned);

  /* ---------- фоновые начисления ---------- */
  let lastLevel = levelIndex();
  let offlineShown = false;
  function checkLevel() {
    // кто уже прошёл мимо пасхального уровня раньше, получает его тихо
    if (!S.eggs.stryk && T.earned >= LV.STRYK_AT && !LV.isStryk(T.earned)) { S.eggs.stryk = 1; N.save(); }
    if (LV.isStryk(T.earned) && !S.eggs.stryk) {
      S.eggs.stryk = 1;
      N.save();
      N.sheet({
        html: `${N.bigIco('music', '#ffd27a')}<h2 class="center">Стрыкало</h2><p class="center">Пасхальный уровень между 32-м и 33-м. Его нет в списке, но пока ты здесь, в рейтинге у тебя написано «Стрыкало».</p>`,
        actions: [{ label: 'Понятно', cls: 'btn-primary' }],
      });
      N.fx.burst(innerWidth / 2, innerHeight * 0.4, 120);
      N.audio.big();
    }
    const li = levelIndex();
    if (li > lastLevel) {
      lastLevel = li;
      N.toast(`Уровень ${li + 1} · <b>${levelName()}</b>`, 'win long');
      if (li >= LARP_AT && !T.larp) {
        T.larp = true;
        N.save();
        N.sheet({
          html: `${N.bigIco('warn', '#ffb340')}<h2 class="center">Предупреждение</h2><p class="center warn-text">ларп</p>`,
          actions: [{ label: 'Понятно', cls: 'btn-primary' }],
        });
      }
      N.fx.burst(innerWidth / 2, innerHeight * 0.4, 120);
      N.audio.big();
      if (N.current === 'tap') render();
    }
  }
  function tick() {
    const t = Date.now();
    const dt = (t - T.last) / 1000;
    syncEnergy(t);
    if (!(dt > 0)) { T.last = t; return; }
    T.last = t;
    const r = baseRate();
    let gained = 0;
    if (r > 0) {
      // бонус котэка действует, пока он сыт: за долгий офлайн считаем среднее по времени
      const span = Math.min(dt, OFFLINE_CAP);
      const mult = N.kotek ? N.kotek.incomeMultOver(t - span * 1000, t) : 1;
      const e = (r * mult / 3600) * span + (T.frac || 0);
      gained = Math.floor(e);
      T.frac = e - gained;
      if (gained > 0) {
        S.balance += gained;
        T.earned += gained;
        N.emitBalance({ instant: dt < 5, quiet: true });
      }
    }
    checkLevel();
    if (dt > 120 && gained > 0) showOffline(gained, dt);
    N.save();
  }
  function showOffline(gained, dt) {
    if (offlineShown) return;
    offlineShown = true;
    N.sheet({
      html: `${N.bigIco('skate', '#ffb340')}
        <h2 class="center">Пока тебя не было</h2>
        <p class="center">Твой бизнес заработал <b class="c-green">+${fmt(gained)}</b> за ${N.dur(Math.min(dt, OFFLINE_CAP))}.${dt > OFFLINE_CAP ? '<br>Копится максимум 3 часа, заходи чаще.' : ''}</p>`,
      actions: [{ label: 'Забрать', cls: 'btn-primary', value: true }],
    }).then(() => {
      offlineShown = false;
      N.fx.burst(innerWidth / 2, innerHeight * 0.6, 70);
      N.audio.coin();
    });
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });

  /* ---------- view ---------- */
  let root = null, timer = 0, offBal = null, tab = 'income', tiltT = 0, floaters = 0, lastEmptyToast = 0;

  function mount(el) {
    root = el;
    el.innerHTML = `
      ${N.head('Тапалка')}
      <div class="tap-head">
        <div class="tstat glass"><span>За тап</span><b class="c-amber" id="tPow"></b></div>
        <div class="tstat glass"><span>До уровня</span><b id="tNext"></b></div>
        <div class="tstat glass"><span>Доход в час</span><b class="c-green" id="tRate"></b></div>
      </div>
      <div class="tap-bal num">${coin()}<span id="tBal">${fmt(S.balance)}</span></div>
      <div>
        <div class="tap-level"><span><span id="tLvlN"></span> · <b id="tLvl"></b></span><span id="tLvlP" class="num"></span></div>
        <div class="bar"><i id="tLvlBar"></i></div>
      </div>
      <div class="tap-stage">
        <div class="tap-aura" style="background-image:url(assets/img/tap.webp)"></div>
        <button class="tap-target" id="tapTarget" aria-label="Тапать">
          <img src="assets/img/tap.webp" alt="" draggable="false" width="720" height="720" decoding="async">
        </button>
      </div>
      <div class="tap-energy">
        <div class="e num">${ic('bolt')}<span id="tEn"></span><small>/<span id="tEnMax"></span></small></div>
        <div class="bar blue"><i id="tEnBar"></i></div>
      </div>
      <div class="boosts">
        <button class="boost glass" id="bTurbo"><span class="em" style="--c:#ff8a3d">${ic('rocket')}</span><div><b>Турбо ×5</b><span id="bTurboS"></span></div></button>
        <button class="boost glass" id="bRefill"><span class="em" style="--c:#32d74b">${ic('battery')}</span><div><b>Полный заряд</b><span id="bRefillS"></span></div></button>
        <button class="boost glass star-boost" id="bStars"><span class="em" style="--c:#ffd27a">${ic('star')}</span><div><b>Мультитап ×5–×20</b><span id="bStarsS">за звёзды Telegram</span></div></button>
      </div>
      <h2 class="section-title">Прокачка</h2>
      <div class="seg" id="upgSeg">
        <button data-t="income" class="${tab === 'income' ? 'on' : ''}">Доход в час</button>
        <button data-t="tap" class="${tab === 'tap' ? 'on' : ''}">Тапы и энергия</button>
      </div>
      <div class="upg-list" id="upgList"></div>`;
    N.onRules(el, `<h2>Тапалка</h2>
      <p>Тап стоит 1 энергию и приносит тем больше, чем выше доход в час и мультитап. Пока тапаешь, это примерно вдвое быстрее пассивного дохода.</p>
      <p>Пассивный доход капает, даже когда ты в слотах, а офлайн копится до 3 часов. Сытый котэк добавляет к доходу и тапам.</p>`);

    const target = $('#tapTarget', el);
    target.addEventListener('pointerdown', onTap);
    target.addEventListener('contextmenu', (e) => e.preventDefault());
    target.addEventListener('click', (e) => e.preventDefault());
    $('#bTurbo', el).addEventListener('click', turbo);
    $('#bRefill', el).addEventListener('click', refill);
    $('#bStars', el).addEventListener('click', () => N.stars && N.stars.openBoosts());
    $('#upgSeg', el).addEventListener('click', (e) => {
      const b = e.target.closest('[data-t]');
      if (!b || b.dataset.t === tab) return;
      tab = b.dataset.t;
      $$('#upgSeg button', el).forEach((x) => x.classList.toggle('on', x === b));
      N.haptic('light');
      renderUpg();
    });
    $('#upgList', el).addEventListener('click', (e) => {
      const b = e.target.closest('[data-buy]');
      if (b && !b.disabled) buy(b.dataset.buy);
    });

    let affT = 0;
    offBal = N.onBalance(() => {
      const b = $('#tBal', root);
      if (b) b.textContent = fmt(S.balance);
      if (!affT) affT = setTimeout(() => { affT = 0; refreshAfford(); }, 250);
    });
    render();
    timer = setInterval(updateLive, 200);
  }
  function unmount() {
    clearInterval(timer);
    if (offBal) offBal();
    root = null;
  }

  function render() {
    if (!root) return;
    updateStats();
    updateLive();
    renderUpg();
  }
  function updateStats() {
    if (!root) return;
    const li = levelIndex(), L = LEVELS[li], nx = LEVELS[li + 1];
    $('#tPow', root).textContent = '+' + tapGain(turboOn());
    $('#tRate', root).innerHTML = `${coin()}+${short(rate())}`;
    $('#tLvl', root).textContent = levelName();
    $('#tLvlN', root).textContent = `ур. ${li + 1}`;
    if (nx) {
      const p = Math.max(0, Math.min(1, (T.earned - L.at) / (nx.at - L.at)));
      $('#tLvlBar', root).style.width = (p * 100).toFixed(1) + '%';
      $('#tLvlP', root).textContent = Math.floor(p * 100) + '%';
      $('#tNext', root).textContent = short(Math.max(0, nx.at - T.earned));
    } else {
      $('#tLvlBar', root).style.width = '100%';
      $('#tLvlP', root).textContent = 'MAX';
      $('#tNext', root).textContent = 'MAX';
    }
  }
  function updateLive() {
    if (!root) return;
    const t = Date.now();
    // локальная регенерация между тиками
    const dt = (t - (T.eLast || t)) / 1000;
    const en = Math.min(energyMax(), T.energy + regen() * Math.max(0, dt));
    $('#tEn', root).textContent = Math.floor(en);
    $('#tEnMax', root).textContent = energyMax();
    $('#tEnBar', root).style.width = ((en / energyMax()) * 100).toFixed(1) + '%';
    const tgt = $('#tapTarget', root);
    tgt.classList.toggle('turbo', turboOn());
    tgt.classList.toggle('empty', !turboOn() && en < 1);
    const ts = $('#bTurboS', root), rs = $('#bRefillS', root), ss = $('#bStarsS', root);
    if (ss && N.stars) {
      const bt = N.stars.boostText();
      ss.textContent = bt || 'за звёзды Telegram';
      ss.parentElement.parentElement.classList.toggle('on', !!bt);
      $('#tPow', root).textContent = '+' + tapGain(turboOn());
    }
    if (turboOn()) ts.textContent = `Идёт · ${Math.ceil((T.turboUntil - t) / 1000)} с`;
    else ts.textContent = t < T.turboReady ? `через ${N.clock(T.turboReady - t)}` : 'Готово';
    rs.textContent = t < T.refillReady ? `через ${N.clock(T.refillReady - t)}` : 'Готово';
    $('#bTurbo', root).disabled = turboOn() || t < T.turboReady;
    $('#bRefill', root).disabled = t < T.refillReady;
    updateStats();
  }

  function onTap(e) {
    e.preventDefault();
    // доводим энергию до текущего момента
    const t = Date.now();
    syncEnergy(t);
    const tb = turboOn();
    const cost = tb ? 0 : 1;          // тап стоит 1 энергию, сколько бы он ни приносил
    const target = e.currentTarget;
    if (T.energy < cost) {
      target.classList.remove('shake'); void target.offsetWidth; target.classList.add('shake');
      N.haptic('error');
      if (t - lastEmptyToast > 3000) { lastEmptyToast = t; N.toast('Энергия кончилась. Подожди или жми «Полный заряд»'); }
      return;
    }
    // подстат вещей котэка «Шанс двойного тапа»
    const dbl = N.kotek && Math.random() < N.kotek.dbl();
    const gain = tapGain(tb) * (dbl ? 2 : 1);
    T.energy -= cost;
    S.balance += gain;
    T.earned += gain;
    T.taps++;
    if (N.inv) N.inv.tapped();
    N.emitBalance({ instant: true });
    N.save();
    // визуал
    const r = target.getBoundingClientRect();
    const dx = (e.clientX - r.left) / r.width - 0.5, dy = (e.clientY - r.top) / r.height - 0.5;
    target.style.transform = `perspective(700px) rotateX(${(-dy * 20).toFixed(1)}deg) rotateY(${(dx * 20).toFixed(1)}deg) scale(.955)`;
    clearTimeout(tiltT);
    tiltT = setTimeout(() => { target.style.transform = ''; }, 110);
    floater(e.clientX, e.clientY, '+' + gain + (dbl ? ' ×2' : ''), tb);
    N.haptic('light');
    N.audio.tap();
    checkLevel();
  }
  function floater(x, y, txt, tb) {
    if (floaters > 30) return;
    floaters++;
    const f = document.createElement('div');
    f.className = 'floater' + (tb ? ' turbo' : '');
    f.textContent = txt;
    f.style.left = x + 'px';
    f.style.top = y + 'px';
    document.body.appendChild(f);
    let done = false;
    const kill = () => { if (done) return; done = true; f.remove(); floaters--; };
    f.addEventListener('animationend', kill);
    setTimeout(kill, 1300);
  }

  function turbo() {
    const t = Date.now();
    if (turboOn() || t < T.turboReady) return;
    T.turboUntil = t + TURBO_MS;
    T.turboReady = t + TURBO_CD;
    S.track.turbo = (S.track.turbo || 0) + 1;
    N.save();
    N.haptic('success'); N.audio.win();
    N.toast('Турбо: 15 секунд: ×5 и без расхода энергии', 'win');
    updateLive();
  }
  function refill() {
    const t = Date.now();
    if (t < T.refillReady) return;
    syncEnergy(t);
    T.energy = energyMax();
    T.refillReady = t + REFILL_CD;
    N.save();
    N.haptic('success'); N.audio.coin();
    N.toast('Энергия на максимум');
    updateLive();
  }

  function renderUpg() {
    if (!root) return;
    const list = $('#upgList', root);
    const li = levelIndex();
    if (tab === 'income') {
      list.innerHTML = CARDS.map((c) => {
        const L = T.cards[c.id] || 0;
        const locked = li + 1 < c.lvl;
        const cost = cardCost(c, L);
        return `<div class="upg glass ${locked ? 'locked' : ''}">
          <div class="em" style="--c:${c.col}">${ic(c.i)}</div>
          <div class="t">
            <b>${c.name}</b>
            <span>${locked ? `Откроется на уровне ${c.lvl}` : `<span class="gain">+${short(cardGain(c, L))}/ч</span> · ${c.d}`}</span>
            <span class="lv">ур. ${L}${L ? ` · приносит ${short(cardProfit(c, L))}/ч` : ''}</span>
          </div>
          <button class="buy" data-buy="c:${c.id}" data-cost="${cost}" ${locked ? 'disabled' : ''}>${coin()}${short(cost)}</button>
        </div>`;
      }).join('');
    } else {
      list.innerHTML = Object.entries(UPG).map(([id, u]) => {
        const L = u.lvl();
        const maxed = L >= u.max;
        const cost = u.cost(L);
        return `<div class="upg glass">
          <div class="em" style="--c:${u.col}">${ic(u.i)}</div>
          <div class="t"><b>${u.name}</b><span>${u.d()}</span><span class="lv">ур. ${L}${maxed ? ' · максимум' : ''}</span></div>
          <button class="buy" data-buy="u:${id}" data-cost="${maxed ? 0 : cost}" ${maxed ? 'disabled' : ''}>${maxed ? 'MAX' : coin() + short(cost)}</button>
        </div>`;
      }).join('');
    }
    refreshAfford();
  }
  function refreshAfford() {
    if (!root) return;
    $$('[data-buy]', root).forEach((b) => b.classList.toggle('cant', +b.dataset.cost > S.balance));
  }
  function buy(key) {
    const [kind, id] = key.split(':');
    let cost, msg;
    if (kind === 'c') {
      const c = CARDS.find((x) => x.id === id);
      if (!c || levelIndex() + 1 < c.lvl) return;
      const L = T.cards[id] || 0;
      cost = cardCost(c, L);
      if (S.balance < cost) return nope(cost);
      S.balance -= cost;
      T.cards[id] = L + 1;
      msg = `${c.name} → ур. ${L + 1} · <span class="c-green">+${short(cardGain(c, L))}/ч</span>`;
    } else {
      const u = UPG[id];
      if (!u) return;
      const L = u.lvl();
      if (L >= u.max) return;
      cost = u.cost(L);
      if (S.balance < cost) return nope(cost);
      S.balance -= cost;
      syncEnergy();
      T[u.key] = L + 1;
      if (id === 'energy') T.energy += 500;
      msg = `${u.name} → ур. ${L + 1}`;
    }
    N.emitBalance();
    N.save();
    N.toast(msg, 'win');
    N.haptic('success');
    N.audio.coin();
    render();
  }
  function nope(cost) {
    N.haptic('error');
    N.toast(`Не хватает ${short(cost - S.balance)}, тапай дальше`, 'lose');
  }

  // доход в час по чужим карточкам (для статистики других игроков в рейтинге)
  const rateOf = (cards) => CARDS.reduce((s, c) => s + cardProfit(c, (cards && cards[c.id]) || 0), 0);
  N.tapper = { tick, rate, baseRate, rateOf, levelIndex, levelName, LEVELS, tapPower, tapGain, energyMax, CARDS, UPG };
  N.view('tap', { title: 'Тапалка', tab: 'lobby', mount, unmount });
})();
