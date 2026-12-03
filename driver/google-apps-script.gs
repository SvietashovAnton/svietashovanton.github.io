/**
 * Облачная база для приложения «Смена водителя» — Google Таблица.
 *
 * УСТАНОВКА (один раз, ~5 минут):
 * 1. Создайте новую Google Таблицу → Расширения → Apps Script.
 * 2. Удалите всё в редакторе, вставьте этот файл, нажмите «Сохранить».
 * 3. Обновите вкладку с таблицей — появится меню «🚚 Водители» → «Подготовить таблицу».
 * 4. В Apps Script: Развертывание → Новое развертывание → тип «Веб-приложение»,
 *    «Выполнять от имени»: Я, «У кого есть доступ»: Все → Развернуть → разрешить доступ.
 *    Скопируйте URL вида https://script.google.com/macros/s/…/exec и вставьте его
 *    в файл driver/config.js (поле api).
 *
 * ДОБАВЛЕНИЕ АВТОМОБИЛЯ:
 * - Лист «Автомобили»: впишите госномер и водителя в новую строку.
 * - Меню «🚚 Водители» → «Создать коды и ссылки» — появятся код и персональная ссылка.
 * - Отправьте ссылку водителю (Viber/Telegram/SMS). Он открывает её на телефоне и
 *   добавляет на главный экран — приложение уже привязано к его автомобилю.
 * - Снимите галочку «Активен», чтобы отключить телефон от автомобиля.
 *
 * ФОТО (чеки заправок, документы разгрузки) сохраняются на Google Диск владельца таблицы
 * в папку «Смена водителя — фото» / <госномер>; ссылки — в колонке «Фото» журнала.
 * НАСЕЛЁННЫЙ ПУНКТ для загрузки/разгрузки определяется по GPS геокодером Google.
 * После обновления скрипта Google попросит заново разрешить доступ (Диск, Карты) — это нормально.
 */

const APP_URL = 'https://svietashovanton.github.io/driver/';

const CARS = 'Автомобили';
const CAR_HEAD = ['Госномер', 'Водитель', 'Код', 'Активен', 'Ссылка для установки', 'Статус', 'Одометр, км', 'Последняя запись'];
const C = { plate: 1, driver: 2, code: 3, active: 4, link: 5, status: 6, odo: 7, last: 8 };

const LOG = 'Журнал';
const LOG_HEAD = ['Дата и время', 'Событие', 'Одометр, км', 'Госномер', 'Водитель', 'Широта', 'Долгота',
                  'Точность GPS, м', 'Карта', 'Получено сервером', 'Код', 'ID', 'Дизель, л', 'AdBlue, л',
                  'Населённый пункт', 'Фото', 'Нажато в приложении (время исправлено)'];
const L = { ts: 1, type: 2, odo: 3, code: 11, id: 12, liters: 13, adblue: 14, place: 15, photos: 16, pressed: 17 };
const PLACE_TYPES = { load: true, unload: true, fuel: true };    // для каких событий определять населённый пункт
const PHOTO_TYPES = { fuel: true, unload: true, load: true };    // к каким событиям можно прикладывать фото (до 3)

const LABELS = { start: 'Начало смены', end: 'Конец смены', load: 'Загрузка', unload: 'Разгрузка', fuel: 'Заправка' };

