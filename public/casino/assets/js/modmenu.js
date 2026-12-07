/* «Меню модератора» (Профиль → Меню модератора): игроки, модераторы, корзина удалённых аккаунтов, журнал и предложка.
   Права проверяет сервер; постоянные модераторы — riverskyq и vitaincc, только они снимают модераторов. */
(() => {
  'use strict';
  const N = NDN;
  const { $, $$, short, esc, ic } = N;

  const TABS = [['users', 'Игроки'], ['flags', 'Подозрительные'], ['mods', 'Модеры'], ['trash', 'Корзина'], ['log', 'Журнал'], ['sug', 'Предложка']];
  const ACT = {
    comment_delete: 'удалил(а) комментарий',
    user_delete: 'удалил(а) аккаунт',
    user_restore: 'вернул(а) аккаунт',
    promote: 'назначил(а) модератором',
    demote: 'снял(а) с модераторов',
    bot_setup: 'подключил(а) бота',
    stars_refund: 'вернул(а) звёзды игроку',
    coins_give: 'выдал(а) монеты игроку',
    flag_ok: 'снял(а) подозрение с игрока',
    flag_rollback: 'откатил(а) сохранение игрока',
  };
  const PRODUCT = (p) => {
    let m = /^boost_(\d+)_(\d+)$/.exec(p);
    if (m) return `мультитап ×${m[1]} на ${m[2]} мин`;
    if (p === 'kotek_lvl') return 'уровень котэка';
    m = /^item_([a-z]+)$/.exec(p);
    return m && N.inv && N.inv.item(m[1]) ? N.inv.item(m[1]).name : p;
  };
  let stars = null;
  async function loadStars() {
    try { stars = await api('GET', 'tg/purchases'); } catch (e) { stars = { error: N.account.errText(e) }; }
    if (tab === 'log') draw();
  }
  let root = null, tab = 'users', data = null, sug = null, q = '', loading = false;

  const date = (t) => new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  function ago(t) {
    const s = (Date.now() - t) / 1000;
    if (s < 60) return 'только что';
    if (s < 3600) return Math.floor(s / 60) + ' мин назад';
    if (s < 86400) return Math.floor(s / 3600) + ' ч назад';
    return date(t);
  }
  const api = (...a) => N.account.api(...a);
  const err = (e) => esc(N.account.errText(e));

  async function load() {
    loading = true;
    draw();
    try { data = await api('GET', 'admin'); }
    catch (e) { data = { error: e.code === 'forbidden' ? 'Это меню только для модераторов.' : N.account.errText(e) }; }
    loading = false;
    draw();
  }
  async function loadSug() {
    try { sug = (await api('GET', 'suggestions')).list; } catch (e) { sug = { error: N.account.errText(e) }; }
    if (tab === 'sug') draw();
  }

  function mount(el) {
    root = el;
    data = null; sug = null; stars = null; q = '';
    el.innerHTML = `
      <div class="ghead">
        <a class="icon-btn glass" href="#/profile" aria-label="Назад">${ic('back')}</a>
        <h1>Модерация</h1>
        <button class="icon-btn glass" id="mRefresh" aria-label="Обновить">${ic('refresh')}</button>
      </div>
      <div class="seg mod-seg" id="mSeg">${TABS.map(([id, n]) => `<button data-t="${id}" class="${id === tab ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div id="mBody" class="mod-body"></div>`;
    $('#mSeg', el).addEventListener('click', (e) => {
      const b = e.target.closest('[data-t]');
      if (!b || b.dataset.t === tab) return;
      tab = b.dataset.t;
      $$('#mSeg button', el).forEach((x) => x.classList.toggle('on', x === b));
      N.haptic('light');
      if (tab === 'sug' && !sug) loadSug();
      if (tab === 'log' && !stars) loadStars();
      draw();
    });
    $('#mRefresh', el).addEventListener('click', () => { N.haptic('light'); sug = null; stars = null; load(); if (tab === 'sug') loadSug(); if (tab === 'log') loadStars(); });
    el.addEventListener('input', (e) => { if (e.target.id === 'mQ') { q = e.target.value; drawUsers(); } });
    el.addEventListener('click', onClick);
    if (!N.account.user) { $('#mBody', el).innerHTML = '<div class="empty">Войди в аккаунт модератора.</div>'; return; }
    load();
    if (tab === 'sug') loadSug();
  }

  function draw() {
    const box = root && $('#mBody', root);
    if (!box) return;
    if (!data) { box.innerHTML = '<div class="empty">Загружаем…</div>'; return; }
    if (data.error) { box.innerHTML = `<div class="empty">${esc(data.error)}</div>`; return; }
    box.classList.remove('swap'); void box.offsetWidth; box.classList.add('swap');
    if (tab === 'users') {
      box.innerHTML = `<label class="mod-search glass"><input id="mQ" type="search" placeholder="Найти игрока" value="${esc(q)}" autocomplete="off" enterkeyhint="search"></label>
        <p class="mod-hint">Нажми на игрока: откроется его статистика, там можно выдать монеты, назначить модератором или удалить аккаунт.</p>
        <div class="list glass" id="mUsers"></div>`;
      drawUsers();
    } else if (tab === 'mods') {
      const me = data.me, wait = me.promoteNext > Date.now() ? me.promoteNext : 0;
      box.innerHTML = `<p class="mod-hint">${wait ? `Назначить нового модератора ты сможешь через ${inHours(wait)}.` : 'Назначить модератора можно из вкладки «Игроки» — раз в сутки.'}
        ${me.root ? ' Ты постоянный модератор: можешь снимать назначенных.' : ' Снимать модераторов могут только riverskyq и vitaincc.'}</p>
        <div class="list glass">${data.mods.map((m) => `<div class="row">
          ${N.account.ava(m.name, null)}
          <span class="t">${esc(m.name)}<small>${m.root ? 'постоянный модератор' : `назначил(а) ${esc(m.by || '—')} · ${date(m.at)}`}</small></span>
          ${me.root && !m.root ? `<button class="btn btn-sm btn-glass" data-demote="${esc(m.name)}">Снять</button>` : ''}
        </div>`).join('')}</div>`;
    } else if (tab === 'flags') {
      const list = data.flags || [];
      box.innerHTML = `<p class="mod-hint">Сохранения, где баланс вырос сильнее, чем объясняет игра (выигрыши, тапалка и запас на бонусы). Игрок пока скрыт из рейтинга, рынок и обмен ему закрыты.
        «Всё нормально» — просто повезло. «Откатить» — вернуть сохранение, которое было до подозрительного.</p>
        ${list.length ? `<div class="list glass">${list.map((x) => `<div class="row mod-log mod-flag">
          <span class="t"><b>${esc(x.name)}</b> · ${x.why === 'wins' ? `выигрыши +${short(x.extra)} почти без ставок` : `баланс ${short(x.from)} → ${short(x.to)}`}
            <small>игрой не объясняется +${short(x.extra)} · ${ago(x.at)}</small>
            <span class="mod-flag__btns"><button class="btn btn-sm btn-glass" data-flag="ok" data-key="${esc(x.key)}" data-name="${esc(x.name)}">Всё нормально</button>
            <button class="btn btn-sm btn-red" data-flag="rollback" data-key="${esc(x.key)}" data-name="${esc(x.name)}">Откатить</button></span></span>
        </div>`).join('')}</div>` : '<div class="empty glass">Подозрительных сохранений нет</div>'}`;
    } else if (tab === 'trash') {
      box.innerHTML = `<p class="mod-hint">Удалённые аккаунты лежат здесь 14 дней: их можно вернуть вместе с прогрессом, аватаркой и комментариями. Потом ник освобождается.</p>
        ${data.trash.length ? `<div class="list glass">${data.trash.map((x) => `<div class="row">
          <span class="ic">${ic('trash')}</span>
          <span class="t">${esc(x.name)}<small>удалил(а) ${esc(x.by || '—')} · ${date(x.at)} · вернуть до ${date(x.until)}${x.comments ? ` · комментариев: ${x.comments}` : ''}</small></span>
          ${x.canRestore ? `<button class="btn btn-sm btn-primary" data-restore="${esc(x.key)}" data-name="${esc(x.name)}">Вернуть</button>` : '<span class="r"><small>удалён до корзины</small></span>'}
        </div>`).join('')}</div>` : '<div class="empty glass">Корзина пуста</div>'}`;
    } else if (tab === 'log') {
      box.innerHTML = starsHtml() + '<h3 class="section-title">Действия модераторов</h3>' + (data.log.length ? `<div class="list glass">${data.log.map((x) => `<div class="row mod-log">
          <span class="t"><b>${esc(x.by)}</b> ${ACT[x.act] || esc(x.act)} <b>${esc(x.target)}</b>
            ${x.note ? `<span class="mod-quote">${esc(x.note)}</span>` : ''}<small>${ago(x.at)}</small></span>
        </div>`).join('')}</div>` : '<div class="empty glass">Журнал пока пуст. Сюда попадают удаления, возвраты, выдачи монет и назначения модераторов.</div>');
    } else if (tab === 'sug') {
      if (!sug) { box.innerHTML = '<div class="empty">Загружаем…</div>'; return; }
      if (sug.error) { box.innerHTML = `<div class="empty">${esc(sug.error)}</div>`; return; }
      box.innerHTML = `<p class="mod-hint">Предложения из хаба за последние 7 дней. Отправить своё можно внизу хаба.</p>
        ${sug.length ? `<div class="list glass">${sug.map((x) => `<div class="row mod-log"><span class="t"><b>${x.name ? esc(x.name) : 'аноним'}</b><span class="mod-quote">${esc(x.text)}</span><small>${ago(x.at)} · удалится ${date(x.until)}</small></span></div>`).join('')}</div>`
          : '<div class="empty glass">За неделю предложений нет</div>'}`;
    }
  }
  function starsHtml() {
    const root = data.me.root;
    const setup = root ? `<button class="btn btn-glass block mod-setup" data-tgsetup>${ic('star')} Подключить бота @kiskis_ndn_bot</button>` : '';
    if (!stars) return '<h3 class="section-title">Звёзды</h3><div class="empty">Загружаем…</div>' + setup;
    if (stars.error) return `<h3 class="section-title">Звёзды</h3><div class="empty">${esc(stars.error)}</div>` + setup;
    return `<h3 class="section-title">Звёзды · всего ⭐ ${stars.total}</h3>
      ${stars.bot ? '' : '<p class="mod-hint">Бот не подключён: в Netlify нет переменной TG_BOT_TOKEN.</p>'}
      ${stars.list.length ? `<div class="list glass">${stars.list.map((x) => `<div class="row mod-log">
        <span class="t"><b>${esc(x.name)}</b> · ${esc(PRODUCT(x.p))} · ⭐ ${x.stars}${x.r ? ' · <span class="c-red">возвращено</span>' : ''}<small>${ago(x.at)}</small></span>
        ${root && !x.r ? `<button class="btn btn-sm btn-glass" data-refund="${esc(x.id)}" data-name="${esc(x.name)}" data-stars="${x.stars}">Вернуть</button>` : ''}
      </div>`).join('')}</div>` : '<div class="empty glass">Покупок пока не было</div>'}
      ${setup}`;
  }

  function drawUsers() {
    const box = root && $('#mUsers', root);
    if (!box || !data || data.error) return;
    const s = q.trim().toLowerCase().replace(/ё/g, 'е');
    const list = data.users.filter((u) => !s || u.name.toLowerCase().replace(/ё/g, 'е').includes(s));
    box.innerHTML = list.length ? list.map((u) => `<button type="button" class="row lb-row" data-player="${esc(u.name)}">
        ${N.account.ava(u.name, u.ava)}
        <span class="t">${esc(u.name)}${u.mod ? ' <span class="mod-pill">модератор</span>' : ''}<small>ур. ${u.level} · ${esc(u.levelName)} · ${short(u.balance)} монет</small></span>
        ${ic('chev')}
      </button>`).join('') : '<div class="empty">Никого не нашли</div>';
  }
  const inHours = (t) => {
    const m = Math.max(1, Math.ceil((t - Date.now()) / 60000));
    return m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч${m % 60 ? ' ' + (m % 60) + ' мин' : ''}`;
  };

  async function onClick(e) {
    const p = e.target.closest('[data-player]');
    if (p) { N.haptic('light'); N.account.openPlayer(p.dataset.player); return; }
    const d = e.target.closest('[data-demote]');
    if (d) {
      const name = d.dataset.demote;
      const ok = await N.confirm(`Снять ${esc(name)} с модераторов?`, 'Он перестанет видеть кнопки модератора и «Меню модератора». Назначить его снова можно будет из списка игроков.', 'Снять');
      if (!ok) return;
      try { await api('POST', 'admin/demote', { name }); N.toast(`<b>${esc(name)}</b> больше не модератор`, 'win'); load(); }
      catch (ex) { N.toast(err(ex), 'lose long'); }
      return;
    }
    if (e.target.closest('[data-tgsetup]')) {
      try {
        const r = await api('POST', 'tg/setup');
        N.sheet({
          html: `<h2>${r.ok ? 'Бот подключён' : 'Подключено не всё'}</h2><div class="list glass">${r.steps.map((s) => `<div class="row"><span class="t">${esc(s.name)}${s.error ? `<small>${esc(s.error)}</small>` : ''}</span><span class="r ${s.ok ? 'c-green' : 'c-red'}">${s.ok ? 'готово' : 'ошибка'}</span></div>`).join('')}</div>`,
          actions: [{ label: 'Понятно', cls: 'btn-primary' }],
        });
        stars = null; loadStars(); load();
      } catch (ex) { N.toast(ex.code === 'no_bot' ? 'В Netlify нет переменной TG_BOT_TOKEN' : err(ex), 'lose long'); }
      return;
    }
    const rf = e.target.closest('[data-refund]');
    if (rf) {
      const ok = await N.confirm(`Вернуть ${rf.dataset.stars} ⭐ игроку ${esc(rf.dataset.name)}?`, 'Звёзды вернутся ему в Telegram. Если покупка ещё не пришла в казино, она уже не придёт.', 'Вернуть');
      if (!ok) return;
      try { await api('POST', 'tg/refund', { id: rf.dataset.refund }); N.toast('Звёзды возвращены', 'win'); stars = null; loadStars(); }
      catch (ex) { N.toast(err(ex), 'lose long'); }
      return;
    }
    const fl = e.target.closest('[data-flag]');
    if (fl) {
      const name = fl.dataset.name, back = fl.dataset.flag === 'rollback';
      const ok = await N.confirm(back ? `Откатить сохранение ${esc(name)}?` : `Снять подозрение с ${esc(name)}?`,
        back ? 'Вернётся прогресс, который был до подозрительного сохранения. Всё, что игрок накопил после, пропадёт.' : 'Игрок вернётся в рейтинг, рынок и обмен снова откроются.',
        back ? 'Откатить' : 'Снять', back ? 'btn-red' : 'btn-primary');
      if (!ok) return;
      try { await api('POST', 'admin/flag', { key: fl.dataset.key, act: back ? 'rollback' : 'ok' }); N.toast(back ? `Сохранение <b>${esc(name)}</b> откачено` : `<b>${esc(name)}</b> снова в рейтинге`, 'win'); N.haptic('success'); load(); }
      catch (ex) { N.toast(err(ex), 'lose long'); }
      return;
    }
    const r = e.target.closest('[data-restore]');
    if (r) {
      const name = r.dataset.name;
      const ok = await N.confirm(`Вернуть аккаунт ${esc(name)}?`, 'Вернутся прогресс, место в рейтинге, аватарка и комментарии. Войти можно будет со старым паролем.', 'Вернуть', 'btn-primary');
      if (!ok) return;
      try { await api('POST', 'admin/restore', { key: r.dataset.restore }); N.toast(`Аккаунт <b>${esc(name)}</b> возвращён`, 'win'); N.haptic('success'); load(); }
      catch (ex) { N.toast(err(ex), 'lose long'); }
    }
  }

  /* ---------- выдать монеты (кнопка в карточке игрока) ----------
     Сервер кладёт выдачу в очередь, монеты зачисляются, когда игрок откроет казино (stars.js → shop/claim). */
  const GIVE_MAX = 1e12;
  const QUICK = [1e4, 1e5, 1e6, 1e7, 1e8, 1e9];
  // «1 000 000», «5млн», «2,5к», «10kk» → число монет
  function parseCoins(v) {
    const s = String(v || '').toLowerCase().replace(/[\s\u00a0\u202f_']/g, '').replace(',', '.');
    const m = /^(\d+(?:\.\d+)?)(к|k|кк|kk|м|m|млн|б|b|млрд|т|t|трлн)?$/.exec(s);
    if (!m) return NaN;
    const mult = { к: 1e3, k: 1e3, кк: 1e6, kk: 1e6, м: 1e6, m: 1e6, млн: 1e6, б: 1e9, b: 1e9, млрд: 1e9, т: 1e12, t: 1e12, трлн: 1e12 }[m[2]] || 1;
    return Math.floor(parseFloat(m[1]) * mult);
  }
  function give(name, self) {
    N.haptic('light');
    N.sheet({
      html: `${N.bigIco('coin', '#ffd27a')}<h2 class="center">Выдать монеты</h2>
        <p class="center">${self ? 'Себе' : `Игроку <b>${esc(name)}</b>`}. Монеты придут, когда ${self ? 'обновится казино' : 'игрок откроет казино'}. Выдача попадёт в журнал модерации.</p>
        <form id="gvForm" class="auth-form" novalidate>
          <label class="fld"><span>Сколько монет</span><input id="gvN" inputmode="numeric" autocomplete="off" spellcheck="false" placeholder="например, 1 000 000" enterkeyhint="next"></label>
          <div class="gv-quick">${QUICK.map((n) => `<button type="button" class="chip" data-q="${n}">${short(n)}</button>`).join('')}</div>
          <label class="fld"><span>За что — увидит игрок (необязательно)</span><input id="gvNote" maxlength="100" autocomplete="off" placeholder="например, победа в конкурсе" enterkeyhint="done"></label>
          <button class="btn btn-primary block" type="submit" id="gvGo" disabled>Выдать</button>
        </form>`,
      actions: [{ label: 'Отмена' }],
      onOpen(wrap, close) {
        const inp = $('#gvN', wrap), go = $('#gvGo', wrap);
        const upd = () => {
          const n = parseCoins(inp.value);
          const ok = n >= 1 && n <= GIVE_MAX;
          go.disabled = !ok;
          go.textContent = ok ? `Выдать ${N.fmt(n)} монет` : n > GIVE_MAX ? 'Больше 1 трлн за раз нельзя' : 'Выдать';
        };
        inp.addEventListener('input', upd);
        $('.gv-quick', wrap).addEventListener('click', (e) => {
          const b = e.target.closest('[data-q]');
          if (!b) return;
          inp.value = N.fmt(+b.dataset.q);
          upd(); N.haptic('light');
        });
        setTimeout(() => inp.focus(), 380);
        $('#gvForm', wrap).addEventListener('submit', async (e) => {
          e.preventDefault();
          const n = parseCoins(inp.value);
          if (!(n >= 1 && n <= GIVE_MAX) || go.dataset.busy) return;
          go.dataset.busy = '1'; go.disabled = true;
          try {
            const r = await api('POST', 'admin/give', { name, coins: n, note: $('#gvNote', wrap).value });
            close(true);
            N.haptic('success');
            N.toast(self ? `+${N.fmt(r.coins)} монет — зачисляем` : `<b>${esc(r.name)}</b>: +${N.fmt(r.coins)} монет. Придут, когда игрок откроет казино`, 'win long');
            if (self && N.stars) setTimeout(() => N.stars.claim(), 400);
            if (root) load();   // меню модератора открыто — обновим журнал
          } catch (ex) {
            delete go.dataset.busy;
            upd();
            N.toast(err(ex), 'lose long');
          }
        });
      },
    });
  }
  N.modmenu = { give };

  N.view('mod', { title: 'Меню модератора', tab: 'profile', mount, unmount() { root = null; } });
})();
