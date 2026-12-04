#!/usr/bin/env node
/* Сборка инструкции водителя на всех языках.
   template.html + lang/<язык>.js + надписи приложения (../i18n.js) + координаты кнопок (img/<язык>/boxes.json)
   → ../help.html (русский) и ../help.<язык>.html.
   Запуск: node driver/help/build.js   (скриншоты обновляет node driver/help/shots.js) */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const HERE = __dirname, ROOT = path.join(HERE, '..');

// надписи приложения
const ctx = { localStorage: { getItem: () => null }, navigator: { languages: ['ru'] }, document: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'i18n.js'), 'utf8') + ';this.I18N = I18N; this.LANGS = LANGS;', ctx);
const { I18N, LANGS } = ctx;

const ORDER = Object.keys(LANGS);                      // ru, uk, pl, en, de, hu, ro, cs
const file = l => l === 'ru' ? 'help.html' : `help.${l}.html`;
const tpl = fs.readFileSync(path.join(HERE, 'template.html'), 'utf8');
const plain = s => String(s).replace(/<[^>]+>/g, '').replace(/"/g, '&quot;');

// на общей ссылке help.html — переход на язык, выбранный в приложении (или язык телефона)
const redirect = `<script>(function () {
  if (/[?&]l\\b/.test(location.search)) return;
  var L = ${JSON.stringify(ORDER)}, s = null;
  try { s = localStorage.getItem('ds-lang'); } catch (e) {}
  var c = s;
  if (!c || L.indexOf(c) < 0) {
    c = 'en';
    var ls = navigator.languages || [navigator.language || ''];
    for (var i = 0; i < ls.length; i++) {
      var x = String(ls[i]).slice(0, 2).toLowerCase(); if (x === 'ua') x = 'uk'; if (x === 'cz') x = 'cs';
      if (L.indexOf(x) >= 0) { c = x; break; }
    }
  }
  if (c !== 'ru') location.replace('help.' + c + '.html' + location.hash);
})();</script>`;

let problems = 0;
for (const lang of ORDER) {
  const src = path.join(HERE, 'lang', lang + '.js');
  if (!fs.existsSync(src)) { console.warn('нет перевода:', lang); problems++; continue; }
  delete require.cache[require.resolve(src)];
  const T = require(src);
  const A = I18N[lang];
  const boxFile = path.join(HERE, 'img', lang, 'boxes.json');
  const B = fs.existsSync(boxFile) ? JSON.parse(fs.readFileSync(boxFile, 'utf8')) : {};
  const [q1, q2] = T.quotes;
  const app = k => { const v = A[k] ?? I18N.ru[k]; if (v == null) { console.warn(lang, 'нет надписи', k); problems++; } return String(v ?? k); };
  const box = (shot, sel) => {
    const b = B[shot] || {};
    if (sel === '@photos') {               // только сами фото, без кнопок «Камера/Галерея»
      const t = b['#thumbs'], c = b['#addCam'];
      return t && c ? [t[0], t[1], +(c[0] - t[0] - 1.5).toFixed(1), t[3]] : null;
    }
    return b[sel];
  };
  const mk = (shot, sel, n, style) => {
    const r = box(shot, sel);
    if (!r) { console.warn(lang, 'нет координат', shot, sel); problems++; return ''; }
    const st = `left:${r[0]}%;top:${r[1]}%;width:${r[2]}%;height:${r[3]}%` + (style === 'black' ? ';border-color:#111;box-shadow:none;animation:none' : '');
    return `<i class="mk"${n && n !== '-' ? ` data-n="${n}"` : ''} style="${st}"></i>`;
  };
  const langs = ORDER.map(l => `<a href="${file(l)}${l === 'ru' ? '?l' : ''}"${l === lang ? ' class="on" aria-current="page"' : ''} lang="${l}">${LANGS[l]}</a>`).join('');

  const fill = s => s.replace(/\{\{([^{}]+)\}\}/g, (m, expr) => {
    const [op, ...a] = expr.split(':');
    switch (op) {
      case 'app': return app(a[0]);
      case 'q': return q1 + app(a[0]) + q2;
      case 'b': return `<span class="btnlike b-${a[0]}">${app(a[1])}</span>`;
      case 'img': return `help/img/${lang}/${a[0]}.jpg`;
      case 'mk': return mk(a[0], a[1], a[2], a[3]);
      case 'plain': return plain(fill(T[a[0]] ?? ''));
      case 'htmlLang': return lang;
      case 'langs': return langs;
      case 'redirect': return lang === 'ru' ? redirect : '';
      default:
        if (T[op] == null) { console.warn(lang, 'нет текста', op); problems++; return m; }
        return fill(String(T[op]));
    }
  });
  const out = fill(tpl);
  fs.writeFileSync(path.join(ROOT, file(lang)), out);
  console.log('✓', file(lang));
}
if (problems) { console.warn('предупреждений:', problems); process.exitCode = 1; }
