// Текстовая версия лора для поисковиков и ИИ, которые не запускают скрипты страницы.
// Запускается из netlify/build.mjs при каждом деплое, берёт тексты из public/lore/data.json:
//  1) public/lore/text/index.html — весь лор одной простой страницей (её видят Google и ИИ);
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
    for (const p of list) {
      const s = [`<section>${H(h + 2, `${p.name}${p.nick && p.nick !== p.name ? ` (${p.nick})` : ''}`)}`];
      const meta = [p.role, p.since && `в чате с ${p.since}`, p.total && `сообщений: ${num(p.total)}`].filter(Boolean);
      if (meta.length) s.push(`<p>${esc(meta.join(' · '))}</p>`);
      for (const t of p.bio || []) s.push(`<p>${esc(t)}</p>`);
      if (p.facts?.length) s.push(`<ul>${p.facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>`);
      if (p.moments?.length) s.push(`<p>Моменты:</p><ul>${p.moments.map(([dt, t]) => `<li>${esc(dt)} — ${esc(t)}</li>`).join('')}</ul>`);
      if (p.traits?.length) s.push(`<p>Фишки: ${esc(p.traits.join('; '))}</p>`);
      if (p.quote?.[0]) s.push(`<blockquote>${esc(p.quote[0])}${p.quote[1] ? ` — ${esc(p.quote[1])}` : ''}</blockquote>`);
      if (p.mafia?.note) s.push(`<p>Мафия: ${esc(p.mafia.note)}</p>`);
      out.push(s.join('') + '</section>');
    }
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

function page(d) {
  const desc = `Лор чата «Не для нью» (НДН) текстом: история по книгам, люди, словарь мемов и цифры. ${ABOUT}`;
  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>Лор НДН текстом — история, люди и словарь чата «Не для нью»</title>
<meta name="description" content="${esc(desc)}">
<meta name="robots" content="index, follow">
<link rel="canonical" href="${SITE}/lore/text/">
<link rel="icon" type="image/png" sizes="32x32" href="/lore/assets/favicon-32.png">
<style>body{font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;max-width:760px;margin:0 auto;padding:20px 16px 60px;background:#0b0b0d;color:#eee}a{color:#ffc21a}h1,h2,h3,h4{line-height:1.25}h2{margin-top:2.2em;border-bottom:1px solid #333;padding-bottom:.3em}blockquote{margin:.6em 0;padding-left:12px;border-left:3px solid #e3122c;color:#ccc}dt{font-weight:700;margin-top:.8em}dd{margin-left:0;color:#ccc}section{margin-bottom:1.4em}</style>
</head>
<body>
<p><a href="/">НДН хаб</a> · <a href="/lore/">Лор (красивая версия)</a> · <a href="/casino/">Казино</a></p>
<h1>Лор НДН — чат «Не для нью»</h1>
${loreHtml(d, 2)}
<p><a href="/lore/">Открыть красивую версию лора</a></p>
</body>
</html>
`;
}

function llms(d) {
  const st = d.stats || {};
  return `# НДН хаб (NDN hub)

> ${ABOUT}

Чат «Не для нью» (НДН) основан 13 декабря 2024 года в Telegram. Сообщений в чате на ${d.updated}: ${num(st.total || 0)}.

## Страницы

- [Лор НДН текстом](${SITE}/lore/text/): вся история чата по книгам, люди, словарь мемов и цифры — простой текст.
- [Лор НДН](${SITE}/lore/): та же информация в интерактивном виде.
- [Хаб](${SITE}/): главная, мнения участников о Жанне и чате.
- [НДН казино](${SITE}/casino/): шуточное казино на ненастоящие монеты, котэк Хината, рейтинг.

## Книги истории

${(d.books || []).map((b) => `- ${b.num}. ${b.title} (${b.when})`).join('\n')}
`;
}

export function buildLoreStatic(root) {
  const d = JSON.parse(fs.readFileSync(path.join(root, 'public/lore/data.json'), 'utf8'));
  fs.mkdirSync(path.join(root, 'public/lore/text'), { recursive: true });
  fs.writeFileSync(path.join(root, 'public/lore/text/index.html'), page(d));
  fs.writeFileSync(path.join(root, 'public/llms.txt'), llms(d));
  const ip = path.join(root, 'public/lore/index.html');
  const html = fs.readFileSync(ip, 'utf8');
  const re = /<!--static-lore-->[\s\S]*?<!--\/static-lore-->/;
  if (!re.test(html)) throw new Error('в lore/index.html нет меток <!--static-lore-->');
  const block = `<!--static-lore--><article class="static-lore" id="static-lore"><h1>Лор НДН — чат «Не для нью»</h1>`
    + `<p><a href="/lore/text/">Лор текстом на одной странице</a></p>\n${loreHtml(d, 2)}</article><!--/static-lore-->`;
  fs.writeFileSync(ip, html.replace(re, () => block));
  return { books: d.books.length, people: d.people.length, dict: d.dict.length };
}
