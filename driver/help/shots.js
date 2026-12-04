#!/usr/bin/env node
/* Скриншоты приложения для инструкции водителя (help/img/<язык>/*.jpg + boxes.json с координатами кнопок).
   Сервер Google заменён заглушкой с тестовыми данными. Запуск: node driver/help/shots.js [ru de ...]
   Нужен Playwright с Chromium. После съёмки: node driver/help/build.js */
const { chromium } = require('playwright');
const path = require('path'), fs = require('fs');
const ROOT = path.resolve(__dirname, '..', '..');           // корень сайта (в нём папка driver)
const LANGS = { ru: 'ru-RU', uk: 'uk-UA', pl: 'pl-PL', en: 'en-GB', de: 'de-DE', hu: 'hu-HU', ro: 'ro-RO', cs: 'cs-CZ' };
const NAMES = { ru: 'Андрей', uk: 'Андрій' };               // имя водителя из таблицы диспетчера
const SELS = ['#bindCode','#bindBtn','.langs','.a-start','.a-end','.a-load','.a-unload','.a-fuel','#evOdo','#evSave','#addCam','#addGal','#evLiters','#evAdblue','#cloudBtn','#tfixBtn','#evTime','#statsBtn','#rulesBtn','#accBtn','#status','#log','#gps','#thumbs','#aPend','#accDlg .langs','#unbindBtn','#stTiles','#toast'];
const H = 3600e3, D = 24 * H;
const T0 = new Date('2026-12-04T06:30:00+01:00').getTime();

