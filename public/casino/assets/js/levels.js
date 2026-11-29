/* Уровни казино: 50 уровней по заработанному в тапалке. Формула и названия совпадают с сервером
   (netlify/functions/api/lib.mjs), это проверяет dev/apitest.mjs. */
(() => {
  'use strict';
  function nice(n) {
    if (n < 100) return Math.round(n);
    const m = Math.pow(10, Math.floor(Math.log10(n)) - 1);
    return Math.round(n / m) * m;
  }
  const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
  // [с какого уровня, по какой, название]; внутри группы номер римскими цифрами
  const GROUPS = [
    [1, 4, 'Нью'], [5, 14, 'Зелёные записки'], [15, 19, 'Синяя гитара'], [20, 24, 'Хината'], [25, 29, 'Серые вансы'],
    [30, 34, 'Почти лето'], [35, 39, 'Сильно скучаю'], [40, 44, 'Я котэк, ты котэк'], [45, 45, 'Не тру фан'],
    [46, 49, 'Почти не нью'], [50, 50, 'Олд'],
  ];
  function levelName(i) {
    const n = i + 1;
    const g = GROUPS.find((x) => n >= x[0] && n <= x[1]) || GROUPS[GROUPS.length - 1];
    return g[0] === g[1] ? g[2] : g[2] + ' ' + ROMAN[n - g[0]];
  }
  const LEVELS = Array.from({ length: 50 }, (_, i) => ({ name: levelName(i), at: i === 0 ? 0 : nice(3000 * Math.pow(1.42, i - 1)) }));
  // пасхалка: на полпути от 32-го уровня к 33-му вместо названия — «Стрыкало» (в списке уровней её нет)
  const STRYK_AT = nice((LEVELS[31].at + LEVELS[32].at) / 2);
  function indexOf(earned) {
    let i = 0;
    for (let k = 0; k < LEVELS.length; k++) if (earned >= LEVELS[k].at) i = k;
    return i;
  }
  const isStryk = (earned) => indexOf(earned) === 31 && earned >= STRYK_AT;
  const nameOf = (earned) => (isStryk(earned) ? 'Стрыкало' : LEVELS[indexOf(earned)].name);
  self.NDN_LEVELS = { LEVELS, STRYK_AT, indexOf, isStryk, nameOf };
})();
