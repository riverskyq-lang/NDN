/* 2048: свайпай — одинаковые плитки складываются. Очки — как в оригинале (сумма сложенных плиток),
   за очки капают монеты (N.mini). Партия хранится в S.g2048, так что её можно бросить и вернуться. */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  const { $, fmt, short } = N;
  const SIZE = 4;

  if (!S.g2048 || typeof S.g2048 !== 'object') S.g2048 = { tiles: [], score: 0, best: 0, over: false, earned: 0 };

  let root = null, tiles = [], seq = 1, busy = false, keyOff = null;
  const G = () => S.g2048;

  function mount(el) {
    root = el;
    el.innerHTML = `${N.head('2048')}
      <div class="g-stats">
        <div class="glass"><span>Очки</span><b id="gScore" class="num"></b></div>
        <div class="glass"><span>Рекорд</span><b id="gBest" class="num"></b></div>
        <div class="glass"><span>Монеты за игру</span><b id="gEarn" class="num c-green"></b></div>
      </div>
      <div class="g-board glass" id="gBoard">${'<i class="g-cell"></i>'.repeat(SIZE * SIZE)}<div class="g-over" id="gOver" hidden></div></div>
      <p class="g-hint" id="gHint"></p>
      <div class="play-row"><button class="btn btn-glass block" id="gNew">Новая игра</button></div>`;
    load();
    const board = $('#gBoard', el);
    let sx = 0, sy = 0, sid = null;
    board.addEventListener('pointerdown', (e) => { sid = e.pointerId; sx = e.clientX; sy = e.clientY; });
    board.addEventListener('pointerup', (e) => {
      if (e.pointerId !== sid) return;
      sid = null;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 22) return;
      move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
    });
    board.addEventListener('pointercancel', () => { sid = null; });
    const onKey = (e) => {
      const d = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', a: 'left', d: 'right', w: 'up', s: 'down' }[e.key];
      if (!d || e.target.closest('input,textarea')) return;
      e.preventDefault(); move(d);
    };
    document.addEventListener('keydown', onKey);
    keyOff = () => document.removeEventListener('keydown', onKey);
    $('#gNew', el).addEventListener('click', async () => {
      if (!G().over && G().score > 0 && !(await N.confirm('Начать заново?', 'Текущая партия закончится. Монеты за неё уже у тебя.', 'Заново'))) return;
      newGame(); N.haptic('light');
    });
    N.onRules(el, `<h2>2048</h2>
      <p>Свайпай по полю (или жми стрелки): все плитки едут в эту сторону, одинаковые складываются в одну. Собери 2048, а дальше сколько получится.</p>
      <ul class="rules">
        <li><b>Очки</b>: сумма сложенных плиток, как в оригинале.</li>
        <li><b>Монеты</b> капают за очки сразу. Сколько стоит очко, зависит от твоего дохода в час: пока играешь, это примерно вдвое быстрее пассивного дохода.</li>
        <li>На обе мини-игры есть дневной потолок монет, после него можно играть на рекорд.</li>
        <li>Партия сохраняется: можно уйти и вернуться.</li>
      </ul>`);
    render(true);
  }
  function unmount() { if (keyOff) keyOff(); keyOff = null; root = null; }

  function load() {
    const g = G();
    tiles = (g.tiles || []).map(([v, x, y]) => ({ id: seq++, v, x, y }));
    if (!tiles.length && !g.over) newGame(true);
  }
  function persist() {
    const g = G();
    g.tiles = tiles.filter((t) => !t.dead).map((t) => [t.v, t.x, t.y]);
    N.save();
  }
  function newGame(quiet) {
    const g = G();
    g.score = 0; g.over = false; g.earned = 0;
    tiles = [];
    addRandom(); addRandom();
    persist();
    if (!quiet) render(true);
  }
  function empty() {
    const used = new Set(tiles.filter((t) => !t.dead).map((t) => t.y * SIZE + t.x));
    return Array.from({ length: SIZE * SIZE }, (_, i) => i).filter((i) => !used.has(i));
  }
  function addRandom() {
    const e = empty();
    if (!e.length) return null;
    const i = e[Math.floor(N.rnd() * e.length)];
    const t = { id: seq++, v: N.rnd() < 0.9 ? 2 : 4, x: i % SIZE, y: Math.floor(i / SIZE), fresh: true };
    tiles.push(t);
    return t;
  }
  function canMove() {
    if (empty().length) return true;
    const at = {};
    tiles.forEach((t) => { at[t.y * SIZE + t.x] = t.v; });
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const v = at[y * SIZE + x];
      if (x < SIZE - 1 && at[y * SIZE + x + 1] === v) return true;
      if (y < SIZE - 1 && at[(y + 1) * SIZE + x] === v) return true;
    }
    return false;
  }

  function move(dir) {
    if (busy || !root || G().over) return;
    const [vx, vy] = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[dir];
    const grid = Array(SIZE * SIZE).fill(null);
    tiles.forEach((t) => { grid[t.y * SIZE + t.x] = t; t.fresh = false; t.pop = false; });
    const xs = vx === 1 ? [3, 2, 1, 0] : [0, 1, 2, 3], ys = vy === 1 ? [3, 2, 1, 0] : [0, 1, 2, 3];
    const merged = new Set();
    let moved = false, gained = 0;
    for (const y of ys) for (const x of xs) {
      const t = grid[y * SIZE + x];
      if (!t) continue;
      let nx = x, ny = y;
      while (true) {
        const tx = nx + vx, ty = ny + vy;
        if (tx < 0 || tx >= SIZE || ty < 0 || ty >= SIZE) break;
        const o = grid[ty * SIZE + tx];
        if (!o) { nx = tx; ny = ty; continue; }
        if (o.v === t.v && !merged.has(o)) {
          // сливаемся: t едет на место o и исчезает, o удваивается
          grid[y * SIZE + x] = null;
          t.x = tx; t.y = ty; t.dead = true;
          o.v *= 2; o.pop = true; merged.add(o);
          gained += o.v; moved = true;
          nx = -1;
        }
        break;
      }
      if (nx === -1) continue;
      if (nx !== x || ny !== y) {
        grid[y * SIZE + x] = null; grid[ny * SIZE + nx] = t;
        t.x = nx; t.y = ny; moved = true;
      }
    }
    if (!moved) { N.haptic('light'); return; }
    busy = true;
    const g = G();
    g.score += gained;
    if (g.score > (g.best || 0)) g.best = g.score;
    if (merged.size && N.bp) N.bp.record('tile', Math.max(...[...merged].map((t) => t.v)));
    const coins = gained ? N.mini.award('g2048', gained) : 0;
    g.earned = (g.earned || 0) + coins;
    render();
    if (gained) { N.audio.click(); N.haptic(gained >= 64 ? 'medium' : 'light'); }
    if (merged.size && [...merged].some((t) => t.v === 2048)) { N.toast('<b>2048!</b> Можно играть дальше', 'win'); N.fx.burst(innerWidth / 2, innerHeight * 0.4, 120); N.audio.big(); }
    setTimeout(() => {
      tiles = tiles.filter((t) => !t.dead);
      addRandom();
      if (!canMove()) { g.over = true; N.audio.lose(); }
      persist();
      render();
      busy = false;
    }, 120);
  }

  const COLORS = { 2: '#4a4a52', 4: '#5c5468', 8: '#c26b2e', 16: '#d4572b', 32: '#dc4a3c', 64: '#e5332a', 128: '#e8b730', 256: '#eab624', 512: '#ecb21a', 1024: '#36b37e', 2048: '#7b61ff' };
  function render(instant) {
    if (!root) return;
    const g = G(), board = $('#gBoard', root);
    $('#gScore', root).textContent = fmt(g.score);
    $('#gBest', root).textContent = fmt(g.best || 0);
    $('#gEarn', root).textContent = '+' + short(g.earned || 0);
    $('#gHint', root).textContent = N.mini.hint('g2048');
    const have = new Map([...board.querySelectorAll('.g-tile')].map((e) => [+e.dataset.id, e]));
    for (const t of tiles) {
      let e = have.get(t.id);
      if (!e) {
        e = document.createElement('div');
        e.className = 'g-tile' + (t.fresh && !instant ? ' fresh' : '');
        e.dataset.id = t.id;
        board.appendChild(e);
      }
      have.delete(t.id);
      e.style.setProperty('--x', t.x); e.style.setProperty('--y', t.y);
      if (!t.dead) {
        e.textContent = t.v;
        e.style.setProperty('--c', COLORS[t.v] || '#9b59ff');
        e.classList.toggle('small', t.v >= 1024);
        e.classList.toggle('tiny', t.v >= 16384);
        if (t.pop) { e.classList.remove('pop'); void e.offsetWidth; e.classList.add('pop'); }
      }
      e.style.zIndex = t.dead ? 1 : 2;
    }
    have.forEach((e) => e.remove());
    const ov = $('#gOver', root);
    ov.hidden = !g.over;
    if (g.over) ov.innerHTML = `<b>Ходов нет</b><span>${fmt(g.score)} очков · +${short(g.earned || 0)} монет</span><button class="btn btn-primary" data-again>Ещё раз</button>`;
    const again = $('[data-again]', ov);
    if (again) again.onclick = () => { newGame(); N.haptic('light'); };
  }

  N.view('2048', { title: '2048', tab: 'lobby', mount, unmount });
})();