async function run(lang) {
  const OUT = path.join(__dirname, 'img', lang); fs.mkdirSync(OUT, { recursive: true });
  const BOX = {};
  // прошлые смены за 10 дней — чтобы статистика была не пустой
  const stored = []; let odo = 448900, n = 0;
  for (let d = 10; d >= 1; d--) {
    if (d === 6 || d === 7) continue;
    const day = T0 - d * D;
    const add = (type, h, extra = {}) => { odo += type === 'start' ? 0 : 40 + (n * 37) % 90; stored.push({ id: 'h' + (++n), type, ts: new Date(day + h * H).toISOString(), odometer: odo, liters: 0, adblue: 0, place: '', photoCount: 0, ...extra }); };
    add('start', 0); add('load', 1, { place: 'Дрезден, Германия', photoCount: 2 }); add('unload', 5, { place: 'Лейпциг, Германия', photoCount: 1 });
    if (d % 3 === 0) add('fuel', 7, { liters: 410, adblue: 25, place: 'Хемниц, Германия', photoCount: 1 });
    add('end', 10.5);
  }
  odo += 10;

  function state() {
    const marks = stored.filter(e => e.type === 'start' || e.type === 'end').sort((a, b) => a.ts < b.ts ? -1 : 1);
    const last = marks[marks.length - 1];
    const shifts = []; let cur = null;
    marks.forEach(m => { if (m.type === 'start') { cur = { start: m.ts, end: null }; shifts.push(cur); } else if (cur) { cur.end = m.ts; cur = null; } });
    const lastOdo = stored.reduce((m, e) => Math.max(m, e.odometer), 0);
    return { plate: 'AA1234BB', driver: NAMES[lang] || 'Andrii', lastOdo, shift: last && last.type === 'start' ? { ts: last.ts, odometer: last.odometer } : null, shifts };
  }
  const PLACES = { load: 'Дрезден, Германия', unload: 'Прага, Чехия', fuel: 'Дрезден, Германия' };


  const b = await chromium.launch({ args: ['--lang=' + LANGS[lang]], env: { ...process.env, LANG: LANGS[lang].replace('-', '_') + '.UTF-8', LANGUAGE: lang } });
  const ctx = await b.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    locale: LANGS[lang], timezoneId: 'Europe/Berlin', serviceWorkers: 'block',
    geolocation: { latitude: 51.0504, longitude: 13.7373, accuracy: 8 }, permissions: ['geolocation'],
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36',
  });
  await ctx.route('https://app.test/**', r => {
    let u = new URL(r.request().url()).pathname; if (u.endsWith('/')) u += 'index.html';
    if (u.endsWith('config.js')) return r.fulfill({ contentType: 'text/javascript', body: "window.APP_CONFIG={api:'https://script.google.com/x/exec'}" });
    r.fulfill({ path: ROOT + u, contentType: { '.js': 'text/javascript', '.html': 'text/html', '.svg': 'image/svg+xml' }[path.extname(u)] || 'text/plain' });
  });
  let offline = false;
  await ctx.route('https://script.google.com/**', r => {
    if (offline) return r.abort('internetdisconnected');
    const q = JSON.parse(r.request().postData());
    const ok = o => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, ...o }) });
    if (q.action === 'events') {
      const places = {}, photos = {};
      q.events.forEach(e => {
        if (stored.some(s => s.id === e.id)) return;
        const place = PLACES[e.type] || '';
        if (place) places[e.id] = place;
        if ((e.photos || []).length) photos[e.id] = e.photos.length;
        stored.push({ id: e.id, type: e.type, ts: e.ts, odometer: e.odometer, liters: e.liters || 0, adblue: e.adblue || 0, place, photoCount: (e.photos || []).length });
      });
      return ok({ saved: q.events.map(e => e.id), places, photos, state: state() });
    }
    if (q.action === 'history') return ok({ events: stored, state: state() });
    return ok({ ...state(), state: state() });
  });

  await ctx.addInitScript(l => { try { localStorage.setItem('ds-lang', l); } catch {} }, lang);
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.clock.install({ time: T0 });
  const shot = async (name, opts = {}, toast = false) => { await p.waitForTimeout(400); await p.evaluate(v => { document.getElementById('toast').style.visibility = v ? '' : 'hidden'; }, toast); BOX[name] = await p.evaluate(sels => { const o = {}; const W = innerWidth, Hh = innerHeight; sels.forEach(s => { const el = document.querySelector(s); if (!el) return; const r = el.getBoundingClientRect(); if (!r.width || r.bottom < 0 || r.top > Hh || getComputedStyle(el).visibility === 'hidden') return; o[s] = [r.left / W * 100, r.top / Hh * 100, r.width / W * 100, r.height / Hh * 100].map(v => +v.toFixed(1)); }); return o; }, SELS); await p.screenshot({ path: `${OUT}/${name}.jpg`, type: 'jpeg', quality: 82, ...opts });  };
  const fwd = async ms => { await p.clock.fastForward(ms); };
  const openEv = async type => { await p.click(`.act[data-type=${type}]`); await p.waitForSelector('#evDlg[open]'); await p.waitForTimeout(700); };

  // 1. подключение
  await p.goto('https://app.test/driver/');
  await p.waitForSelector('#bindView:not([hidden])');
  await p.fill('#bindCode', 'AB23CD');
  await shot('01-connect');
  await p.click('#bindBtn');
  await p.waitForSelector('#mainView:not([hidden])');
  await p.waitForTimeout(800);
  await shot('02-main');

  // 2. начать смену
  await openEv('start');
  await p.fill('#evOdo', String(odo));
  await shot('03-start');
  await p.click('#evSave'); await p.waitForTimeout(1200);
  await fwd(40 * 60e3);
  await shot('04-shift');

  // 3. загрузка с фото
  await fwd(50 * 60e3);
  await openEv('load');
  await p.fill('#evOdo', String(odo + 38));
  await shot('05-load');
  // фото груза
  const img = await b.newPage({ viewport: { width: 400, height: 300 } });
  await img.setContent('<body style="margin:0;background:linear-gradient(#8ab,#cde);display:grid;place-items:center;height:300px;font:150px sans-serif">📦</body>');
  const buf = await img.screenshot({ type: 'jpeg' }); await img.close();
  await p.setInputFiles('#photoCam', { name: 'cargo.jpg', mimeType: 'image/jpeg', buffer: buf });
  await p.waitForTimeout(1200);
  await p.setInputFiles('#photoCam', { name: 'doc.jpg', mimeType: 'image/jpeg', buffer: buf });
  await p.waitForTimeout(1200);
  await shot('06-load-photo');
  await p.click('#evSave'); await p.waitForTimeout(1500);

  // 4. разгрузка
  await fwd(3 * H);
  await openEv('unload');
  await p.fill('#evOdo', String(odo + 190));
  await p.click('#evSave'); await p.waitForTimeout(1500);

  // 5. заправка
  await fwd(H);
  await openEv('fuel');
  await p.fill('#evOdo', String(odo + 251));
  await p.fill('#evLiters', '385');
  await p.fill('#evAdblue', '20');
  await shot('07-fuel');
  await p.click('#evSave'); await p.waitForTimeout(1500);

  // 6. нет интернета → облако с цифрой
  offline = true;
  await fwd(2 * H);
  await openEv('unload');
  await p.fill('#evOdo', String(odo + 330));
  await p.click('#evSave'); await p.waitForTimeout(1500);
  await shot('08-offline', {}, true);
  offline = false;
  await p.click('#cloudBtn'); await p.waitForTimeout(1500);
  await shot('09-sent', {}, true);

  // 7. закончить смену + время по тахографу
  await fwd(H);
  await openEv('end');
  await p.fill('#evOdo', String(odo + 352));
  await shot('10-end');
  await p.click('#tfixBtn'); await p.waitForTimeout(400);
  await shot('11-timefix');
  await p.click('#evSave'); await p.waitForTimeout(1500);
  await p.evaluate(() => window.scrollTo(0, 0));
  await shot('12-after-end');

  // 8. журнал
  await p.evaluate(() => document.querySelector('#log').scrollIntoView());
  await shot('13-journal');

  // 9. статистика
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.click('#statsBtn'); await p.waitForTimeout(1500);
  await shot('14-stats');
  await p.click('#statsBack'); await p.waitForTimeout(300);

  // 10. правила
  await p.click('#rulesBtn'); await p.waitForTimeout(800);
  await shot('15-rules');
  await p.click('#rulesBack'); await p.waitForTimeout(300);

  // 11. аккаунт
  await p.click('#accBtn'); await p.waitForTimeout(500);
  await shot('16-account');

  fs.writeFileSync(path.join(OUT, 'boxes.json'), JSON.stringify(BOX)); console.log(lang, errs.length ? errs : 'без ошибок');
  await b.close();
}

(async () => {
  const list = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(LANGS);
  for (const lang of list) await run(lang);
})();
