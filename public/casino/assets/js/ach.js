/* Достижения: 51 штука с наградами монетами, за некоторые — вещь для котэка (за шахматное «Я котик, а ты?» — только 10 НДН коинов).
   Ещё 37 — за новеллу (/novella/):
   их получают в новелле, сюда они приходят из localStorage `ndn.novella.v2`, награда — только 10 НДН коинов от сервера.
   Получаются один раз и хранятся в сохранении (S.ach = { id: когда }), поэтому едут в облако вместе с прогрессом
   и видны другим игрокам в статистике. */
(() => {
  'use strict';
  const N = NDN, S = N.S;
  const { $, $$, fmt, short, coin, ic, esc } = N;

  if (!S.ach || typeof S.ach !== 'object') S.ach = {};
  const TR = S.track;
  if (!TR.flags || typeof TR.flags !== 'object') TR.flags = {};
  const F = TR.flags;

  const GAMES = ['slots', 'crash', 'mines', 'plinko', 'dice', 'bj', 'durak'];
  // новелла пишет полученные достижения в ndn.novella.v2 → { ach: { id: когда } }; раздел виден, только если новеллу открывали
  const novel = () => { try { return (JSON.parse(localStorage.getItem('ndn.novella.v2')) || {}).ach || {}; } catch (e) { return {}; } };
  const NOVEL_OPEN = (() => { try { return !!localStorage.getItem('ndn.novella.v2'); } catch (e) { return false; } })();
  const ndnIc = (cls = '') => `<svg class="coin ndn ${cls}" aria-hidden="true"><use href="#i-ndn"/></svg>`;
  const lore = () => { try { return JSON.parse(localStorage.getItem('ndn.lore.v1')) || {}; } catch (e) { return {}; } };
  const social = () => (N.account && N.account.social) || null;
  const T = () => S.tapper;
  const K = () => S.kotek;
  const lvl = () => N.tapper.levelIndex() + 1;
  const done = () => Object.keys(S.ach).filter((id) => LIST.some((a) => a.id === id)).length;

  // p — прогресс [сейчас, цель]; ok — выполнено. g — раздел; r — награда; item — вещь котэка
  const LIST = [
    // казино
    { id: 'first_bet', g: 'Казино', n: 'Первая ставка', d: 'Сделать первую ставку', r: 1e3, p: () => [S.stats.bets, 1] },
    { id: 'bets_100', g: 'Казино', n: 'Завсегдатай', d: 'Сделать 100 ставок', r: 1e4, p: () => [S.stats.bets, 100] },
    { id: 'bets_1000', g: 'Казино', n: 'Живу в казино', d: 'Сделать 1 000 ставок', r: 1e5, p: () => [S.stats.bets, 1000] },
    { id: 'bets_10000', g: 'Казино', n: 'Это уже работа', d: 'Сделать 10 000 ставок', r: 1e6, p: () => [S.stats.bets, 10000] },
    { id: 'mult_10', g: 'Казино', n: 'Занос', d: 'Выиграть с множителем ×10', r: 5e3, ok: () => S.stats.bestMult >= 10 },
    { id: 'mult_100', g: 'Казино', n: 'Занос века', d: 'Выиграть с множителем ×100', r: 1e5, ok: () => S.stats.bestMult >= 100 },
    { id: 'mult_1000', g: 'Казино', n: 'Нереальный занос', d: 'Выиграть с множителем ×1000', r: 2e6, ok: () => S.stats.bestMult >= 1000 },
    { id: 'win_1m', g: 'Казино', n: 'Миллион за раз', d: 'Выиграть 1 000 000 за одну ставку', r: 25e4, p: () => [S.stats.bestWin, 1e6] },
    { id: 'wager_1b', g: 'Казино', n: 'Хайроллер', d: 'Поставить в сумме 1 млрд', r: 5e6, p: () => [S.stats.wagered, 1e9] },
    { id: 'streak_w5', g: 'Казино', n: 'Полоса везения', d: 'Выиграть 5 раз подряд', r: 5e4, ok: () => F.w5 },
    { id: 'streak_l10', g: 'Казино', n: 'Казино всегда в плюсе', d: 'Проиграть 10 раз подряд', r: 25e3, ok: () => F.l10 },
    { id: 'all_games', g: 'Казино', n: 'Попробовал всё', d: 'Сыграть во все 7 игр', r: 5e4, p: () => [GAMES.filter((g) => (S.stats.byGame[g] || {}).n > 0).length, 7] },
    // игры
    { id: 'slots_jack', g: 'Игры', n: 'Джекпот', d: 'Собрать в слотах линию из фото', r: 5e5, ok: () => F.jack },
    { id: 'crash_50', g: 'Игры', n: 'Не слез', d: 'Забрать в краше ×50 и больше', r: 15e4, ok: () => F.crash50 },
    { id: 'mines_20', g: 'Игры', n: 'Сапёр', d: 'Забрать в минёре ×20 и больше', r: 1e5, ok: () => F.mines20 },
    { id: 'plinko_100', g: 'Игры', n: 'В самую лунку', d: 'Поймать в плинко ×100 и больше', r: 2e5, ok: () => F.plinko100 },
    { id: 'dice_20', g: 'Игры', n: 'Против шансов', d: 'Выиграть в дайсе с шансом 5% и меньше', r: 5e4, ok: () => F.dice20 },
    { id: 'durak_win', g: 'Игры', n: 'Не дурак', d: 'Выиграть партию в дурака на ставку', r: 1e5, ok: () => F.durak },
    { id: 'bj_win', g: 'Игры', n: 'Очко', d: 'Выиграть у дилера в блэкджек', r: 25e3, ok: () => F.bj },
    // шахматы: любая первая победа, с котом или онлайн (флаг ставит chess.js). Монет казино нет, только 10 НДН коинов
    { id: 'chess_win', g: 'Игры', n: 'Я котик, а ты?', d: 'Выиграть партию в шахматы', r: 0, ndn: true, secret: true, ok: () => F.chess },
    // баланс
    { id: 'bal_1m', g: 'Баланс', n: 'Миллионер', d: 'Накопить 1 000 000', r: 5e4, p: () => [S.balance, 1e6] },
    { id: 'bal_1b', g: 'Баланс', n: 'Миллиардер', d: 'Накопить 1 млрд', r: 5e6, p: () => [S.balance, 1e9] },
    { id: 'broke', g: 'Баланс', n: 'На нуле', d: 'Проиграть всё до последней монеты', r: 1e3, ok: () => S.balance < N.MIN_BET && S.stats.bets > 0 },
    // тапалка
    { id: 'taps_1k', g: 'Тапалка', n: 'Разминка пальцев', d: 'Сделать 1 000 тапов', r: 5e3, p: () => [T().taps, 1000] },
    { id: 'taps_100k', g: 'Тапалка', n: 'Стальной палец', d: 'Сделать 100 000 тапов', r: 3e5, p: () => [T().taps, 1e5] },
    { id: 'taps_1m', g: 'Тапалка', n: 'Палец-легенда', d: 'Сделать 1 000 000 тапов', r: 5e6, p: () => [T().taps, 1e6] },
    { id: 'rate_100k', g: 'Тапалка', n: 'Бизнес пошёл', d: 'Доход 100 000 в час', r: 2e5, p: () => [N.tapper.baseRate(), 1e5] },
    { id: 'rate_10m', g: 'Тапалка', n: 'Франшиза', d: 'Доход 10 млн в час', r: 2e7, p: () => [N.tapper.baseRate(), 1e7] },
    { id: 'cards_all', g: 'Тапалка', n: 'Полный набор', d: 'Купить все 10 карточек дохода', r: 5e5, p: () => [N.tapper.CARDS.filter((c) => T().cards[c.id] > 0).length, 10] },
    { id: 'turbo_10', g: 'Тапалка', n: 'Турбо-нью', d: 'Включить турбо 10 раз', r: 3e4, p: () => [TR.turbo || 0, 10] },
    // уровни
    { id: 'lvl_5', g: 'Уровни', n: 'Зелёные записки', d: 'Дойти до 5 уровня', r: 1e4, p: () => [lvl(), 5] },
    { id: 'lvl_15', g: 'Уровни', n: 'Синяя гитара', d: 'Дойти до 15 уровня', r: 1e5, p: () => [lvl(), 15] },
    { id: 'lvl_25', g: 'Уровни', n: 'Серые вансы', d: 'Дойти до 25 уровня', r: 2e6, p: () => [lvl(), 25] },
    { id: 'stryk', g: 'Уровни', n: 'Стрыкало', d: 'Найти пасхальный уровень', r: 1e7, item: 'strykhat', secret: true, ok: () => S.eggs.stryk },
    { id: 'lvl_45', g: 'Уровни', n: 'Не тру фан', d: 'Дойти до 45 уровня', r: 1e9, p: () => [lvl(), 45] },
    { id: 'lvl_50', g: 'Уровни', n: 'Олд', d: 'Дойти до 50 уровня', r: 5e9, p: () => [lvl(), 50] },
    // котэк
    { id: 'kt_feed', g: 'Котэк', n: 'Покорми Хинату', d: 'Купить котэку корм', r: 1e4, p: () => [K().feeds || 0, 1] },
    { id: 'kt_10', g: 'Котэк', n: 'Котэк растёт', d: 'Прокачать котэка до 10 уровня', r: 5e5, p: () => [K().lvl, 10] },
    { id: 'kt_50', g: 'Котэк', n: 'Взрослая Хината', d: 'Прокачать котэка до 50 уровня', r: 5e7, p: () => [K().lvl, 50] },
    { id: 'kt_100', g: 'Котэк', n: 'Хината-легенда', d: 'Прокачать котэка до 100 уровня', r: 1e10, p: () => [K().lvl, 100] },
    { id: 'kt_outfit', g: 'Котэк', n: 'Модница', d: 'Надеть на котэка окрас и одежду', r: 1e6, p: () => [N.inv ? Object.keys(N.inv.worn()).length : 0, 2] },
    { id: 'kt_pet', g: 'Котэк', n: 'Мур-мур', d: 'Погладить котэка 100 раз', r: 2e4, p: () => [K().pets || 0, 100] },
    { id: 'kt_week', g: 'Котэк', n: 'Ни дня без корма', d: '7 дней подряд заходить к сытому котэку', r: 2e6, p: () => [TR.fedStreak || 0, 7] },
    // хаб и лор
    { id: 'hub_comment', g: 'Хаб и лор', n: 'Есть мнение', d: 'Оставить мнение в хабе', r: 5e4, p: () => [(social() || {}).comments || 0, 1] },
    { id: 'hub_likes', g: 'Хаб и лор', n: 'Народное мнение', d: 'Собрать 10 лайков на своих мнениях', r: 5e5, p: () => [(social() || {}).likes || 0, 10] },
    { id: 'hub_like', g: 'Хаб и лор', n: 'Сердечко', d: 'Лайкнуть чужое мнение в хабе', r: 1e4, p: () => [(social() || {}).given || 0, 1] },
    { id: 'lore_books', g: 'Хаб и лор', n: 'Летописец', d: 'Раскрыть все книги в лоре', r: 2e5, item: 'parchment', p: () => { const l = lore(); return [(l.b || []).length, (l.n && l.n.b) || 9]; } },
    { id: 'lore_people', g: 'Хаб и лор', n: 'Знаю всех', d: 'Открыть всех людей в лоре', r: 2e5, item: 'oldmerch', p: () => { const l = lore(); return [(l.p || []).length, (l.n && l.n.p) || 32]; } },
    // аккаунт
    { id: 'account', g: 'Аккаунт', n: 'Свой человек', d: 'Создать аккаунт', r: 2e4, ok: () => !!(N.account && N.account.user) },
    { id: 'top10', g: 'Аккаунт', n: 'В десятке', d: 'Попасть в топ-10 рейтинга, где больше 10 игроков', r: 1e6, ok: () => F.top10 },
    { id: 'ach_25', g: 'Аккаунт', n: 'Тру фан', d: 'Получить 25 достижений', r: 1e6, item: 'badge', p: () => [done(), 25] },
  ];
  // новелла: те же id и названия, что ACH в dev/novella/template.html. Монет казино не дают (r: 0), только 10 НДН коинов.
  const NOVEL = [
    ['nv_knee', 'Так начинали многие', 'Получить концовку «Колено»'],
    ['nv_kick', 'За дверью', 'Получить концовку «Кик»'],
    ['nv_vlad_ok', 'Повесили, но позвали', 'Концовка «Мирный житель»'],
    ['nv_vlad', 'Это не я', 'Концовка «Дон»'],
    ['nv_vita_ok', 'Здороваются первыми', 'Концовка «Свой человек»'],
    ['nv_vita', 'Модерка', 'Концовка «Модерка»'],
    ['nv_polina_ok', 'Кружок для истории', 'Концовка «Кружок для истории»'],
    ['nv_polina', 'Вардан ответил', 'Концовка «Вардан ответил»'],
    ['nv_ds_ok', 'Холостяк', 'Концовка «Холостяк»'],
    ['nv_ds', 'Парень молодой', 'Концовка «Парень молодой»'],
    ['nv_old', 'Настоящий олд', 'Секретная концовка', 1],
    ['nv_all_end', 'Все пути', 'Собрать все 11 концовок'],
    ['nv_lore_found', 'Завет', 'Узнать, почему чат «не для нью»'],
    ['nv_lore_ban', 'Разбаньте Виталию', 'Узнать, за что забанили Виталию'],
    ['nv_lore_vardan', 'Кто такой Вардан', 'Спросить про Вардана'],
    ['nv_lore_kap', 'Даниил, не Данила', 'Узнать имя Капчука'],
    ['nv_lore_album', 'Муфыка кофки бильяфт', 'Узнать историю альбома'],
    ['nv_lore_ds', 'Вторая жизнь', 'Узнать, почему все сидят в дс'],
    ['nv_lore_all', 'Ходячий лор', 'Расспросить про все шесть тем'],
    ['nv_ban_full', 'История с Пановым', 'Услышать от Виталии всю историю бана'],
    ['nv_srach', 'Великий срач', 'Узнать, что было 22 октября'],
    ['nv_fest', 'Реди фест', 'Услышать, как Полина передала плакат'],
    ['nv_bojtes', 'Бойтесь', 'Представиться, как в первую ночь'],
    ['nv_kotiki', 'Четыре кота', 'Зайти в чат со стикером'],
    ['nv_gerda_don', 'Я тибя запомнила', 'Вычислить Дона в первой же партии'],
    ['nv_hanged', 'Плагиат', 'Сказать «это не я» и быть повешенным'],
    ['nv_uganda', 'Указ президента Уганды', 'Разбанить Виталию указом'],
    ['nv_vardan_text', 'Без «заебал» в конце', 'Помочь Полине с новым текстом для Вардана'],
    ['nv_ublyudok', 'Милый ублюдок', 'Предложить текст в стиле Влада'],
    ['nv_sang', 'Голос НДН', 'Спеть в войсе'],
    ['nv_house', 'Кривая крыша', 'Построить дом рядом с Артуром'],
    ['nv_peace', 'Усмиритель конфликтов', 'Помирить Артура и Калывана'],
    ['nv_silent', 'Тишина хуже срача', 'Промолчать, когда все ругаются'],
    ['nv_eeee', 'Еееее', 'Вспомнить первые слова чата'],
    ['nv_feb15', 'Хронолог', 'Ответить, когда забанили Виталию'],
    ['nv_routes', 'Был везде', 'Пройти все четыре пути второго дня'],
    ['nv_kiskis', 'Я котик', 'Ответить, кому посвящена песня «кис кис»'],
  ].map(([id, n, d, secret]) => ({ id, g: 'Новелла', n, d, r: 0, nv: true, secret: !!secret, ok: () => !!novel()[id] }));
  if (NOVEL_OPEN) LIST.push(...NOVEL);
  const BY = Object.fromEntries([...LIST, ...NOVEL].map((a) => [a.id, a]));
  const onlyNdn = (a) => a.nv || a.ndn; // такие дают только 10 НДН коинов (их выдаёт сервер за любое достижение)
  const reward = (a) => (onlyNdn(a) ? `${ndnIc('ti')}+10 НДН коинов` : `+${short(a.r)}`);
  const hasItem = (a) => !!(a.item && N.inv && N.inv.item(a.item));   // вещи убранных слотов не показываем
  const isDone = (a) => (a.ok ? !!a.ok() : (() => { const [c, g] = a.p(); return c >= g; })());
  const progress = (a) => (a.p ? a.p() : null);

  /* ---------- события игр: флаги для достижений ---------- */
  N.onSettle(({ game, bet, payout, mult }) => {
    if (payout > bet) { TR.winStreak = (TR.winStreak || 0) + 1; TR.loseStreak = 0; }
    else if (payout < bet) { TR.loseStreak = (TR.loseStreak || 0) + 1; TR.winStreak = 0; }
    if (TR.winStreak >= 5) F.w5 = 1;
    if (TR.loseStreak >= 10) F.l10 = 1;
    const won = payout > 0;
    if (game === 'slots' && mult >= 250) F.jack = 1;
    if (game === 'crash' && won && mult >= 50) F.crash50 = 1;
    if (game === 'mines' && won && mult >= 20) F.mines20 = 1;
    if (game === 'plinko' && mult >= 100) F.plinko100 = 1;
    if (game === 'dice' && won && mult >= 19.8) F.dice20 = 1;
    if (game === 'durak' && bet > 0 && payout > bet) F.durak = 1;
    if (game === 'bj' && payout > bet) F.bj = 1;
    soon();
  });

  /* ---------- проверка ---------- */
  let checkT = 0;
  const soon = () => { if (!checkT) checkT = setTimeout(() => { checkT = 0; check(); }, 700); };
  function check() {
    const fresh = [];
    // по кругу: «Тру фан» может открыться от только что полученных
    for (let pass = 0; pass < 2; pass++) {
      for (const a of LIST) {
        if (S.ach[a.id]) continue;
        let ok = false;
        try { ok = isDone(a); } catch (e) { ok = false; }
        if (!ok) continue;
        S.ach[a.id] = Date.now();
        fresh.push(a);
      }
    }
    if (!fresh.length) return;
    let sum = 0;
    const items = [];
    for (const a of fresh) {
      sum += a.r;
      if (hasItem(a)) items.push(N.inv.item(a.item).name);
    }
    N.addCoins(sum);
    N.save();
    // НДН коины и вещи за достижения выдаёт сервер — по облачному сохранению
    if (N.inv) N.inv.syncSoon();
    // звук и вибрация — только после первого касания (иначе браузер их блокирует)
    const active = !navigator.userActivation || navigator.userActivation.hasBeenActive;
    if (active) { N.audio.big(); N.haptic('success'); }
    N.fx.burst(innerWidth / 2, innerHeight * 0.35, Math.min(160, 60 + fresh.length * 10));
    if (fresh.length <= 2) {
      fresh.forEach((a, i) => setTimeout(() => N.toast(`${ic('trophy', 'ti')} <b>${esc(a.n)}</b> · ${reward(a)}${hasItem(a) && items.length ? ` и вещь для котэка` : ''}`, 'win long'), i * 600));
    } else {
      N.sheet({
        html: `${N.bigIco('trophy', '#ffd27a')}<h2 class="center">Новые достижения: ${fresh.length}</h2>
          <p class="center">Награда: ${[sum > 0 ? `<b class="c-green">+${fmt(sum)}</b>` : '', fresh.some(onlyNdn) ? `<b class="c-green">+${fresh.filter(onlyNdn).length * 10} НДН коинов</b>` : ''].filter(Boolean).join(' и ')}${items.length ? `<br>Вещи для котэка: ${items.map(esc).join(', ')}` : ''}</p>
          <div class="list glass ach-mini">${fresh.map((a) => `<div class="row"><span class="ic">${ic('trophy')}</span><span class="t">${esc(a.n)}<small>${esc(a.d)}</small></span><span class="r c-green">${reward(a)}</span></div>`).join('')}</div>`,
        actions: [{ label: 'Забрать', cls: 'btn-primary' }],
      });
    }
    if (N.current === 'profile') { const b = $('#pAch'); if (b) b.innerHTML = summaryHtml(); }
  }

  /* ---------- вид ---------- */
  const fmtP = (v) => (v >= 1e4 ? short(v) : fmt(v));
  function rowHtml(a, got) {
    const pr = !got && progress(a);
    const hidden = a.secret && !got;
    return `<div class="ach ${got ? 'got' : ''}">
      <span class="ach__ic">${ic(got ? 'trophy' : hidden ? 'lock' : 'trophy')}</span>
      <span class="ach__t"><b>${hidden ? '???' : esc(a.n)}</b><small>${hidden ? 'Секретное достижение' : esc(a.d)}</small>
        ${pr && pr[1] > 1 ? `<span class="bar"><i style="width:${Math.min(100, (pr[0] / pr[1]) * 100).toFixed(1)}%"></i></span><small class="ach__p">${fmtP(Math.min(pr[0], pr[1]))} / ${fmtP(pr[1])}</small>` : ''}</span>
      <span class="ach__r">${onlyNdn(a) ? `${ndnIc()}10` : `${coin()}${short(a.r)}`}${hasItem(a) ? '<small>+ вещь котэку</small>' : ''}</span>
    </div>`;
  }
  function summaryHtml() {
    const n = done(), last = LIST.filter((a) => S.ach[a.id]).sort((x, y) => S.ach[y.id] - S.ach[x.id]).slice(0, 3);
    return `<button class="ach-sum glass" type="button" data-ach-all>
      <div class="ach-sum__top"><b>${n} из ${LIST.length}</b><span>Все достижения ${ic('chev')}</span></div>
      <div class="bar"><i style="width:${(n / LIST.length) * 100}%"></i></div>
      ${last.length ? `<div class="ach-sum__last">${last.map((a) => `<span class="kt-chip">${esc(a.n)}</span>`).join('')}</div>` : ''}
    </button>`;
  }
  function openAll() {
    const groups = [...new Set(LIST.map((a) => a.g))];
    N.sheet({
      html: `<h2>Достижения · ${done()} из ${LIST.length}</h2><p>За каждое дают монеты, за некоторые ещё и вещь для котэка. Каждое получаешь один раз.${NOVEL_OPEN ? ' Достижения новеллы дают по 10 НДН коинов.' : ''}</p>
        ${groups.map((g) => `<h3 class="section-title">${g}</h3><div class="ach-list">${LIST.filter((a) => a.g === g).sort((x, y) => (S.ach[y.id] ? 1 : 0) - (S.ach[x.id] ? 1 : 0)).map((a) => rowHtml(a, !!S.ach[a.id])).join('')}</div>`).join('')}`,
      actions: [{ label: 'Закрыть', cls: 'btn-primary' }],
    });
  }
  /** Достижения другого игрока (для статистики из рейтинга). */
  function playerHtml(ach) {
    const ids = Object.keys(ach || {}).filter((id) => BY[id]).sort((x, y) => ach[y] - ach[x]);
    return `<h3 class="section-title">Достижения · ${ids.length} из ${LIST.length}</h3>
      ${ids.length ? `<div class="ach-chips">${ids.map((id) => `<span class="kt-chip">${esc(BY[id].n)}</span>`).join('')}</div>` : '<div class="empty">Пока ни одного</div>'}`;
  }

  document.addEventListener('click', (e) => { if (e.target.closest('[data-ach-all]')) { N.haptic('light'); openAll(); } });
  setInterval(check, 5000);
  setTimeout(check, 1500);

  N.ach = { LIST, check, soon, summaryHtml, openAll, playerHtml, name: (id) => (BY[id] ? BY[id].n : ''), count: done };
})();
