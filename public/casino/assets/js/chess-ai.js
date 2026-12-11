/* Бот для шахмат: думает в фоновом потоке (Web Worker), чтобы страница не подвисала.
   Перебор с альфа-бета отсечением, разбор взятий в конце ветки, таблицы позиций фигур.
   Уровни: easy — «Котёнок» (смотрит на ход вперёд и часто ошибается), mid — «Кот», hard — «Хината».
   Сообщение: { id, fen, level, history } (history — ключи прошлых позиций, чтобы не ходить по кругу) → ответ { id, move: 'e2e4' | null }. */
importScripts('chess-rules.js');
const C = self.NDNChess;

const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
// таблицы позиций с точки зрения белых, первая строка — восьмая горизонталь
const PST = {
  p: [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5,
    0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0],
  n: [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30,
    -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50],
  b: [-20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10,
    -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20],
  r: [0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0],
  q: [-20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5,
    0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20],
  k: [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30,
    -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20],
  ke: [-50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30,
    -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30, -50],
};
const LEVEL = {
  easy: { depth: 1, ms: 300, margin: 150, blunder: 0.3 },
  mid: { depth: 3, ms: 900, margin: 30, blunder: 0 },
  hard: { depth: 7, ms: 1600, margin: 0, blunder: 0 },
};
const MATE = 100000;

function evaluate(st) {
  const b = st.b;
  let mat = 0;
  for (const p of b) if (p !== '.' && p !== 'p' && p !== 'P' && p !== 'k' && p !== 'K') mat += VAL[p.toLowerCase()];
  const endgame = mat <= 1600;
  let s = 0;
  for (let i = 0; i < 64; i++) {
    const p = b[i];
    if (p === '.') continue;
    const k = p.toLowerCase(), w = p !== k;
    const idx = w ? (7 - (i >> 3)) * 8 + (i & 7) : (i >> 3) * 8 + (i & 7);
    const v = VAL[k] + PST[k === 'k' && endgame ? 'ke' : k][idx];
    s += w ? v : -v;
  }
  if (endgame && Math.abs(s) > 250) {
    const wk = b.indexOf('K'), bk = b.indexOf('k');
    if (wk >= 0 && bk >= 0) {
      const lose = s > 0 ? bk : wk, win = s > 0 ? wk : bk;
      const edge = Math.max(3 - (lose & 7), (lose & 7) - 4) + Math.max(3 - (lose >> 3), (lose >> 3) - 4);
      const near = 14 - Math.abs((lose & 7) - (win & 7)) - Math.abs((lose >> 3) - (win >> 3));
      const bonus = edge * 12 + near * 5;
      s += s > 0 ? bonus : -bonus;
    }
  }
  return st.t === 'w' ? s : -s;
}

let deadline = 0, nodes = 0, stop = false;
const order = (st, moves) => {
  const score = (m) => {
    let v = 0;
    const victim = st.b[m.t];
    if (victim !== '.') v += 10 * VAL[victim.toLowerCase()] - VAL[st.b[m.f].toLowerCase()] / 10 + 1000;
    if (m.x === 'e') v += 1000;
    if (m.p) v += VAL[m.p] + 900;
    return v;
  };
  return moves.map((m) => [score(m), m]).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
};

function quiesce(st, alpha, beta, qd) {
  if ((++nodes & 1023) === 0 && Date.now() > deadline) stop = true;
  if (stop) return 0;
  const stand = evaluate(st);
  if (stand >= beta) return beta;
  if (alpha < stand) alpha = stand;
  if (qd <= 0) return alpha;
  const caps = order(st, C.legal(st).filter((m) => m.x === 'c' || m.x === 'e' || m.p));
  for (const m of caps) {
    const v = -quiesce(C.play(st, m), -beta, -alpha, qd - 1);
    if (stop) return 0;
    if (v >= beta) return beta;
    if (v > alpha) alpha = v;
  }
  return alpha;
}

function search(st, depth, alpha, beta, ply) {
  if ((++nodes & 1023) === 0 && Date.now() > deadline) stop = true;
  if (stop) return 0;
  const moves = C.legal(st);
  if (!moves.length) return C.inCheck(st) ? -MATE + ply : 0;
  if (st.h >= 100) return 0;
  if (depth <= 0) return quiesce(st, alpha, beta, 6);
  for (const m of order(st, moves)) {
    const v = -search(C.play(st, m), depth - 1, -beta, -alpha, ply + 1);
    if (stop) return 0;
    if (v >= beta) return beta;
    if (v > alpha) alpha = v;
  }
  return alpha;
}

function think(fen, level, history) {
  const L = LEVEL[level] || LEVEL.mid;
  const st = C.fromFen(fen);
  const moves = C.legal(st);
  if (!moves.length) return null;
  if (moves.length === 1) return C.uci(moves[0]);
  if (L.blunder && Math.random() < L.blunder) return C.uci(moves[Math.floor(Math.random() * moves.length)]);
  deadline = Date.now() + L.ms; nodes = 0; stop = false;
  // уже встречавшиеся позиции: когда бот впереди, повтор для него — потеря победы
  const seen = new Set(history || []);
  const ahead = evaluate(st) > 150;
  let ranked = order(st, moves).map((m) => ({ m, v: 0, ok: true }));
  let done = null;
  for (let d = 1; d <= L.depth; d++) {
    const res = [];
    let alpha = -MATE * 2;
    for (const r of ranked) {
      const child = C.play(st, r.m);
      let v = -search(child, d - 1, -MATE * 2, -(alpha - L.margin), 1);
      if (stop) break;
      if (ahead && seen.has(C.posKey(child))) v -= 120;
      // хуже лучшего больше чем на margin — оценка неточная (только граница), такой ход не выбираем
      res.push({ m: r.m, v, ok: v > alpha - L.margin });
      if (v > alpha) alpha = v;
    }
    if (stop) break;
    ranked = res.sort((a, b) => b.v - a.v);
    done = ranked;
    if (Math.abs(ranked[0].v) > MATE - 100) break; // нашли мат
    if (Date.now() > deadline) break;
  }
  if (!done) return C.uci(ranked[0].m);
  // слабые уровни выбирают случайно среди ходов, почти равных лучшему; сильный — среди равных
  const best = done[0].v;
  const pool = done.filter((r) => r.ok && r.v >= best - L.margin);
  return C.uci(pool[Math.floor(Math.random() * pool.length)].m);
}
self.onmessage = (e) => {
  const { id, fen, level, history } = e.data || {};
  let move = null;
  try { move = think(fen, level, history); } catch (err) { move = null; }
  self.postMessage({ id, move });
};
