/*
 * Шахматы на двоих за онлайн-столом (rooms.mjs, game: 'chess'). Ходы проверяет сервер правилами из chessrules.mjs.
 * Состояние партии в room.g: { white, black, moves: ['e2e4', …], fen, keys: [ключи позиций для повтора], result, draw, at }.
 * Ставка (room.settings.bet, можно 0) — с каждого; победитель забирает обе, при ничьей каждому возвращается своя.
 * Часов нет. Кто пропал посреди партии дольше CHESS_AWAY, тот проиграл; уйти из-за стола посреди партии = сдаться.
 */
import { randomInt } from 'node:crypto';
import { ApiError } from './lib.mjs';
import { ledger, log } from './games.mjs';
import { Chess } from './chessrules.mjs';

export const CHESS_AWAY = 3 * 60e3;
const now = () => Date.now();
const nameOf = (room, pid) => (room.players.find((p) => p.id === pid) || {}).name || 'Игрок';
const WHY = { mate: 'мат', stalemate: 'пат', fifty: '50 ходов без взятий', material: 'мало фигур для мата', repeat: 'троекратное повторение', resign: 'сдался', away: 'пропал', agreed: 'по согласию' };

export function chessStart(room) {
  const ids = room.players.filter((p) => !p.bot).map((p) => p.id);
  if (ids.length !== 2) throw new ApiError('need_players');
  const prev = room.g;
  // реванш с теми же игроками: цвета меняются, иначе белые — случайно
  const white = prev && prev.black && ids.includes(prev.black) && ids.includes(prev.white) ? prev.black : ids[randomInt(2)];
  const black = ids.find((id) => id !== white);
  const st = Chess.fromFen(Chess.START);
  room.round++;
  room.phase = 'playing';
  room.g = { white, black, moves: [], fen: Chess.START, keys: [Chess.posKey(st)], result: null, draw: null, at: now() };
  const bet = room.settings.bet || 0;
  ledger(room, white, room.round, { stake: bet });
  ledger(room, black, room.round, { stake: bet });
  log(room, `Партия началась. Белыми играет ${nameOf(room, white)}`);
}

function finish(room, winner, why) {
  const g = room.g;
  g.result = { winner, why };
  g.draw = null;
  room.phase = 'done';
  const bet = room.settings.bet || 0;
  for (const id of [g.white, g.black]) ledger(room, id, room.round, { payout: !winner ? bet : id === winner ? bet * 2 : 0 });
  log(room, winner ? `Победа: ${nameOf(room, winner)} (${WHY[why] || why})` : `Ничья: ${WHY[why] || why}`);
}

export function chessAct(room, pid, a) {
  const g = room.g;
  if (room.phase !== 'playing' || !g) throw new ApiError('not_now');
  if (pid !== g.white && pid !== g.black) throw new ApiError('not_in_game');
  const color = pid === g.white ? 'w' : 'b';
  const opp = pid === g.white ? g.black : g.white;
  if (a.type === 'move') {
    const st = Chess.fromFen(g.fen);
    if (st.t !== color) throw new ApiError('not_your_turn');
    const m = Chess.find(st, String(a.m || '').slice(0, 5));
    if (!m) throw new ApiError('bad_move');
    const ns = Chess.play(st, m);
    g.moves.push(Chess.uci(m));
    g.fen = Chess.toFen(ns);
    g.keys.push(Chess.posKey(ns));
    if (g.keys.length > 400) g.keys.splice(0, g.keys.length - 400);
    if (g.draw && g.draw !== pid) g.draw = null; // ход вместо ответа на предложение ничьей — отказ
    g.at = now();
    const s = Chess.status(ns, g.keys);
    if (s === 'mate') finish(room, pid, 'mate');
    else if (s) finish(room, null, s);
    return;
  }
  if (a.type === 'resign') return finish(room, opp, 'resign');
  if (a.type === 'draw_offer') {
    if (g.draw === opp) return finish(room, null, 'agreed');
    g.draw = pid;
    log(room, `${nameOf(room, pid)} предлагает ничью`);
    return;
  }
  if (a.type === 'draw_accept') {
    if (g.draw !== opp) throw new ApiError('not_now');
    return finish(room, null, 'agreed');
  }
  if (a.type === 'draw_decline') {
    if (g.draw !== opp) throw new ApiError('not_now');
    g.draw = null;
    log(room, `${nameOf(room, pid)} отказывается от ничьей`);
    return;
  }
  throw new ApiError('bad_action');
}

// пропавший посреди партии игрок проигрывает
export function chessTick(room) {
  if (room.phase !== 'playing' || !room.g) return false;
  const g = room.g, t = now();
  for (const id of [g.white, g.black]) {
    const p = room.players.find((x) => x.id === id);
    if (!p || t - (p.seen || 0) > CHESS_AWAY) {
      finish(room, id === g.white ? g.black : g.white, 'away');
      return true;
    }
  }
  return false;
}

export function chessView(room) {
  const g = room.g;
  if (!g) return null;
  return { white: g.white, black: g.black, moves: g.moves, fen: g.fen, result: g.result, draw: g.draw };
}
