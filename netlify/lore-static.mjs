// Текстовая версия лора для поисковиков и ИИ, которые не запускают скрипты страницы.
// Запускается из netlify/build.mjs при каждом деплое, берёт тексты из public/lore/data.json:
//  1) public/lore/text/ — обзор, история, словарь, список людей и отдельная страница на каждого человека
//     (/lore/text/people/<id>/) — их видят Google и ИИ; sitemap.xml собирается заново со всеми этими адресами;
//  2) вставляет тот же текст в public/lore/index.html между <!--static-lore--> и <!--/static-lore-->:
//     человеку его не видно (страница прячет и удаляет блок), а тот, кто читает HTML без скриптов, его получает;
//  3) public/llms.txt — краткое описание сайта для ИИ.
// В репозитории эти места пустые — правь только data.json.
import fs from 'node:fs';
import path from 'node:path';

const SITE = 'https://ndn-hub.netlify.app';
export const ABOUT = 'НДН хаб — фан-проект от чата «Не для нью» (НДН), где описан лор чата и другие приколы.';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const GROUPS = [['now', 'Сейчас в чате'], ['legend', 'Легенды и олды'], ['phantom', 'Боты и каналы']];
const num = (n) => Number(n).toLocaleString('ru-RU').replace(/ /g, ' ');

/** Человек одним блоком. Имя повторяется в каждом абзаце: ИИ читает страницу кусками, и кусок без имени теряется. */
export function personBlock(p, h = 3) {
  const nick = p.nick && p.nick !== p.name ? ` (${p.nick})` : '';
  const role = p.role ? p.role.charAt(0).toLowerCase() + p.role.slice(1) : 'участник';
  const n = esc(p.name);
  const meta = [p.since && `в чате с ${p.since}`, p.last && `последнее сообщение — ${p.last}`, p.total && `сообщений: ${num(p.total)}`].filter(Boolean);
  const s = [`<section id="p-${esc(p.id)}"><h${h}>${n}${esc(nick)}</h${h}>`,
    `<p><b>${n}${esc(nick)} — ${esc(role)} в чате «Не для нью» (НДН).</b>${meta.length ? ` ${n}: ${esc(meta.join(', '))}.` : ''}</p>`];
  (p.bio || []).forEach((t, i) => s.push(`<p>${i ? '' : `${n} — кто это: `}${esc(t)}</p>`));
  if (p.facts?.length) s.push(`<p>Факты — ${n}: ${esc(p.facts.join('; '))}.</p>`);
  if (p.moments?.length) s.push(`<p>Моменты — ${n}:</p><ul>${p.moments.map(([dt, t]) => `<li>${esc(dt)} — ${esc(t)}</li>`).join('')}</ul>`);
  if (p.traits?.length) s.push(`<p>Фишки — ${n}: ${esc(p.traits.join('; '))}.</p>`);
  if (p.quote?.[0]) s.push(`<p>Цитата — ${n}: «${esc(p.quote[0].replace(/^«|»$/g, ''))}»${p.quote[1] ? `, ${esc(p.quote[1])}` : ''}.</p>`);
  if (p.mafia?.note) s.push(`<p>Мафия — ${n}: ${esc(p.mafia.note)}</p>`);
  s.push(`<p><a href="/lore/text/people/${esc(p.id)}/">Страница: ${n}</a></p></section>`);
  return s.join('');
}

