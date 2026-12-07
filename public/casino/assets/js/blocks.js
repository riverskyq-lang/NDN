/* Блоки (как Block Blast): поле 8×8 и три фигуры. Перетаскивай фигуры на поле; заполненная строка или столбец
   исчезают. Нет места ни для одной фигуры — конец. Очки: клетки фигуры + за линии (несколько разом и подряд — больше).
   За очки капают монеты (N.mini). Партия хранится в S.blocks. */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  const { $, $$, fmt, short } = N;
  const W = 8;
  const COLORS = ['#ff5a4f', '#ffb340', '#ffd60a', '#32d74b', '#4fd1e8', '#4d8dff', '#a07bff', '#ff6b9a'];

  // фигуры: список клеток [x, y]; повороты и отражения — отдельными фигурами
  const rot = (cells) => cells.map(([x, y]) => [-y, x]);
  const norm = (cells) => { const mx = Math.min(...cells.map((c) => c[0])), my = Math.min(...cells.map((c) => c[1])); return cells.map(([x, y]) => [x - mx, y - my]).sort((a, b) => a[1] - b[1] || a[0] - b[0]); };
  const key = (cells) => JSON.stringify(norm(cells));
  function variants(base, mirror) {
    const out = new Map();
    let c = base;
    for (let i = 0; i < 4; i++) { out.set(key(c), norm(c)); if (mirror) { const m = c.map(([x, y]) => [-x, y]); out.set(key(m), norm(m)); } c = rot(c); }
    return [...out.values()];
  }
  const line = (n) => Array.from({ length: n }, (_, i) => [i, 0]);
  const SHAPES = [
    [[[0, 0]], 3],
    ...variants(line(2)).map((s) => [s, 4]),
    ...variants(line(3)).map((s) => [s, 4]),
    ...variants(line(4)).map((s) => [s, 3]),
    ...variants(line(5)).map((s) => [s, 2]),
    [[[0, 0], [1, 0], [0, 1], [1, 1]], 5],
    [[[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1], [0, 2], [1, 2], [2, 2]], 2],
    ...variants([[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1]]).map((s) => [s, 2]),
    ...variants([[0, 0], [0, 1], [1, 1]]).map((s) => [s, 3]),
    ...variants([[0, 0], [0, 1], [0, 2], [1, 2]], true).map((s) => [s, 1.5]),
    ...variants([[0, 0], [1, 0], [2, 0], [1, 1]]).map((s) => [s, 1.5]),
    ...variants([[1, 0], [2, 0], [0, 1], [1, 1]], true).map((s) => [s, 1.2]),
    ...variants([[0, 0], [0, 1], [0, 2], [1, 2], [2, 2]]).map((s) => [s, 1.5]),
  ];
  const TOTAL_W = SHAPES.reduce((s, x) => s + x[1], 0);
  function randomShape() {
    let r = N.rnd() * TOTAL_W;
    for (let i = 0; i < SHAPES.length; i++) { r -= SHAPES[i][1]; if (r < 0) return i; }
    return 0;
  }
  const cellsOf = (p) => SHAPES[p.s][0];
  const sizeOf = (cells) => [Math.max(...cells.map((c) => c[0])) + 1, Math.max(...cells.map((c) => c[1])) + 1];

  if (!S.blocks || typeof S.blocks !== 'object') S.blocks = { grid: [], pieces: [], score: 0, best: 0, over: false, earned: 0, combo: 0 };
  const B = () => S.blocks;

  let root = null, drag = null;

  function newSet() {
    B().pieces = [0, 1, 2].map(() => ({ s: randomShape(), c: Math.floor(N.rnd() * COLORS.length) }));
  }
  function newGame(quiet) {
    const b = B();
    b.grid = Array(W * W).fill(0); b.score = 0; b.over = false; b.earned = 0; b.combo = 0;
    newSet();
    N.save();
    if (!quiet) render();
  }
  function fits(cells, gx, gy) {
    const g = B().grid;
    for (const [x, y] of cells) {
      const cx = gx + x, cy = gy + y;
      if (cx < 0 || cy < 0 || cx >= W || cy >= W || g[cy * W + cx]) return false;
    }
    return true;
  }
  function anyFit(cells) {
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) if (fits(cells, x, y)) return true;
    return false;
  }
  /** Какие строки и столбцы заполнятся, если поставить фигуру сюда. */
  function wouldClear(cells, gx, gy) {
    const g = B().grid.slice();
    for (const [x, y] of cells) g[(gy + y) * W + gx + x] = 1;
    const rows = [], cols = [];
    for (let i = 0; i < W; i++) {
      if (Array.from({ length: W }, (_, j) => g[i * W + j]).every(Boolean)) rows.push(i);
      if (Array.from({ length: W }, (_, j) => g[j * W + i]).every(Boolean)) cols.push(i);
    }
    return { rows, cols };
  }

  function mount(el) {
    root = el;
    if (!Array.isArray(B().grid) || B().grid.length !== W * W) newGame(true);
    el.innerHTML = `${N.head('Блоки')}
      <div class="g-stats">
        <div class="glass"><span>Очки</span><b id="bScore" class="num"></b></div>
        <div class="glass"><span>Рекорд</span><b id="bBest" class="num"></b></div>
        <div class="glass"><span>Монеты за игру</span><b id="bEarn" class="num c-green"></b></div>
      </div>
      <div class="bk-board glass" id="bBoard">${Array.from({ length: W * W }, (_, i) => `<i class="bk-c" data-i="${i}"></i>`).join('')}<div class="g-over" id="bOver" hidden></div></div>
      <div class="bk-tray" id="bTray"></div>
      <p class="g-hint" id="bHint"></p>
      <div class="play-row"><button class="btn btn-glass block" id="bNew">Новая игра</button></div>`;
    $('#bTray', el).addEventListener('pointerdown', startDrag);
    $('#bNew', el).addEventListener('click', async () => {
      if (!B().over && B().score > 0 && !(await N.confirm('Начать заново?', 'Текущая партия закончится. Монеты за неё уже у тебя.', 'Заново'))) return;
      newGame(); N.haptic('light');
    });
    N.onRules(el, `<h2>Блоки</h2>
      <p>Перетаскивай фигуры на поле 8×8. Заполнил строку или столбец целиком, и линия исчезает. Когда ни одна из фигур не помещается, игра окончена.</p>
      <ul class="rules">
        <li><b>Очки</b>: 1 за каждую клетку фигуры и 80 за каждую убранную линию. Несколько линий разом и линии несколько ходов подряд дают больше.</li>
        <li><b>Монеты</b> капают за очки сразу. Сколько стоит очко, зависит от твоего дохода в час: пока играешь, это примерно вдвое быстрее пассивного дохода.</li>
        <li>На обе мини-игры есть дневной потолок монет, после него можно играть на рекорд.</li>
        <li>Партия сохраняется: можно уйти и вернуться.</li>
      </ul>`);
    render();
  }
  function unmount() { endDrag(true); root = null; }

  function pieceHtml(p, i) {
    const cells = cellsOf(p), [w, h] = sizeOf(cells);
    const set = new Set(cells.map(([x, y]) => y * w + x));
    return `<div class="bk-piece" data-p="${i}" style="--w:${w};--h:${h};--c:${COLORS[p.c]}">${Array.from({ length: w * h }, (_, k) => `<i class="${set.has(k) ? 'on' : ''}"></i>`).join('')}</div>`;
  }
  function render() {
    if (!root) return;
    const b = B();
    $('#bScore', root).textContent = fmt(b.score);
    $('#bBest', root).textContent = fmt(b.best || 0);
    $('#bEarn', root).textContent = '+' + short(b.earned || 0);
    $('#bHint', root).textContent = N.mini.hint('blocks');
    $$('.bk-c', root).forEach((c, i) => {
      const v = b.grid[i];
      c.style.setProperty('--c', v ? COLORS[v - 1] : '');
      c.classList.toggle('on', !!v);
      c.classList.remove('ghost', 'hl', 'bad');
    });
    $('#bTray', root).innerHTML = b.pieces.map((p, i) => `<div class="bk-slot">${p ? pieceHtml(p, i) : ''}</div>`).join('');
    $$('.bk-piece', root).forEach((e) => { const p = b.pieces[+e.dataset.p]; e.classList.toggle('dead', !!p && !anyFit(cellsOf(p))); });
    const ov = $('#bOver', root);
    ov.hidden = !b.over;
    if (b.over) ov.innerHTML = `<b>Места нет</b><span>${fmt(b.score)} очков · +${short(b.earned || 0)} монет</span><button class="btn btn-primary" data-again>Ещё раз</button>`;
    const again = $('[data-again]', ov);
    if (again) again.onclick = () => { newGame(); N.haptic('light'); };
  }

  /* ---------- перетаскивание ---------- */
  function startDrag(e) {
    const el = e.target.closest('.bk-piece');
    if (!el || drag || B().over || !root) return;
    const i = +el.dataset.p, p = B().pieces[i];
    if (!p) return;
    e.preventDefault();
    const board = $('#bBoard', root).getBoundingClientRect();
    const cell = (board.width - 12) / W;              // поле с отступом 6px
    const cells = cellsOf(p), [w, h] = sizeOf(cells);
    const ghost = document.createElement('div');
    ghost.className = 'bk-piece bk-drag';
    ghost.style.cssText = `--w:${w};--h:${h};--c:${COLORS[p.c]};--cell:${cell - 3}px;--gap:3px`;
    ghost.innerHTML = el.innerHTML;
    document.body.appendChild(ghost);
    el.classList.add('lifted');
    const touch = e.pointerType !== 'mouse';
    drag = { i, p, el, ghost, cell, w, h, cells, touch, gx: null, gy: null, id: e.pointerId };
    // слушаем всё окно: палец может уйти с фигуры, а захват указателя есть не везде
    try { el.setPointerCapture(e.pointerId); } catch (err) { /* без захвата тоже работает */ }
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    onMove(e);
    N.haptic('light');
  }
  function onMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (e.cancelable) e.preventDefault();
    const { ghost, cell, w, h, touch } = drag;
    // на телефоне фигура над пальцем, чтобы её было видно
    const left = e.clientX - (w * cell) / 2, top = e.clientY - h * cell - (touch ? 56 : 12);
    ghost.style.transform = `translate(${left}px, ${top}px)`;
    const board = $('#bBoard', root).getBoundingClientRect();
    const gx = Math.round((left - board.left - 6) / cell), gy = Math.round((top - board.top - 6) / cell);
    if (gx === drag.gx && gy === drag.gy) return;
    drag.gx = gx; drag.gy = gy;
    paintGhost();
  }
  function paintGhost() {
    if (!root || !drag) return;
    const { cells, gx, gy, p } = drag;
    const cs = $$('.bk-c', root);
    cs.forEach((c) => c.classList.remove('ghost', 'hl'));
    if (!fits(cells, gx, gy)) { drag.ok = false; return; }
    drag.ok = true;
    for (const [x, y] of cells) { const c = cs[(gy + y) * W + gx + x]; c.classList.add('ghost'); c.style.setProperty('--g', COLORS[p.c]); }
    const { rows, cols } = wouldClear(cells, gx, gy);
    rows.forEach((r) => { for (let j = 0; j < W; j++) cs[r * W + j].classList.add('hl'); });
    cols.forEach((col) => { for (let j = 0; j < W; j++) cs[j * W + col].classList.add('hl'); });
  }
  function onUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    endDrag(false);
    if (d.ok) place(d.i, d.gx, d.gy);
    else { N.haptic('light'); render(); }
  }
  function onCancel() { endDrag(true); render(); }
  function endDrag() {
    if (!drag) return;
    const { el, ghost } = drag;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    ghost.remove();
    el.classList.remove('lifted');
    drag = null;
  }

  function place(i, gx, gy) {
    const b = B(), p = b.pieces[i];
    if (!p) return;
    const cells = cellsOf(p);
    if (!fits(cells, gx, gy)) return;
    for (const [x, y] of cells) b.grid[(gy + y) * W + gx + x] = p.c + 1;
    b.pieces[i] = null;
    let gained = cells.length;
    const { rows, cols } = wouldClear([], 0, 0);
    const lines = rows.length + cols.length;
    const cs = $$('.bk-c', root);
    if (lines) {
      b.combo = (b.combo || 0) + 1;
      gained += Math.round(lines * 80 * (1 + (lines - 1) * 0.5) * (1 + (b.combo - 1) * 0.25));
      const gone = new Set();
      rows.forEach((r) => { for (let j = 0; j < W; j++) gone.add(r * W + j); });
      cols.forEach((col) => { for (let j = 0; j < W; j++) gone.add(j * W + col); });
      gone.forEach((k) => { b.grid[k] = 0; cs[k].classList.add('clr'); });
      setTimeout(() => { if (root) cs.forEach((c) => c.classList.remove('clr')); }, 380);
      N.audio.win(); N.haptic(lines > 1 ? 'success' : 'medium');
      if (lines > 1 || b.combo > 1) N.toast(`${lines > 1 ? `${lines} линии разом` : 'Линия'}${b.combo > 1 ? ` · комбо ×${b.combo}` : ''} · <b>+${gained}</b>`, 'win');
    } else {
      b.combo = 0;
      N.audio.click(); N.haptic('light');
    }
    b.score += gained;
    if (b.score > (b.best || 0)) b.best = b.score;
    if (N.bp) N.bp.record('blk', b.score);
    b.earned = (b.earned || 0) + N.mini.award('blocks', gained);
    if (b.pieces.every((x) => !x)) newSet();
    if (!b.pieces.some((x) => x && anyFit(cellsOf(x)))) { b.over = true; N.audio.lose(); }
    N.save();
    // поле перерисуем после вспышки убранных линий
    setTimeout(render, lines ? 260 : 0);
  }

  N.view('blocks', { title: 'Блоки', tab: 'lobby', mount, unmount });
})();