/* ===================== API для приложения ===================== */

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, error: 'bad_request' }); }
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    setup_();
    const car = findCar_(req.code);
    if (!car) return out({ ok: false, error: 'not_found', message: 'Код не найден' });
    if (!car.active) return out({ ok: false, error: 'disabled', message: 'Автомобиль отключён' });

    if (req.action === 'activate' || req.action === 'state') {
      return out({ ok: true, plate: car.plate, driver: car.driver, state: state_(car) });
    }
    if (req.action === 'events') {
      const r = saveEvents_(car, req.events || []);
      try { carSheet_(car.plate); } catch (err) { /* лист машины — удобство, запись важнее */ }
      return out({ ok: true, saved: r.saved, places: r.places, photos: r.photos, photoErr: r.photoErr, state: state_(car) });
    }
    if (req.action === 'history') {
      return out({ ok: true, events: history_(car, Math.min(Number(req.days) || 70, 400)), state: state_(car) });
    }
    return out({ ok: false, error: 'bad_action' });
  } catch (err) {
    return out({ ok: false, error: 'server', message: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function doGet() {
  return out({ ok: true, service: 'driver-shift' });
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ===================== Логика ===================== */

function findCar_(code) {
  code = String(code || '').trim().toUpperCase();
  if (!code) return null;
  const sh = sheet_(CARS);
  const n = sh.getLastRow() - 1;
  if (n < 1) return null;
  const vals = sh.getRange(2, 1, n, CAR_HEAD.length).getValues();
  for (let i = 0; i < n; i++) {
    if (String(vals[i][C.code - 1]).trim().toUpperCase() === code) {
      const a = vals[i][C.active - 1];
      return {
        row: i + 2, code: code,
        plate: String(vals[i][C.plate - 1]), driver: String(vals[i][C.driver - 1]),
        active: a === true || String(a).toLowerCase() === 'да',
      };
    }
  }
  return null;
}

function saveEvents_(car, events) {
  const sh = sheet_(LOG);
  const n = sh.getLastRow() - 1;
  const ids = n > 0 ? sh.getRange(2, L.id, n, 1).getValues().map(r => r[0]) : [];
  const have = new Map(ids.map((id, i) => [id, i + 2]));   // ID → номер строки
  const now = new Date();
  const saved = [], rows = [], places = {}, photos = {}, photoErr = {};
  // фото не должны мешать записи события: при ошибке Диска строка сохраняется, фото ждут на телефоне
  const tryPhotos = ev => {
    if (!PHOTO_TYPES[ev.type] || !(ev.photos || []).length) return [];
    try { return savePhotos_(car, ev); } catch (err) { photoErr[ev.id] = String(err).slice(0, 300); return null; }
  };
  events.forEach(ev => {
    if (!ev || !ev.id || !LABELS[ev.type]) return;
    saved.push(ev.id);
    if (have.has(ev.id)) {                 // повторная отправка — строка уже есть
      if ((ev.photos || []).length && have.get(ev.id) > 1) {      // телефон досылает фото, которые раньше не удалось сохранить
        const cell = sh.getRange(have.get(ev.id), L.photos);
        if (!/^https?:/.test(String(cell.getValue()))) {
          const urls = tryPhotos(ev);
          if (urls) { cell.setValue(urls.join('\n')); photos[ev.id] = urls.length; }
        } else photos[ev.id] = String(cell.getValue()).split('\n').length;
      }
      return;
    }
    have.set(ev.id, -1);
    const hasGeo = typeof ev.lat === 'number' && typeof ev.lon === 'number';
    const place = hasGeo && PLACE_TYPES[ev.type] ? place_(ev.lat, ev.lon) : '';
    let urls = tryPhotos(ev);
    if (urls === null) urls = ['⚠ Фото не сохранены, ждут на телефоне: ' + photoErr[ev.id]];
    if (place) places[ev.id] = place;
    if (urls.length && !photoErr[ev.id]) photos[ev.id] = urls.length;
    rows.push([
      new Date(ev.ts), LABELS[ev.type], Number(ev.odometer),
      car.plate, car.driver,                         // госномер и водитель — из таблицы, а не с телефона
      hasGeo ? ev.lat : '', hasGeo ? ev.lon : '', ev.accuracy != null ? ev.accuracy : '',
      hasGeo ? 'https://maps.google.com/?q=' + ev.lat + ',' + ev.lon : '',
      now, car.code, ev.id,
      ev.type === 'fuel' && Number(ev.liters) > 0 ? Number(ev.liters) : '',
      ev.type === 'fuel' && Number(ev.adblue) > 0 ? Number(ev.adblue) : '',
      place, urls.join('\n'),
      ev.pressed ? new Date(ev.pressed) : '',      // водитель указал время из тахографа — здесь реальное время нажатия
    ]);
  });
  if (rows.length) {
    rows.sort((a, b) => a[0] - b[0]);
    const start = sh.getLastRow() + 1;
    sh.getRange(start, 1, rows.length, LOG_HEAD.length).setValues(rows);
    sh.getRange(start, 1, rows.length, 1).setNumberFormat('dd.MM.yyyy HH:mm');
    sh.getRange(start, 10, rows.length, 1).setNumberFormat('dd.MM.yyyy HH:mm:ss');
    sh.getRange(start, L.pressed, rows.length, 1).setNumberFormat('dd.MM.yyyy HH:mm');
  }
  return { saved: saved, places: places, photos: photos, photoErr: photoErr };
}

/** Населённый пункт по координатам (геокодер Google, ответ на русском, кэш 6 ч). */
function place_(lat, lon) {
  try {
    const cache = CacheService.getScriptCache();
    const key = 'geo_' + lat.toFixed(3) + '_' + lon.toFixed(3);
    const hit = cache.get(key);
    if (hit !== null) return hit;
    const r = Maps.newGeocoder().setLanguage('ru').reverseGeocode(lat, lon);
    let city = '', area = '', country = '';
    if (r.status === 'OK') {
      r.results.forEach(res => res.address_components.forEach(a => {
        const t = a.types;
        if (!city && (t.indexOf('locality') >= 0 || t.indexOf('postal_town') >= 0)) city = a.long_name;
        if (!area && t.indexOf('administrative_area_level_2') >= 0) area = a.long_name;
        if (!country && t.indexOf('country') >= 0) country = a.long_name;
      }));
    }
    const s = [city || area, country].filter(String).join(', ');
    cache.put(key, s, 21600);
    return s;
  } catch (err) {
    return '';
  }
}

/** Сохраняет до 3 фото события на Google Диск, возвращает ссылки. */
function savePhotos_(car, ev) {
  const list = (ev.photos || []).slice(0, 3);
  if (!list.length) return [];
  const folder = photoFolder_(car.plate);
  const stamp = Utilities.formatDate(new Date(ev.ts), Session.getScriptTimeZone(), 'yyyy-MM-dd_HH-mm');
  return list.map((d, i) => {
    const b64 = String(d).replace(/^data:image\/[a-z]+;base64,/, '');
    const blob = Utilities.newBlob(Utilities.base64Decode(b64), 'image/jpeg',
      stamp + '_' + LABELS[ev.type] + '_' + Number(ev.odometer) + 'км_' + (i + 1) + '.jpg');
    return folder.createFile(blob).getUrl();
  });
}

function photoFolder_(plate) {
  const props = PropertiesService.getScriptProperties();
  let root = null;
  try { const id = props.getProperty('PHOTO_ROOT'); if (id) root = DriveApp.getFolderById(id); } catch (err) { root = null; }
  if (!root || root.isTrashed()) {
    root = DriveApp.createFolder('Смена водителя — фото');
    props.setProperty('PHOTO_ROOT', root.getId());
  }
  const name = plate || 'Без номера';
  const it = root.getFoldersByName(name);
  return it.hasNext() ? it.next() : root.createFolder(name);
}

/** События автомобиля за последние N дней — для статистики в приложении. */
function history_(car, days) {
  const sh = sheet_(LOG);
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  const v = sh.getRange(2, 1, n, LOG_HEAD.length).getValues();
  const since = Date.now() - days * 24 * 3600e3;
  const byLabel = {};
  Object.keys(LABELS).forEach(k => { byLabel[LABELS[k]] = k; });
  const res = [];
  v.forEach(r => {
    if (String(r[L.code - 1]) !== car.code || !byLabel[r[L.type - 1]]) return;
    const t = new Date(r[L.ts - 1]);
    if (isNaN(t) || t.getTime() < since) return;
    res.push({
      id: String(r[L.id - 1]), type: byLabel[r[L.type - 1]], ts: t.toISOString(), odometer: Number(r[L.odo - 1]),
      liters: Number(r[L.liters - 1]) || 0, adblue: Number(r[L.adblue - 1]) || 0,
      place: String(r[L.place - 1] || ''), photoCount: /^https?:/.test(String(r[L.photos - 1])) ? String(r[L.photos - 1]).split('\n').length : 0,
      pressed: r[L.pressed - 1] instanceof Date ? r[L.pressed - 1].toISOString() : undefined,
    });
  });
  return res;
}

/** Текущее состояние автомобиля: последний одометр и открытая смена. */
function state_(car) {
  const sh = sheet_(LOG);
  const n = sh.getLastRow() - 1;
  let lastOdo = null, shift, lastTs = null;
  const marks = [], since = Date.now() - 9 * 24 * 3600e3;   // начала/концы смен за 9 дней — для подсчёта коротких пауз
  if (n > 0) {
    const v = sh.getRange(2, 1, n, L.code).getValues();
    for (let i = n - 1; i >= 0; i--) {
      if (String(v[i][L.code - 1]) !== car.code) continue;
      const odo = Number(v[i][L.odo - 1]), type = v[i][L.type - 1];
      if (lastOdo === null || odo > lastOdo) lastOdo = odo;
      if (!lastTs) lastTs = v[i][L.ts - 1];
      const t = new Date(v[i][L.ts - 1]);
      if ((type === LABELS.start || type === LABELS.end) && t.getTime() >= since) marks.push({ type: type, ts: t.toISOString() });
      if (shift === undefined) {
        if (type === LABELS.end) shift = null;
        else if (type === LABELS.start) shift = { ts: new Date(v[i][L.ts - 1]).toISOString(), odometer: odo };
      }
    }
  }
  shift = shift || null;
  // сводка для диспетчера на листе «Автомобили»
  const cs = sheet_(CARS);
  cs.getRange(car.row, C.status, 1, 3).setValues([[
    shift ? 'На смене с ' + Utilities.formatDate(new Date(shift.ts), Session.getScriptTimeZone(), 'dd.MM HH:mm') : 'Не на смене',
    lastOdo === null ? '' : lastOdo, lastTs || '',
  ]]);
  cs.getRange(car.row, C.last).setNumberFormat('dd.MM.yyyy HH:mm');
  const shifts = []; let cur = null;
  marks.sort((a, b) => a.ts < b.ts ? -1 : 1).forEach(m => {
    if (m.type === LABELS.start) { cur = { start: m.ts, end: null }; shifts.push(cur); }
    else if (cur) { cur.end = m.ts; cur = null; }
  });
  return { plate: car.plate, driver: car.driver, lastOdo: lastOdo, shift: shift, shifts: shifts };
}

/* ===================== Таблица и меню ===================== */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('🚚 Водители')
    .addItem('Подготовить таблицу', 'setupMenu')
    .addItem('Создать коды и ссылки', 'generateCodes')
    .addItem('Листы «Журнал <номер>» для всех машин', 'carSheetsMenu')
    .addToUi();
}

/* ---------- отдельный лист на каждую машину ----------
   «Журнал AA1234BB» — показывает только строки этой машины из общего «Журнала» (формула FILTER).
   Данные хранятся в одном месте; лист машины обновляется сам и создаётся при первой записи машины. */
const CAR_LOG_PREFIX = 'Журнал ';

function carSheetName_(plate) {
  return CAR_LOG_PREFIX + String(plate).replace(/[\[\]\*\?\/\\:']/g, '').trim();
}

function carSheet_(plate) {
  if (!String(plate || '').trim()) return null;
  const ss = SpreadsheetApp.getActiveSpreadsheet(), name = carSheetName_(plate);
  let sh = ss.getSheetByName(name);
  if (sh) return sh;
  sh = ss.insertSheet(name, ss.getSheets().length);
  const w = LOG_HEAD.length, last = colLetter_(w);
  sh.getRange(1, 1, 1, w).setValues([LOG_HEAD]).setFontWeight('bold').setBackground('#e8eef9');
  sh.setFrozenRows(1);
  const q = String(plate).replace(/"/g, '""');
  sh.getRange(2, 1).setFormula(
    '=IFERROR(FILTER(\'' + LOG + '\'!A2:' + last + ', \'' + LOG + '\'!D2:D="' + q + '"), "Записей пока нет")');
  sh.getRange('A2:A').setNumberFormat('dd.MM.yyyy HH:mm');
  sh.getRange(2, 10, sh.getMaxRows() - 1, 1).setNumberFormat('dd.MM.yyyy HH:mm:ss');
  sh.getRange(2, L.pressed, sh.getMaxRows() - 1, 1).setNumberFormat('dd.MM.yyyy HH:mm');
  return sh;
}

function colLetter_(n) {
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s;
  return s;
}

function carSheetsMenu() {
  setup_();
  const sh = sheet_(CARS), n = sh.getLastRow() - 1;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let made = 0;
  if (n > 0) sh.getRange(2, C.plate, n, 1).getValues().forEach(r => {
    const plate = String(r[0]).trim();
    if (plate && !ss.getSheetByName(carSheetName_(plate))) { carSheet_(plate); made++; }
  });
  SpreadsheetApp.getUi().alert(made ? 'Создано листов: ' + made + '.' : 'Листы для всех машин уже есть.');
}

function setupMenu() { setup_(); SpreadsheetApp.getUi().alert('Готово: листы «Автомобили» и «Журнал» созданы.'); }

function sheet_(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(name) || setup_() || ss.getSheetByName(name);
}

function setup_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  [[CARS, CAR_HEAD], [LOG, LOG_HEAD]].forEach(([name, head]) => {
    let sh = ss.getSheetByName(name);
    // таблица от прошлой версии: обновить заголовок (новые/переименованные колонки)
    if (sh && sh.getRange(1, 1, 1, head.length).getValues()[0].join('|') !== head.join('|')) {
      sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#e8eef9');
    }
    if (!sh) {
      sh = ss.insertSheet(name);
      sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#e8eef9');
      sh.setFrozenRows(1);
    }
  });
}

/** Для строк «Автомобили», где указан госномер, но нет кода: создаёт код, галочку «Активен» и ссылку. */
function generateCodes() {
  setup_();
  const sh = sheet_(CARS);
  const n = sh.getLastRow() - 1;
  if (n < 1) return SpreadsheetApp.getUi().alert('Впишите госномер и водителя в лист «Автомобили».');
  const v = sh.getRange(2, 1, n, CAR_HEAD.length).getValues();
  const used = new Set(v.map(r => String(r[C.code - 1]).toUpperCase()).filter(String));
  let made = 0;
  v.forEach((r, i) => {
    if (!String(r[C.plate - 1]).trim() || String(r[C.code - 1]).trim()) return;
    let code;
    do { code = randomCode_(); } while (used.has(code));
    used.add(code);
    const row = i + 2;
    sh.getRange(row, C.code).setValue(code);
    sh.getRange(row, C.active).insertCheckboxes().setValue(true);
    sh.getRange(row, C.link).setValue(APP_URL + '?code=' + code);
    made++;
  });
  SpreadsheetApp.getUi().alert(made ? 'Создано кодов: ' + made + '. Отправьте ссылки водителям.' : 'Новых автомобилей без кода нет.');
}

function randomCode_() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // без похожих 0/O, 1/I
  let s = '';
  for (let i = 0; i < 6; i++) s += abc.charAt(Math.floor(Math.random() * abc.length));
  return s;
}

/** Выдать скрипту доступ к Google Диску (фото) и Картам (город по GPS).
 *  Выполнить один раз из редактора: выбрать «authorize» → ▶ Выполнить → разрешить всё. */
function authorize() {
  const root = DriveApp.getRootFolder().getName();
  const city = Maps.newGeocoder().setLanguage('ru').reverseGeocode(52.2297, 21.0122).status;
  Logger.log('Google Диск: доступ есть (' + root + '). Геокодер: ' + city + '. Теперь: Развернуть → Управление развертываниями → ✏️ → Новая версия.');
}