/** Лор целиком: история, люди, словарь, цифры. h — уровень верхних заголовков разделов. */
export function loreHtml(d, h = 2) {
  const H = (lvl, t, id) => `<h${lvl}${id ? ` id="${id}"` : ''}>${esc(t)}</h${lvl}>`;
  const out = [];
  out.push(`<p>${esc(ABOUT)} Лор собран по сообщениям чата на ${esc(d.updated)}. Информация может быть неверна или интерпретирована не совсем правильно.</p>`);
  out.push(`<p>Разделы: <a href="#history">История</a> · <a href="#people">Люди</a> · <a href="#dict">Словарь</a> · <a href="#stats">Цифры</a></p>`);

  out.push(H(h, 'История чата «Не для нью»', 'history'));
  for (const b of d.books || []) {
    out.push(`<section>${H(h + 1, `${b.num}. ${b.title}`)}<p><i>${esc(b.when)}</i></p><p>${esc(b.lead)}</p>`);
    out.push(`<ul>${(b.verses || []).map((v) => `<li>${esc(v)}</li>`).join('')}</ul></section>`);
  }

  out.push(H(h, 'Люди НДН', 'people'));
  for (const [g, title] of GROUPS) {
    const list = (d.people || []).filter((p) => p.group === g);
    if (!list.length) continue;
    out.push(H(h + 1, title));
    for (const p of list) out.push(personBlock(p, h + 2));
  }

  out.push(H(h, 'Словарь НДН', 'dict'));
  out.push(`<dl>${(d.dict || []).map((x) => `<dt>${esc(x.t)}</dt><dd>${esc(x.d)}</dd>`).join('')}</dl>`);

  const st = d.stats || {};
  out.push(H(h, 'НДН в цифрах', 'stats'));
  const rows = [
    st.total && `Всего сообщений: ${num(st.total)}`,
    st.days && `Дней с основания: ${num(st.days)}`,
    st.activeDays && `Дней, когда кто-то писал: ${num(st.activeDays)}`,
    st.recordDay && `Больше всего сообщений за день: ${num(st.recordDay)}`,
  ].filter(Boolean);
  out.push(`<ul>${rows.map((r) => `<li>${esc(r)}</li>`).join('')}</ul><p>Цифры — на ${esc(d.updated)}. Чат основан 13 декабря 2024 года.</p>`);
  return out.join('\n');
}

