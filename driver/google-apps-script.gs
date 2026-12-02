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
 */

const APP_URL = 'https://svietashovanton.github.io/driver/';

const CARS = 'Автомобили';
const CAR_HEAD = ['Госномер', 'Водитель', 'Код', 'Активен', 'Ссылка для установки', 'Статус', 'Одометр, км', 'Последняя запись'];
const C = { plate: 1, driver: 2, code: 3, active: 4, link: 5, status: 6, odo: 7, last: 8 };

const LOG = 'Журнал';
const LOG_HEAD = ['Дата и время', 'Событие', 'Одометр, км', 'Госномер', 'Водитель', 'Широта', 'Долгота',
                  'Точность GPS, м', 'Карта', 'Получено сервером', 'Код', 'ID', 'Дизель, л', 'AdBlue, л'];
const L = { ts: 1, type: 2, odo: 3, code: 11, id: 12 };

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
      const saved = saveEvents_(car, req.events || []);
      return out({ ok: true, saved: saved, state: state_(car) });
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
  const have = new Set(n > 0 ? sh.getRange(2, L.id, n, 1).getValues().map(r => r[0]) : []);
  const now = new Date();
  const saved = [], rows = [];
  events.forEach(ev => {
    if (!ev || !ev.id || !LABELS[ev.type]) return;
    saved.push(ev.id);
    if (have.has(ev.id)) return; // повторная отправка — уже записано
    have.add(ev.id);
    const hasGeo = typeof ev.lat === 'number' && typeof ev.lon === 'number';
    rows.push([
      new Date(ev.ts), LABELS[ev.type], Number(ev.odometer),
      car.plate, car.driver,                         // госномер и водитель — из таблицы, а не с телефона
      hasGeo ? ev.lat : '', hasGeo ? ev.lon : '', ev.accuracy != null ? ev.accuracy : '',
      hasGeo ? 'https://maps.google.com/?q=' + ev.lat + ',' + ev.lon : '',
      now, car.code, ev.id,
      ev.type === 'fuel' && Number(ev.liters) > 0 ? Number(ev.liters) : '',
      ev.type === 'fuel' && Number(ev.adblue) > 0 ? Number(ev.adblue) : '',
    ]);
  });
  if (rows.length) {
    rows.sort((a, b) => a[0] - b[0]);
    const start = sh.getLastRow() + 1;
    sh.getRange(start, 1, rows.length, LOG_HEAD.length).setValues(rows);
    sh.getRange(start, 1, rows.length, 1).setNumberFormat('dd.MM.yyyy HH:mm');
    sh.getRange(start, 10, rows.length, 1).setNumberFormat('dd.MM.yyyy HH:mm:ss');
  }
  return saved;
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
    .addToUi();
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
