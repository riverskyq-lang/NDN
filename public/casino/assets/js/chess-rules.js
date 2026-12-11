/* Правила шахмат для сайта: ходы, шах и мат, пат, ничьи, запись ходов. Тот же код (между пометками «правила»)
   лежит в netlify/functions/api/chessrules.mjs — сервер проверяет им ходы онлайн-партий. Меняешь одно — поменяй другое,
   dev/apitest.mjs сравнивает их. Работает и на странице (window.NDNChess), и в воркере бота (self.NDNChess). */
(function (root) {
  'use strict';
  // --- правила: начало (этот кусок одинаковый в public/casino/assets/js/chess-rules.js и netlify/functions/api/chessrules.mjs) ---
  // Доска — массив из 64 клеток: 0 = a1, 7 = h1, 56 = a8. Фигуры — буквы FEN: белые заглавные (PNBRQK), чёрные строчные, '.' — пусто.
  // Позиция: { b: доска, t: 'w' | 'b' (чей ход), c: права рокировки 'KQkq', ep: клетка взятия на проходе или -1, h: полуходы без взятий и ходов пешкой, n: номер хода }.
  // Ход: { f: откуда, t: куда, p: фигура превращения (q r b n) или нет, x: '' | 'c' взятие | 'd' пешка на два | 'e' на проходе | 'k' короткая | 'q' длинная рокировка }.
  const FILES = 'abcdefgh';
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const KN = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
  const KG = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  const ORTH = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  const colorOf = (p) => (p === '.' ? '' : p < 'a' ? 'w' : 'b');
  const sqName = (i) => FILES[i & 7] + ((i >> 3) + 1);
  const sqIndex = (s) => FILES.indexOf(s[0]) + (s.charCodeAt(1) - 49) * 8;
  const at = (f, r) => (f >= 0 && f < 8 && r >= 0 && r < 8 ? r * 8 + f : -1);
  const other = (c) => (c === 'w' ? 'b' : 'w');

  function fromFen(fen) {
    const [pos, t, c, ep, h, n] = String(fen || START).trim().split(/\s+/);
    const b = new Array(64).fill('.');
    const rows = pos.split('/');
    for (let r = 0; r < 8; r++) {
      let f = 0;
      for (const ch of rows[r] || '') {
        if (ch >= '1' && ch <= '8') f += +ch;
        else { b[(7 - r) * 8 + f] = ch; f++; }
      }
    }
    return { b, t: t === 'b' ? 'b' : 'w', c: c && c !== '-' ? c : '', ep: ep && ep !== '-' ? sqIndex(ep) : -1, h: +h || 0, n: +n || 1 };
  }

  function toFen(st) {
    const rows = [];
    for (let r = 7; r >= 0; r--) {
      let row = '', empty = 0;
      for (let f = 0; f < 8; f++) {
        const p = st.b[r * 8 + f];
        if (p === '.') empty++;
        else { if (empty) row += empty; empty = 0; row += p; }
      }
      rows.push(row + (empty || ''));
    }
    return `${rows.join('/')} ${st.t} ${st.c || '-'} ${st.ep >= 0 ? sqName(st.ep) : '-'} ${st.h} ${st.n}`;
  }

  // клетка sq бьётся фигурами цвета by
  function attacked(b, sq, by) {
    const f = sq & 7, r = sq >> 3, w = by === 'w';
    const pr = w ? r - 1 : r + 1;
    for (const df of [-1, 1]) { const i = at(f + df, pr); if (i >= 0 && b[i] === (w ? 'P' : 'p')) return true; }
    for (const [df, dr] of KN) { const i = at(f + df, r + dr); if (i >= 0 && b[i] === (w ? 'N' : 'n')) return true; }
    for (const [df, dr] of KG) { const i = at(f + df, r + dr); if (i >= 0 && b[i] === (w ? 'K' : 'k')) return true; }
    const slide = (dirs, a, q) => {
      for (const [df, dr] of dirs) {
        let x = f + df, y = r + dr;
        while (x >= 0 && x < 8 && y >= 0 && y < 8) {
          const p = b[y * 8 + x];
          if (p !== '.') { if (p === a || p === q) return true; break; }
          x += df; y += dr;
        }
      }
      return false;
    };
    return slide(DIAG, w ? 'B' : 'b', w ? 'Q' : 'q') || slide(ORTH, w ? 'R' : 'r', w ? 'Q' : 'q');
  }

  function inCheck(st, c = st.t) {
    const k = st.b.indexOf(c === 'w' ? 'K' : 'k');
    return k >= 0 && attacked(st.b, k, other(c));
  }

  function pseudo(st) {
    const { b, t } = st, opp = other(t), out = [];
    const add = (f, to, x, promo) => {
      if (promo) for (const p of 'qrbn') out.push({ f, t: to, p, x });
      else out.push({ f, t: to, x });
    };
    for (let i = 0; i < 64; i++) {
      const p = b[i];
      if (p === '.' || colorOf(p) !== t) continue;
      const f = i & 7, r = i >> 3, k = p.toLowerCase();
      if (k === 'p') {
        const dir = t === 'w' ? 1 : -1, start = t === 'w' ? 1 : 6, last = t === 'w' ? 7 : 0;
        const one = at(f, r + dir);
        if (one >= 0 && b[one] === '.') {
          add(i, one, '', (one >> 3) === last);
          const two = at(f, r + 2 * dir);
          if (r === start && b[two] === '.') add(i, two, 'd');
        }
        for (const df of [-1, 1]) {
          const to = at(f + df, r + dir);
          if (to < 0) continue;
          if (b[to] !== '.' && colorOf(b[to]) === opp) add(i, to, 'c', (to >> 3) === last);
          else if (to === st.ep && b[to] === '.') add(i, to, 'e');
        }
      } else if (k === 'n' || k === 'k') {
        for (const [df, dr] of k === 'n' ? KN : KG) {
          const to = at(f + df, r + dr);
          if (to < 0) continue;
          if (b[to] === '.') add(i, to, '');
          else if (colorOf(b[to]) === opp) add(i, to, 'c');
        }
        if (k === 'k') {
          const base = t === 'w' ? 0 : 56, K = t === 'w' ? 'K' : 'k', Q = t === 'w' ? 'Q' : 'q', R = t === 'w' ? 'R' : 'r';
          if (i === base + 4 && (st.c.includes(K) || st.c.includes(Q)) && !attacked(b, i, opp)) {
            if (st.c.includes(K) && b[base + 5] === '.' && b[base + 6] === '.' && b[base + 7] === R &&
              !attacked(b, base + 5, opp) && !attacked(b, base + 6, opp)) add(i, base + 6, 'k');
            if (st.c.includes(Q) && b[base + 3] === '.' && b[base + 2] === '.' && b[base + 1] === '.' && b[base] === R &&
              !attacked(b, base + 3, opp) && !attacked(b, base + 2, opp)) add(i, base + 2, 'q');
          }
        }
      } else {
        const dirs = k === 'b' ? DIAG : k === 'r' ? ORTH : DIAG.concat(ORTH);
        for (const [df, dr] of dirs) {
          let x = f + df, y = r + dr;
          while (x >= 0 && x < 8 && y >= 0 && y < 8) {
            const to = y * 8 + x;
            if (b[to] === '.') add(i, to, '');
            else { if (colorOf(b[to]) === opp) add(i, to, 'c'); break; }
            x += df; y += dr;
          }
        }
      }
    }
    return out;
  }

  function play(st, m) {
    const b = st.b.slice(), t = st.t, p = b[m.f];
    const cap = b[m.t] !== '.' || m.x === 'e';
    b[m.t] = m.p ? (t === 'w' ? m.p.toUpperCase() : m.p) : p;
    b[m.f] = '.';
    if (m.x === 'e') b[m.t + (t === 'w' ? -8 : 8)] = '.';
    if (m.x === 'k') { b[m.t - 1] = b[m.t + 1]; b[m.t + 1] = '.'; }
    if (m.x === 'q') { b[m.t + 1] = b[m.t - 2]; b[m.t - 2] = '.'; }
    let c = st.c;
    if (p === 'K') c = c.replace(/[KQ]/g, '');
    if (p === 'k') c = c.replace(/[kq]/g, '');
    for (const [sq, ch] of [[0, 'Q'], [7, 'K'], [56, 'q'], [63, 'k']]) if (m.f === sq || m.t === sq) c = c.replace(ch, '');
    return { b, t: other(t), c, ep: m.x === 'd' ? (m.f + m.t) / 2 : -1, h: p === 'P' || p === 'p' || cap ? 0 : st.h + 1, n: st.n + (t === 'b' ? 1 : 0) };
  }

  const legal = (st) => pseudo(st).filter((m) => !inCheck(play(st, m), st.t));
  const uci = (m) => sqName(m.f) + sqName(m.t) + (m.p || '');
  const find = (st, s) => legal(st).find((m) => uci(m) === String(s).toLowerCase()) || null;
  // ключ позиции для троекратного повторения (взятие на проходе учитываем, только если оно реально возможно)
  function posKey(st) {
    const ep = st.ep >= 0 && legal(st).some((m) => m.x === 'e') ? sqName(st.ep) : '-';
    return toFen(st).split(' ').slice(0, 3).join(' ') + ' ' + ep;
  }

  function insufficient(b) {
    const rest = b.filter((p) => p !== '.' && p !== 'K' && p !== 'k');
    if (!rest.length) return true;
    if (rest.length === 1 && 'NnBb'.includes(rest[0])) return true;
    if (rest.every((p) => p === 'B' || p === 'b')) {
      const shades = new Set();
      b.forEach((p, i) => { if (p === 'B' || p === 'b') shades.add(((i & 7) + (i >> 3)) % 2); });
      return shades.size === 1;
    }
    return false;
  }

  // '' — игра идёт; mate, stalemate, fifty (50 ходов), material (не хватает фигур), repeat (троекратное повторение)
  function status(st, keys) {
    if (!legal(st).length) return inCheck(st) ? 'mate' : 'stalemate';
    if (st.h >= 100) return 'fifty';
    if (insufficient(st.b)) return 'material';
    if (keys && keys.length) {
      const k = keys[keys.length - 1];
      if (keys.filter((x) => x === k).length >= 3) return 'repeat';
    }
    return '';
  }

  function san(st, m) {
    const piece = st.b[m.f].toUpperCase();
    let s;
    if (m.x === 'k') s = 'O-O';
    else if (m.x === 'q') s = 'O-O-O';
    else {
      const cap = st.b[m.t] !== '.' || m.x === 'e';
      if (piece === 'P') s = (cap ? FILES[m.f & 7] + 'x' : '') + sqName(m.t) + (m.p ? '=' + m.p.toUpperCase() : '');
      else {
        const rivals = legal(st).filter((o) => o.t === m.t && o.f !== m.f && st.b[o.f] === st.b[m.f]);
        let dis = '';
        if (rivals.length) {
          const sameFile = rivals.some((o) => (o.f & 7) === (m.f & 7));
          const sameRank = rivals.some((o) => (o.f >> 3) === (m.f >> 3));
          dis = !sameFile ? FILES[m.f & 7] : !sameRank ? String((m.f >> 3) + 1) : sqName(m.f);
        }
        s = piece + dis + (cap ? 'x' : '') + sqName(m.t);
      }
    }
    const n = play(st, m);
    if (inCheck(n)) s += legal(n).length ? '+' : '#';
    return s;
  }

  // разыграть список ходов от начальной позиции; бросает ошибку на первом недопустимом ходе
  function replay(moves, fen = START) {
    let st = fromFen(fen);
    const keys = [posKey(st)], sans = [], list = [];
    for (const u of moves) {
      const m = find(st, u);
      if (!m) throw new Error('bad move ' + u);
      sans.push(san(st, m));
      list.push(m);
      st = play(st, m);
      keys.push(posKey(st));
    }
    return { st, keys, sans, list };
  }

  function perft(st, depth) {
    if (!depth) return 1;
    let n = 0;
    for (const m of legal(st)) n += depth === 1 ? 1 : perft(play(st, m), depth - 1);
    return n;
  }
  // --- правила: конец ---

  root.NDNChess = { START, FILES, fromFen, toFen, colorOf, sqName, sqIndex, attacked, inCheck, legal, play, uci, find, posKey, status, san, replay, perft };
})(typeof self !== 'undefined' ? self : this);