/** Имя человека для поиска упоминаний в истории: «Полина» → «Полин» (Полину, Полиной). Короткие и «декоративные» имена не ищем. */
function stem(name) {
  const n = String(name).replace(/[^A-Za-zА-Яа-яЁё' ]/g, '').trim();
  if (n.length < 3) return null;
  return /[аяоеиыуюь]$/i.test(n) && n.length > 4 ? n.slice(0, -1) : n;
}
function mentions(d, p) {
  const out = [];
  for (const key of [p.name, p.nick].map(stem).filter(Boolean)) {
    const re = new RegExp(`(^|[^A-Za-zА-Яа-яЁё])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i');
    for (const b of d.books || []) for (const v of [b.lead, ...(b.verses || [])]) {
      if (re.test(v) && !out.some((x) => x[1] === v)) out.push([`${b.num}. ${b.title}`, v]);
    }
  }
  return out.slice(0, 15);
}

const CSS = 'body{font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;max-width:760px;margin:0 auto;padding:20px 16px 60px;background:#0b0b0d;color:#eee}a{color:#ffc21a}h1,h2,h3,h4{line-height:1.25}h2{margin-top:2em;border-bottom:1px solid #333;padding-bottom:.3em}blockquote{margin:.6em 0;padding-left:12px;border-left:3px solid #e3122c;color:#ccc}dt{font-weight:700;margin-top:.8em}dd{margin-left:0;color:#ccc}section{margin-bottom:1.4em}nav{font-size:15px}';

function shell(url, title, desc, crumbs, body) {
  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="robots" content="index, follow">
<link rel="canonical" href="${SITE}${url}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${SITE}${url}">
<meta property="og:image" content="${SITE}/lore/assets/og.png">
<link rel="icon" type="image/png" sizes="32x32" href="/lore/assets/favicon-32.png">
<style>${CSS}</style>
</head>
<body>
<nav><a href="/">НДН хаб</a> · <a href="/lore/text/">Лор текстом</a>${crumbs} · <a href="/lore/">Красивая версия</a></nav>
${body}
<p><small>${esc(ABOUT)}</small></p>
</body>
</html>
`;
}

const personUrl = (p) => `/lore/text/people/${p.id}/`;
const groupName = (g) => (GROUPS.find((x) => x[0] === g) || [, ''])[1];

function personPage(d, p) {
  const nick = p.nick && p.nick !== p.name ? ` (${p.nick})` : '';
  const lead = `${p.name}${nick} — ${p.role ? p.role.charAt(0).toLowerCase() + p.role.slice(1) : 'участник'} в чате «Не для нью» (НДН).`;
  const b = [`<h1>${esc(p.name)} — кто это в чате «Не для нью» (НДН)</h1>`, `<p><b>${esc(lead)}</b></p>`];
  const meta = [groupName(p.group), p.since && `в чате с ${p.since}`, p.last && `последнее сообщение: ${p.last}`, p.total && `сообщений: ${num(p.total)}`].filter(Boolean);
  if (meta.length) b.push(`<p>${esc(meta.join(' · '))}</p>`);
  if (p.bio?.length) b.push(`<h2>${esc(p.name)} — кто это</h2>` + p.bio.map((t) => `<p>${esc(t)}</p>`).join(''));
  if (p.facts?.length) b.push(`<h2>Факты</h2><ul>${p.facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>`);
  if (p.moments?.length) b.push(`<h2>Моменты</h2><ul>${p.moments.map(([dt, t]) => `<li>${esc(dt)} — ${esc(t)}</li>`).join('')}</ul>`);
  if (p.traits?.length) b.push(`<h2>Фишки</h2><ul>${p.traits.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`);
  if (p.quote?.[0]) b.push(`<h2>Цитата</h2><blockquote>${esc(p.quote[0])}${p.quote[1] ? ` — ${esc(p.quote[1])}` : ''}</blockquote>`);
  if (p.mafia?.note) b.push(`<h2>Мафия</h2><p>${esc(p.mafia.note)}</p>`);
  const m = mentions(d, p);
  if (m.length) b.push(`<h2>${esc(p.name)} в истории чата</h2><ul>${m.map(([bk, v]) => `<li>${esc(v)} <i>(${esc(bk)})</i></li>`).join('')}</ul>`);
  const others = d.people.filter((x) => x.group === p.group && x.id !== p.id);
  if (others.length) b.push(`<h2>${esc(groupName(p.group))}</h2><p>${others.map((x) => `<a href="${personUrl(x)}">${esc(x.name)}</a>`).join(' · ')}</p>`);
  const desc = `${lead} ${(p.bio?.[0] || '').slice(0, 150)}`;
  return shell(personUrl(p), `${p.name} — чат «Не для нью» (НДН) | Лор НДН`, desc, ` · <a href="/lore/text/people/">Люди</a>`, b.join('\n'));
}

function peopleList(d) {
  return GROUPS.map(([g, title]) => {
    const list = d.people.filter((p) => p.group === g);
    return list.length ? `<h2>${esc(title)}</h2><ul>${list.map((p) => `<li><a href="${personUrl(p)}"><b>${esc(p.name)}</b></a>${p.role ? ` — ${esc(p.role)}` : ''}</li>`).join('')}</ul>` : '';
  }).join('\n');
}

function pages(d) {
  const P = {};
  const st = d.stats || {};
  P['/lore/text/'] = shell('/lore/text/', 'Лор НДН текстом — история, люди и словарь чата «Не для нью»',
    `Лор чата «Не для нью» (НДН): история по книгам, люди, словарь мемов и цифры. ${ABOUT}`, '',
    `<h1>Лор НДН — чат «Не для нью»</h1>
<p>${esc(ABOUT)} Чат основан 13 декабря 2024 года. Лор собран по сообщениям чата на ${esc(d.updated)}: всего ${num(st.total || 0)} сообщений. Информация может быть неверна или интерпретирована не совсем правильно.</p>
<ul><li><a href="/lore/text/history/">История чата по книгам</a></li><li><a href="/lore/text/people/">Люди НДН</a> — у каждого своя страница</li><li><a href="/lore/text/dict/">Словарь НДН</a></li></ul>
<h2>Люди НДН</h2>
${GROUPS.map(([g, title]) => { const l = d.people.filter((p) => p.group === g); return l.length ? `<h3>${esc(title)}</h3>\n` + l.map((p) => personBlock(p, 4)).join('\n') : ''; }).join('\n')}
<h2>Книги истории</h2><ul>${d.books.map((b) => `<li><a href="/lore/text/history/#${esc(b.id)}">${esc(b.num)}. ${esc(b.title)}</a> — ${esc(b.when)}</li>`).join('')}</ul>
<h2>Словарь НДН</h2><dl>${d.dict.map((x) => `<dt>${esc(x.t)}</dt><dd>${esc(x.d)}</dd>`).join('')}</dl>`);
  P['/lore/text/history/'] = shell('/lore/text/history/', 'История чата «Не для нью» (НДН) по книгам | Лор НДН',
    `История чата «Не для нью» (НДН) с 13 декабря 2024 года: ${d.books.map((b) => b.title).join(', ')}.`, ' · История',
    `<h1>История чата «Не для нью» (НДН)</h1>\n` + d.books.map((b) => `<section id="${esc(b.id)}"><h2>${esc(b.num)}. ${esc(b.title)}</h2><p><i>${esc(b.when)}</i></p><p>${esc(b.lead)}</p><ul>${(b.verses || []).map((v) => `<li>${esc(v)}</li>`).join('')}</ul></section>`).join('\n'));
  P['/lore/text/people/'] = shell('/lore/text/people/', 'Люди чата «Не для нью» (НДН) | Лор НДН',
    `Кто есть кто в чате «Не для нью» (НДН): ${d.people.slice(0, 12).map((p) => p.name).join(', ')} и другие.`, ' · Люди',
    `<h1>Люди чата «Не для нью» (НДН)</h1>\n${peopleList(d)}`);
  P['/lore/text/dict/'] = shell('/lore/text/dict/', 'Словарь чата «Не для нью» (НДН): мемы и слова | Лор НДН',
    `Словарь НДН: ${d.dict.slice(0, 12).map((x) => x.t).join(', ')} и другие мемы чата «Не для нью».`, ' · Словарь',
    `<h1>Словарь чата «Не для нью» (НДН)</h1>\n<dl>${d.dict.map((x) => `<dt>${esc(x.t)}</dt><dd>${esc(x.d)}</dd>`).join('')}</dl>`);
  for (const p of d.people) P[personUrl(p)] = personPage(d, p);
  return P;
}

function llms(d) {
  const st = d.stats || {};
  return `# НДН хаб (NDN hub)

> ${ABOUT}

Чат «Не для нью» (НДН) основан 13 декабря 2024 года в Telegram. Сообщений в чате на ${d.updated}: ${num(st.total || 0)}.

## Лор текстом

- [Обзор лора](${SITE}/lore/text/)
- [История по книгам](${SITE}/lore/text/history/)
- [Словарь мемов](${SITE}/lore/text/dict/)
- [Люди](${SITE}/lore/text/people/)

## Люди (у каждого своя страница)

${d.people.map((p) => `- [${p.name}](${SITE}${personUrl(p)}): ${p.role || ''}`).join('\n')}

## Другое

- [Хаб](${SITE}/): главная, мнения участников о Жанне и чате.
- [НДН казино](${SITE}/casino/): шуточное казино на ненастоящие монеты, котэк Хината, рейтинг.
`;
}

function sitemap(urls) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(([u, f, pr]) => `  <url><loc>${SITE}${u}</loc><changefreq>${f}</changefreq><priority>${pr}</priority></url>`).join('\n')}
</urlset>
`;
}

export function buildLoreStatic(root) {
  const d = JSON.parse(fs.readFileSync(path.join(root, 'public/lore/data.json'), 'utf8'));
  const P = pages(d);
  fs.rmSync(path.join(root, 'public/lore/text'), { recursive: true, force: true });
  for (const [url, html] of Object.entries(P)) {
    const dir = path.join(root, 'public', url);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), html);
  }
  fs.writeFileSync(path.join(root, 'public/llms.txt'), llms(d));
  fs.writeFileSync(path.join(root, 'public/sitemap.xml'), sitemap([
    ['/', 'daily', '1.0'], ['/lore/', 'weekly', '0.8'], ['/casino/', 'weekly', '0.8'],
    ...Object.keys(P).map((u) => [u, 'weekly', u === '/lore/text/' ? '0.7' : '0.6']),
  ]));
  const ip = path.join(root, 'public/lore/index.html');
  const html = fs.readFileSync(ip, 'utf8');
  const re = /<!--static-lore-->[\s\S]*?<!--\/static-lore-->/;
  if (!re.test(html)) throw new Error('в lore/index.html нет меток <!--static-lore-->');
  const block = `<!--static-lore--><article class="static-lore" id="static-lore"><h1>Лор НДН — чат «Не для нью»</h1>`
    + `<p><a href="/lore/text/">Лор текстом</a> · <a href="/lore/text/people/">Люди</a> · <a href="/lore/text/dict/">Словарь</a></p>\n${loreHtml(d, 2)}</article><!--/static-lore-->`;
  fs.writeFileSync(ip, html.replace(re, () => block));
  return { pages: Object.keys(P).length, books: d.books.length, people: d.people.length, dict: d.dict.length };
}
