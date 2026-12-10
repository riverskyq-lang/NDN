// Собирает public/novella/index.html: вставляет dev/novella/story.txt в dev/novella/template.html.
// Запуск: node dev/novella/build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const story = fs.readFileSync(path.join(here, 'story.txt'), 'utf8').replace(/\r\n/g, '\n');
if (/<\/script/i.test(story)) throw new Error('В сценарии не должно быть </script>');
const tpl = fs.readFileSync(path.join(here, 'template.html'), 'utf8');
const out = path.join(here, '../../public/novella/index.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, tpl.replace('__STORY__', () => story));
console.log('public/novella/index.html собран:', story.split('\n').length, 'строк сценария');
