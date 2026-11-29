// Тестовые аккаунты, комментарии и предложения для локального стенда. Пароль у всех: secret1
const PORT = +process.argv[2] || 8899;
const B = `http://localhost:${PORT}/api/`;
const call = async (m, p, body, t) => (await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', ...(t ? { authorization: 'Bearer ' + t } : {}) }, body: body ? JSON.stringify(body) : undefined })).json();
const tokens = {};
for (const [n, bal] of [['riverskyq', 165375], ['vitaincc', 127132], ['kalivan_r', 40439], ['артур', 34492]]) {
  const save = { balance: bal, createdAt: Date.now() - 60 * 864e5, stats: { bets: 50, wagered: 9000, won: 12000, bestWin: 3000, bestMult: 12, byGame: { slots: { n: 50, w: 9000, p: 12000 } } }, tapper: { taps: 900, earned: 90000, cards: {} } };
  tokens[n] = (await call('POST', 'register', { username: n, password: 'secret1', save })).token;
}
await call('POST', 'comments', { text: 'Жанна топ' }, tokens.kalivan_r);
await call('POST', 'comments', { text: 'Всем привет из НДН' }, tokens.vitaincc);
await call('POST', 'suggestions', { text: 'Добавьте рулетку в казино' }, tokens['артур']);
console.log('Готово. Войти можно под riverskyq / vitaincc / kalivan_r / артур, пароль secret1.');
console.log('Токены (для localStorage ndn.auth.v1):', JSON.stringify(tokens));
