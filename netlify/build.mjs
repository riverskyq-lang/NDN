// Шаг сборки на Netlify (netlify.toml → [build] command). Ничего не собирает, только:
//  1) ставит в public/casino/sw.js версию кеша по номеру коммита — установленное казино (PWA) обновляет офлайн-кеш само;
//  2) дописывает в список CORE того же файла js/css казино, которые туда забыли добавить;
//  3) делает текстовую версию лора для Google и ИИ (netlify/lore-static.mjs);
//  4) собирает новеллу public/novella/index.html из dev/novella/ (сценарий + шаблон).
import fs from 'node:fs';
import { buildLoreStatic } from './lore-static.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const swPath = path.join(root, 'public/casino/sw.js');
let sw = fs.readFileSync(swPath, 'utf8');
const ver = (process.env.COMMIT_REF || Date.now().toString(36)).slice(0, 10);
sw = sw.replace(/const CACHE = '[^']*';/, `const CACHE = 'ndn-${ver}';`);

const have = new Set([...sw.matchAll(/'([^']+)'/g)].map((m) => m[1]));
const missing = [];
for (const dir of ['assets/js', 'assets/css']) {
  for (const f of fs.readdirSync(path.join(root, 'public/casino', dir))) {
    const rel = `${dir}/${f}`;
    if (/\.(js|css)$/.test(f) && !have.has(rel)) missing.push(rel);
  }
}
if (missing.length) sw = sw.replace('const CORE = [', 'const CORE = [\n' + missing.map((m) => `  '${m}',`).join('\n'));
fs.writeFileSync(swPath, sw);
console.log('лор текстом:', JSON.stringify(buildLoreStatic(root)));
await import('../dev/novella/build.mjs');
console.log(`sw.js: CACHE = ndn-${ver}${missing.length ? '; добавлены в CORE: ' + missing.join(', ') : ''}`);
