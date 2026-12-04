/**
 * Облачная база для приложения «Смена водителя» — Google Таблица.
 *
 * Подробная инструкция для владельца: https://svietashovanton.github.io/driver/setup.html
 * После установки выполните меню «🚚 Водители» → «Мастер установки» — он проверит всё и подскажет, что исправить.
 *
 * УСТАНОВКА (один раз, ~5 минут):
 * 1. Создайте новую Google Таблицу → Расширения → Apps Script.
 * 2. Удалите всё в редакторе, вставьте этот файл, нажмите «Сохранить».
 * 3. Обновите вкладку с таблицей — появится меню «🚚 Водители» → «Подготовить таблицу».
 * 4. В Apps Script: Развертывание → Новое развертывание → тип «Веб-приложение»,
 *    «Выполнять от имени»: Я, «У кого есть доступ»: Все → Развернуть → разрешить доступ.
 *    Скопируйте URL вида https://script.google.com/macros/s/…/exec — «Мастер установки» попросит его один раз
 *    и сам добавит в ссылки водителей и диспетчера (config.js менять не нужно).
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
 *
 * МНОГО МАШИН (50–100):
 * - «🚚 Водители» → «Отчёт по машине» — один лист, госномер выбирается в B1.
 * - «Включить автоархив» — 1-го числа записи старше KEEP_MONTHS месяцев уходят в таблицы
 *   «Смена водителя — архив ГГГГ-ММ». Так основная таблица не упирается в лимит Google.
 * - Состояние машин хранится в скрытой колонке «Служебное» листа «Автомобили». Если журнал
 *   правили вручную, выполните «Пересчитать состояние машин».
 *
 * ПРИЛОЖЕНИЕ ДИСПЕТЧЕРА (владелец, диспетчер, экспедитор):
 * - Меню «🚚 Водители» → «Ссылка для диспетчера» — создаётся ключ доступа и ссылка вида
 *   https://svietashovanton.github.io/dispatcher/?key=… (все машины, только чтение).
 * - «Сменить ключ диспетчера» — старые ссылки перестают работать.
 * - После обновления этого файла: Развернуть → Управление развертываниями → ✏️ → Новая версия.
 */

const SCRIPT_VERSION = 21;       // приложения сверяют версию (поле v в ответах) и просят обновить скрипт, если он старее
const APP_URL = 'https://svietashovanton.github.io/driver/';
const SETUP_URL = 'https://svietashovanton.github.io/driver/setup.html';
const CODE_URL = 'https://raw.githubusercontent.com/SvietashovAnton/svietashovanton.github.io/master/driver/google-apps-script.gs';
const ERRORS = 'Ошибки';
const ERR_HEAD = ['Время', 'Действие', 'Ошибка', 'Версия скрипта'];
const ADMIN_URL = 'https://svietashovanton.github.io/dispatcher/';

const CARS = 'Автомобили';
const CAR_HEAD = ['Госномер', 'Водитель', 'Код', 'Активен', 'Ссылка для установки', 'Статус', 'Одометр, км', 'Последняя запись',
                  'Служебное (не менять)'];
const C = { plate: 1, driver: 2, code: 3, active: 4, link: 5, status: 6, odo: 7, last: 8, meta: 9 };
// «Служебное»: состояние машины (последний одометр, начала/концы смен за 9 дней) — чтобы не читать весь журнал на каждый запрос
const MARK_DAYS = 9;
const REPORT = 'Отчёт по машине';
const KEEP_MONTHS = 3;
const DEDUP_ROWS = 10000;          // ≈ 2–3 недели записей при 100 машинах            // в основном журнале — текущий месяц и 3 предыдущих, остальное в архив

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
  // чтение (state, history) идёт без блокировки и параллельно; блокируется только запись событий
  let lock = null;
  try {
    if (req.key !== undefined) return out(admin_(req));    // приложение диспетчера
    const car = findCar_(req.code);
    if (!car) return out({ ok: false, error: 'not_found', message: 'Код не найден' });
    if (!car.active) return out({ ok: false, error: 'disabled', message: 'Автомобиль отключён' });

    if (req.action === 'activate' || req.action === 'state') {
      return out({ ok: true, plate: car.plate, driver: car.driver, state: state_(car) });
    }
    if (req.action === 'events') {
      lock = LockService.getScriptLock();
      lock.waitLock(28000);
      setup_();
      const r = saveEvents_(car, req.events || []);
      return out({ ok: true, saved: r.saved, places: r.places, photos: r.photos, photoErr: r.photoErr, state: state_(car) });
    }
    if (req.action === 'history') {
      return out({ ok: true, events: history_(car, Math.min(Number(req.days) || 70, 400)), state: state_(car) });
    }
    return out({ ok: false, error: 'bad_action' });
  } catch (err) {
    logError_(req && req.action, err);
    return out({ ok: false, error: err.code || 'server', message: String(err.message || err) });
  } finally {
    if (lock) lock.releaseLock();
  }
}

/** Лист «Ошибки»: время, действие, текст ошибки (без персональных данных) — для поддержки. Хранит последние ~1000 строк. */
function logError_(action, err) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sh = ss.getSheetByName(ERRORS);
    if (!sh) {
      sh = ss.insertSheet(ERRORS);
      sh.getRange(1, 1, 1, ERR_HEAD.length).setValues([ERR_HEAD]).setFontWeight('bold').setBackground('#fde2e2');
      sh.setFrozenRows(1);
    }
    sh.appendRow([new Date(), String(action || ''), String(err && err.message || err).slice(0, 500), SCRIPT_VERSION]);
    if (sh.getLastRow() > 1200) sh.deleteRows(2, 200);
  } catch (e) { /* журнал ошибок не должен мешать основной работе */ }
}

function doGet() {
  return out({ ok: true, service: 'driver-shift' });
}

function out(o) {
  o.v = SCRIPT_VERSION;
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
        meta: parseMeta_(vals[i][C.meta - 1]),
      };
    }
  }
  return null;
}

function saveEvents_(car, events) {
  const sh = sheet_(LOG);
  // повторы приходят только для свежих записей (телефон досылает очередь) — проверяем последние DEDUP_ROWS строк,
  // чтобы запись не замедлялась с ростом журнала
  const last = sh.getLastRow(), from = Math.max(2, last - DEDUP_ROWS + 1), n = last - from + 1;
  const ids = n > 0 ? sh.getRange(from, L.id, n, 1).getValues().map(r => r[0]) : [];
  const have = new Map(ids.map((id, i) => [id, i + from]));   // ID → номер строки
  const now = new Date();
  const saved = [], rows = [], places = {}, photos = {}, photoErr = {};
  // фото не должны мешать записи события: при ошибке Диска строка сохраняется, фото ждут на телефоне
  const tryPhotos = ev => {
    if (!PHOTO_TYPES[ev.type] || !(ev.photos || []).length) return [];
    try { return savePhotos_(car, ev); } catch (err) { photoErr[ev.id] = String(err).slice(0, 300); logError_('photos', err); return null; }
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
  if (rows.length) updateCarState_(car, rows);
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

/* ---------- состояние машины (хранится в «Автомобили» → «Служебное») ----------
   meta = { lastOdo, lastTs, marks: [{ t: 's'|'e', ts, odo }] } — начала/концы смен за 9 дней + самая последняя отметка.
   Обновляется при каждой записи; читать весь журнал нужно только один раз (если ячейка пустая). */
function parseMeta_(v) {
  if (!v) return null;
  try { const m = JSON.parse(v); return m && Array.isArray(m.marks) ? m : null; } catch (err) { return null; }
}

function emptyMeta_() { return { lastOdo: null, lastTs: null, marks: [] }; }

function addToMeta_(meta, type, ts, odo) {
  const t = ts instanceof Date ? ts : new Date(ts);
  if (isNaN(t)) return;
  const iso = t.toISOString();
  if (!isNaN(odo) && (meta.lastOdo === null || odo > meta.lastOdo)) meta.lastOdo = odo;
  if (!meta.lastTs || iso > meta.lastTs) meta.lastTs = iso;
  if (type === LABELS.start || type === LABELS.end) meta.marks.push({ t: type === LABELS.start ? 's' : 'e', ts: iso, odo: odo });
}

function pruneMeta_(meta) {
  const since = new Date(Date.now() - MARK_DAYS * 24 * 3600e3).toISOString();
  const seen = {};
  const m = meta.marks.filter(x => { const k = x.t + x.ts; if (seen[k]) return false; seen[k] = 1; return true; })
    .sort((a, b) => a.ts < b.ts ? -1 : 1);
  const last = m[m.length - 1];
  meta.marks = m.filter(x => x.ts >= since);
  if (last && meta.marks.indexOf(last) < 0) meta.marks.unshift(last);   // открытая смена может быть старше 9 дней
  return meta;
}

/** Состояние машины по всему журналу — только при пустой «Служебной» ячейке или из меню. */
function rebuildMeta_(car) {
  const meta = emptyMeta_(), sh = sheet_(LOG), n = sh.getLastRow() - 1;
  if (n > 0) sh.getRange(2, 1, n, L.code).getValues().forEach(r => {
    if (String(r[L.code - 1]) === car.code) addToMeta_(meta, r[L.type - 1], r[L.ts - 1], Number(r[L.odo - 1]));
  });
  return pruneMeta_(meta);
}

function writeCarState_(car, meta) {
  const st = stateFromMeta_(car, meta);
  sheet_(CARS).getRange(car.row, C.status, 1, 4).setValues([[
    st.shift ? 'На смене с ' + Utilities.formatDate(new Date(st.shift.ts), Session.getScriptTimeZone(), 'dd.MM HH:mm') : 'Не на смене',
    meta.lastOdo === null ? '' : meta.lastOdo, meta.lastTs ? new Date(meta.lastTs) : '', JSON.stringify(meta),
  ]]);
  sheet_(CARS).getRange(car.row, C.last).setNumberFormat('dd.MM.yyyy HH:mm');
  car.meta = meta;
}

/** Вызывается под блокировкой после добавления строк машины в журнал. */
function updateCarState_(car, rows) {
  let meta;
  if (car.meta) {
    meta = car.meta;
    rows.forEach(r => addToMeta_(meta, r[L.type - 1], r[L.ts - 1], Number(r[L.odo - 1])));
    pruneMeta_(meta);
  } else meta = rebuildMeta_(car);        // первый раз: строки уже в журнале
  writeCarState_(car, meta);
}

function stateFromMeta_(car, meta) {
  const marks = meta.marks.slice().sort((a, b) => a.ts < b.ts ? -1 : 1);
  const last = marks[marks.length - 1];
  const shift = last && last.t === 's' ? { ts: last.ts, odometer: last.odo } : null;
  const since = new Date(Date.now() - MARK_DAYS * 24 * 3600e3).toISOString();
  const shifts = []; let cur = null;
  marks.forEach(m => {
    if (m.t === 's') { cur = { start: m.ts, end: null }; if (m.ts >= since) shifts.push(cur); }
    else if (cur) { cur.end = m.ts; cur = null; }
  });
  return { plate: car.plate, driver: car.driver, lastOdo: meta.lastOdo, shift: shift, shifts: shifts };
}

/** Текущее состояние автомобиля: последний одометр, открытая смена, смены за 9 дней. Без чтения журнала. */
function state_(car) {
  if (!car.meta) {                        // один раз для машины: собрать из журнала и запомнить
    const lock = LockService.getScriptLock();
    if (lock.tryLock(20000)) {
      try { const fresh = findCar_(car.code); if (fresh) car = fresh; if (!car.meta) writeCarState_(car, rebuildMeta_(car)); }
      finally { lock.releaseLock(); }
    } else return stateFromMeta_(car, rebuildMeta_(car));
  }
  return stateFromMeta_(car, car.meta);
}

function rebuildMenu() {
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  let n = 0;
  try {
    const sh = sheet_(CARS), rows = sh.getLastRow() - 1;
    if (rows > 0) sh.getRange(2, C.code, rows, 1).getValues().forEach(r => {
      const car = findCar_(r[0]); if (car) { writeCarState_(car, rebuildMeta_(car)); n++; }
    });
  } finally { lock.releaseLock(); }
  SpreadsheetApp.getUi().alert('Пересчитано машин: ' + n + '.');
}

/* ===================== API для диспетчера =====================
   Только чтение. Доступ по ключу из свойств скрипта (меню «Ссылка для диспетчера»). */
function admin_(req) {
  const key = adminKey_(false);
  if (!key || String(req.key || '') !== key) return { ok: false, error: 'bad_key', message: 'Неверный ключ диспетчера' };
  if (req.action === 'fleet') return { ok: true, cars: fleet_(), tz: Session.getScriptTimeZone() };
  if (req.action === 'log') {
    const to = req.to ? new Date(req.to) : new Date();
    let from = req.from ? new Date(req.from) : new Date(to.getTime() - 31 * 864e5);
    if (isNaN(from) || isNaN(to)) return { ok: false, error: 'bad_request', message: 'Неверный период' };
    if (to - from > 400 * 864e5) from = new Date(to.getTime() - 400 * 864e5);
    return { ok: true, cars: fleet_(), events: adminLog_(from, to, req.plate ? String(req.plate) : ''), tz: Session.getScriptTimeZone() };
  }
  return { ok: false, error: 'bad_action' };
}

/** Все машины из листа «Автомобили» с текущим состоянием (без кодов доступа водителей). */
function fleet_() {
  const sh = sheet_(CARS), n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, CAR_HEAD.length).getValues().filter(r => String(r[C.plate - 1]).trim()).map(r => {
    const a = r[C.active - 1], meta = parseMeta_(r[C.meta - 1]);
    const st = meta ? stateFromMeta_({ plate: '', driver: '' }, meta) : null;
    const last = r[C.last - 1];
    return {
      plate: String(r[C.plate - 1]).trim(), driver: String(r[C.driver - 1]),
      active: a === true || String(a).toLowerCase() === 'да',
      lastOdo: meta && meta.lastOdo !== null ? meta.lastOdo : (Number(r[C.odo - 1]) || null),
      lastTs: meta && meta.lastTs ? meta.lastTs : (last instanceof Date ? last.toISOString() : null),
      shift: st && st.shift ? st.shift : null,
    };
  });
}

/** Записи журнала за период (по времени события), все машины или одна. Короткие ключи — меньше трафика. */
function adminLog_(from, to, plate) {
  const sh = sheet_(LOG), n = sh.getLastRow() - 1;
  if (n < 1) return [];
  const byLabel = {};
  Object.keys(LABELS).forEach(k => { byLabel[LABELS[k]] = k; });
  const f = from.getTime(), t = to.getTime(), res = [];
  sh.getRange(2, 1, n, LOG_HEAD.length).getValues().forEach(r => {
    const type = byLabel[r[L.type - 1]];
    if (!type) return;
    const p = String(r[3]).trim();
    if (plate && p !== plate) return;
    const ts = r[L.ts - 1] instanceof Date ? r[L.ts - 1] : new Date(r[L.ts - 1]);
    if (isNaN(ts) || ts.getTime() < f || ts.getTime() > t) return;
    const ph = String(r[L.photos - 1] || ''), num = v => (v === '' || v === null || isNaN(Number(v))) ? null : Number(v);
    const e = { i: String(r[L.id - 1]), t: ts.toISOString(), e: type, o: num(r[L.odo - 1]), p: p, d: String(r[4]) };
    if (num(r[5]) !== null && num(r[6]) !== null) { e.la = num(r[5]); e.lo = num(r[6]); }
    if (num(r[7]) !== null) e.a = num(r[7]);
    if (r[L.place - 1]) e.c = String(r[L.place - 1]);
    if (num(r[L.liters - 1])) e.l = num(r[L.liters - 1]);
    if (num(r[L.adblue - 1])) e.b = num(r[L.adblue - 1]);
    if (/^https?:/.test(ph)) e.f = ph.split('\n'); else if (ph) e.fw = 1;    // fw — фото не сохранены
    if (r[L.pressed - 1] instanceof Date) e.pr = r[L.pressed - 1].toISOString();
    res.push(e);
  });
  return res;
}

/** Ключ диспетчера этой таблицы. Ключ, скопированный вместе с таблицей-шаблоном, не используется. */
function adminKey_(create) {
  const props = PropertiesService.getScriptProperties(), ssId = SpreadsheetApp.getActiveSpreadsheet().getId();
  let key = props.getProperty('ADMIN_KEY');
  const own = props.getProperty('ADMIN_KEY_FOR');
  if (key && own && own !== ssId) key = null;                                  // ключ от другой таблицы (шаблона)
  if (key && !own) props.setProperty('ADMIN_KEY_FOR', ssId);                   // ключ из прошлой версии — закрепляем за таблицей
  if (!key && create) {
    key = Utilities.getUuid().replace(/-/g, '').slice(0, 20);
    props.setProperties({ ADMIN_KEY: key, ADMIN_KEY_FOR: ssId });
  }
  return key;
}

function dispatcherMenu() {
  const key = adminKey_(true);
  showLink_('Ссылка для диспетчера', dispatcherLink_(key),
    'Откройте её на компьютере или телефоне диспетчера. Ссылка даёт просмотр всех машин — не пересылайте её водителям.');
}

function dispatcherResetMenu() {
  const ui = SpreadsheetApp.getUi();
  if (ui.alert('Сменить ключ диспетчера?', 'Все старые ссылки диспетчера перестанут работать.', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  PropertiesService.getScriptProperties().deleteProperty('ADMIN_KEY');
  dispatcherMenu();
}

function showLink_(title, url, note) {
  const html = HtmlService.createHtmlOutput(
    '<div style="font:14px Arial,sans-serif">' + note + '<br><br>' +
    '<input style="width:100%;padding:6px;font:13px monospace" readonly value="' + url + '" onclick="this.select()"><br><br>' +
    '<a href="' + url + '" target="_blank">Открыть</a></div>').setWidth(520).setHeight(170);
  SpreadsheetApp.getUi().showModalDialog(html, title);
}

/* ===================== Таблица и меню ===================== */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('🚚 Водители')
    .addItem('Мастер установки (проверить всё)', 'setupWizard')
    .addItem('Подготовить таблицу', 'setupMenu')
    .addItem('Создать коды и ссылки', 'generateCodes')
    .addItem('Отчёт по машине', 'reportMenu')
    .addSeparator()
    .addItem('Ссылка для диспетчера', 'dispatcherMenu')
    .addItem('Сменить ключ диспетчера', 'dispatcherResetMenu')
    .addSeparator()
    .addItem('Архивировать старые записи сейчас', 'archiveMenu')
    .addItem('Включить автоархив (1-го числа каждого месяца)', 'archiveTriggerMenu')
    .addItem('Пересчитать состояние машин', 'rebuildMenu')
    .addSeparator()
    .addItem('Обновить скрипт (версия ' + SCRIPT_VERSION + ')', 'updateMenu')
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
    const cur = sh ? sh.getRange(1, 1, 1, head.length).getValues()[0].map(String) : null;
    // колонки переставили или удалили: не пишем, иначе данные попадут не в те колонки
    if (cur) {
      const moved = cur.findIndex((h, i) => h && h !== head[i] && head.indexOf(h) >= 0);
      if (moved >= 0) {
        const e = new Error('Лист «' + name + '» изменён: колонка «' + cur[moved] + '» стоит не на своём месте. ' +
          'Верните порядок колонок (Правка → Отменить или Файл → История версий) и выполните «🚚 Водители» → «Мастер установки».');
        e.code = 'bad_structure'; throw e;
      }
    }
    // таблица от прошлой версии: обновить заголовок (новые/переименованные колонки)
    if (cur && cur.join('|') !== head.join('|')) {
      sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#e8eef9');
      if (name === CARS) sh.hideColumns(C.meta);
    }
    if (!sh) {
      sh = ss.insertSheet(name);
      sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#e8eef9');
      sh.setFrozenRows(1);
      if (name === CARS) sh.hideColumns(C.meta);
      protect_(sh, name);
    }
    // лишние пустые колонки журнала занимают место в лимите 10 млн ячеек — убираем
    if (name === LOG && sh.getMaxColumns() > head.length && sh.getLastColumn() <= head.length) {
      sh.deleteColumns(head.length + 1, sh.getMaxColumns() - head.length);
    }
  });
  if (!ss.getSheetByName(REPORT)) report_();
}

/** Защита от случайной правки (только предупреждение — владелец и скрипт пишут как обычно).
 *  «Журнал» целиком; в «Автомобилях» — код, ссылка и служебные колонки (госномер, водитель и «Активен» правятся свободно). */
function protect_(sh, name) {
  try {
    if (sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).length || sh.getProtections(SpreadsheetApp.ProtectionType.RANGE).length) return;
    if (name === LOG) {
      sh.protect().setDescription('Журнал заполняется приложением водителя — не редактируйте вручную').setWarningOnly(true);
    } else if (name === CARS) {
      sh.getRange(1, 1, 1, CAR_HEAD.length).protect().setDescription('Заголовки — не переименовывайте и не переставляйте').setWarningOnly(true);
      sh.getRange(2, C.code, sh.getMaxRows() - 1, 1).protect().setDescription('Код создаётся меню «Создать коды и ссылки»').setWarningOnly(true);
      sh.getRange(2, C.link, sh.getMaxRows() - 1, C.meta - C.link + 1).protect()
        .setDescription('Ссылка и состояние машины заполняются автоматически').setWarningOnly(true);
    }
  } catch (e) { logError_('protect', e); }
}

/* ===================== Адрес веб-приложения ===================== */

/** ID веб-приложения (из https://script.google.com/macros/s/ID/exec): сохранённый мастером или из развёртывания. */
function webAppId_() {
  // свойства копируются вместе с таблицей-шаблоном — берём адрес, только если его сохранили для этой таблицы
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty('WEBAPP_FOR') === SpreadsheetApp.getActiveSpreadsheet().getId() ? props.getProperty('WEBAPP_URL') || '' : '';
  let m = saved.match(/\/s\/([\w-]+)\/exec/);
  if (m) return m[1];
  try { m = String(ScriptApp.getService().getUrl() || '').match(/\/s\/([\w-]+)\/exec/); } catch (e) { m = null; }
  return m ? m[1] : '';
}
function driverLink_(code) { const id = webAppId_(); return APP_URL + '?code=' + code + (id ? '&s=' + id : ''); }
function dispatcherLink_(key) { const id = webAppId_(); return ADMIN_URL + '?key=' + key + (id ? '&s=' + id : ''); }

/* ===================== Отчёт по машине =====================
   Один лист вместо листа на каждую машину: выбрать госномер (и период) — ниже строки этой машины
   из «Журнала» (формула FILTER) и итоги. Ничего не копируется, обновляется само. */
function report_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(REPORT);
  if (!sh) sh = ss.insertSheet(REPORT, 2);
  const w = LOG_HEAD.length, last = colLetter_(w), J = "'" + LOG + "'!";
  sh.clear();
  sh.getRange('A1:H1').setValues([['Госномер:', '', 'Период с:', '', 'по:', '', '', 'Оставьте даты пустыми — за всё время в журнале']]);
  sh.getRange('A1:F1').setFontWeight('bold');
  sh.getRange('B1').setBackground('#fff7d6').setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInRange(sheet_(CARS).getRange('A2:A'), true).setAllowInvalid(false).build());
  sh.getRange('D1').setBackground('#fff7d6').setNumberFormat('dd.MM.yyyy')
    .setDataValidation(SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(false).build());
  sh.getRange('F1').setBackground('#fff7d6').setNumberFormat('dd.MM.yyyy')
    .setDataValidation(SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(false).build());
  sh.getRange('H1').setFontColor('#888888');
  const first = sheet_(CARS).getRange('A2').getValue();
  if (first) sh.getRange('B1').setValue(first);
  // итоги по выбранной машине и периоду
  sh.getRange('A2:H2').setValues([['Записей:', '', 'Пробег, км:', '', 'Дизель, л:', '', 'AdBlue, л:', '']]);
  sh.getRange('A2:H2').setFontWeight('bold');
  // В таблицах с русской/польской/украинской локалью аргументы разделяются «;», а не «,».
  // setFormula формулу не переводит, поэтому разделитель подбираем по самой таблице.
  const sep = argSep_(sh);
  const F = (a1, f) => sh.getRange(a1).setFormula(f.replace(/,/g, sep));
  F('B2', '=IF(ISNUMBER(A5),COUNTA(A5:A),0)');
  F('D2', '=IFERROR(MAX(C5:C)-MIN(C5:C),0)');
  F('F2', '=SUM(M5:M)');
  F('H2', '=SUM(N5:N)');
  sh.getRange(4, 1, 1, w).setValues([LOG_HEAD]).setFontWeight('bold').setBackground('#e8eef9');
  sh.setFrozenRows(4);
  const cond = J + 'D2:D=$B$1,' + J + 'A2:A>=IF($D$1="",0,$D$1),' + J + 'A2:A<IF($F$1="",100000,$F$1+1)';
  F('A5', '=IFERROR(SORT(FILTER(' + J + 'A2:' + last + ',' + cond + '),1,TRUE),"Нет записей")');
  sh.getRange('A5:A').setNumberFormat('dd.MM.yyyy HH:mm');
  sh.getRange(5, 10, sh.getMaxRows() - 4, 1).setNumberFormat('dd.MM.yyyy HH:mm:ss');
  sh.getRange(5, L.pressed, sh.getMaxRows() - 4, 1).setNumberFormat('dd.MM.yyyy HH:mm');
  if (sh.getMaxColumns() > w) sh.deleteColumns(w + 1, sh.getMaxColumns() - w);
  return sh;
}

// «,» или «;» — какой разделитель аргументов принимает эта таблица (зависит от её локали)
function argSep_(sh) {
  const cell = sh.getRange('A3');                  // строка 3 отчёта пустая
  for (const sep of [',', ';']) {
    cell.setFormula('=IF(1' + sep + '1' + sep + '0)');
    SpreadsheetApp.flush();
    const ok = cell.getDisplayValue() === '1';
    cell.clearContent();
    if (ok) return sep;
  }
  return ';';
}

function reportMenu() {
  setup_();
  const sh = report_();
  SpreadsheetApp.getActiveSpreadsheet().setActiveSheet(sh);
  SpreadsheetApp.getUi().alert('Лист «' + REPORT + '»: выберите госномер в ячейке B1, при желании — период в D1 и F1.');
}

function colLetter_(n) {
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s;
  return s;
}

/* ===================== Архив =====================
   Записи старше KEEP_MONTHS полных месяцев переносятся в отдельные таблицы «Смена водителя — архив ГГГГ-ММ»
   (папка «Смена водителя — архив» на Диске). Основной журнал остаётся небольшим и быстрым.
   Ссылки на фото в архиве продолжают работать. */
function archiveOld() {
  const lock = LockService.getScriptLock();
  lock.waitLock(120000);
  try {
    const tz = Session.getScriptTimeZone(), now = new Date();
    const cutoff = new Date(now.getFullYear(), now.getMonth() - KEEP_MONTHS, 1);
    const sh = sheet_(LOG), n = sh.getLastRow() - 1, w = LOG_HEAD.length;
    if (n < 1) return { moved: 0, files: [] };
    const all = sh.getRange(2, 1, n, w).getValues();
    const keep = [], byMonth = {};
    all.forEach(r => {
      const t = r[L.ts - 1] instanceof Date ? r[L.ts - 1] : new Date(r[L.ts - 1]);
      if (isNaN(t) || t >= cutoff) { keep.push(r); return; }
      const m = Utilities.formatDate(t, tz, 'yyyy-MM');
      (byMonth[m] = byMonth[m] || []).push(r);
    });
    const months = Object.keys(byMonth).sort();
    if (!months.length) return { moved: 0, files: [] };
    const files = months.map(m => {
      const arch = archiveSheet_(m), rows = byMonth[m];
      const start = arch.getLastRow() + 1;
      arch.getRange(start, 1, rows.length, w).setValues(rows);
      arch.getRange(start, 1, rows.length, 1).setNumberFormat('dd.MM.yyyy HH:mm');
      arch.getRange(start, 10, rows.length, 1).setNumberFormat('dd.MM.yyyy HH:mm:ss');
      arch.getRange(start, L.pressed, rows.length, 1).setNumberFormat('dd.MM.yyyy HH:mm');
      return m + ' (' + rows.length + ')';
    });
    // переписать основной журнал только оставшимися строками и убрать лишние пустые строки
    sh.getRange(2, 1, n, w).clearContent();
    if (keep.length) {
      sh.getRange(2, 1, keep.length, w).setValues(keep);
      sh.getRange(2, 1, keep.length, 1).setNumberFormat('dd.MM.yyyy HH:mm');
      sh.getRange(2, 10, keep.length, 1).setNumberFormat('dd.MM.yyyy HH:mm:ss');
      sh.getRange(2, L.pressed, keep.length, 1).setNumberFormat('dd.MM.yyyy HH:mm');
    }
    const extra = sh.getMaxRows() - (keep.length + 1) - 100;   // оставить 100 пустых строк про запас
    if (extra > 0) sh.deleteRows(keep.length + 102, extra);
    return { moved: n - keep.length, files: files };
  } finally {
    lock.releaseLock();
  }
}

function archiveSheet_(month) {
  const props = PropertiesService.getScriptProperties(), key = 'ARCH_' + month;
  let ss = null;
  try { const id = props.getProperty(key); if (id) ss = SpreadsheetApp.openById(id); } catch (err) { ss = null; }
  if (!ss) {
    ss = SpreadsheetApp.create('Смена водителя — архив ' + month);
    props.setProperty(key, ss.getId());
    const sh = ss.getSheets()[0].setName(LOG);
    sh.getRange(1, 1, 1, LOG_HEAD.length).setValues([LOG_HEAD]).setFontWeight('bold').setBackground('#e8eef9');
    sh.setFrozenRows(1);
    try { DriveApp.getFileById(ss.getId()).moveTo(archiveFolder_()); } catch (err) { /* останется в корне Диска */ }
  }
  return ss.getSheetByName(LOG) || ss.getSheets()[0];
}

function archiveFolder_() {
  const props = PropertiesService.getScriptProperties();
  try { const id = props.getProperty('ARCH_ROOT'); if (id) { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } } catch (err) { /* создадим */ }
  const f = DriveApp.createFolder('Смена водителя — архив');
  props.setProperty('ARCH_ROOT', f.getId());
  return f;
}

function archiveMenu() {
  const r = archiveOld();
  SpreadsheetApp.getUi().alert(r.moved
    ? 'Перенесено в архив записей: ' + r.moved + '\n' + r.files.join(', ') + '\nПапка на Диске: «Смена водителя — архив».'
    : 'Записей старше ' + KEEP_MONTHS + ' месяцев нет — архивировать нечего.');
}

function archiveTriggerMenu() {
  const has = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'archiveOld');
  if (!has) ScriptApp.newTrigger('archiveOld').timeBased().onMonthDay(1).atHour(3).create();
  SpreadsheetApp.getUi().alert(has ? 'Автоархив уже включён.' :
    'Автоархив включён: 1-го числа каждого месяца ночью записи старше ' + KEEP_MONTHS + ' месяцев переносятся в архив.');
}

/** Для строк «Автомобили», где указан госномер, но нет кода: создаёт код, галочку «Активен» и ссылку. */
function generateCodes() {
  setup_();
  const sh = sheet_(CARS);
  const n = sh.getLastRow() - 1;
  if (n < 1) return SpreadsheetApp.getUi().alert('Впишите госномер и водителя в лист «Автомобили».');
  const v = sh.getRange(2, 1, n, CAR_HEAD.length).getValues();
  const used = new Set(v.map(r => String(r[C.code - 1]).toUpperCase()).filter(String));
  let made = 0, fixed = 0;
  v.forEach((r, i) => {
    const old = String(r[C.code - 1]).trim();
    if (old && String(r[C.link - 1]) !== driverLink_(old)) { sh.getRange(i + 2, C.link).setValue(driverLink_(old)); fixed++; }   // ссылки старого вида
    if (!String(r[C.plate - 1]).trim() || old) return;
    let code;
    do { code = randomCode_(); } while (used.has(code));
    used.add(code);
    const row = i + 2;
    sh.getRange(row, C.code).setValue(code);
    sh.getRange(row, C.active).insertCheckboxes().setValue(true);
    sh.getRange(row, C.link).setValue(driverLink_(code));
    made++;
  });
  const noId = webAppId_() ? '' : '\n\n⚠ Адрес веб-приложения не задан — ссылки работают только с сервером по умолчанию. Выполните «Мастер установки».';
  SpreadsheetApp.getUi().alert((made ? 'Создано кодов: ' + made + '. Отправьте ссылки водителям.' : 'Новых автомобилей без кода нет.') +
    (fixed ? '\nОбновлено ссылок старого вида: ' + fixed + ' (старые ссылки тоже продолжают работать).' : '') + noId);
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
  const triggers = ScriptApp.getProjectTriggers().length;   // доступ к расписанию (автоархив)
  Logger.log('Google Диск: доступ есть (' + root + '). Геокодер: ' + city + '. Расписаний: ' + triggers +
    '. Теперь: Развернуть → Управление развертываниями → ✏️ → Новая версия.');
}

/* ===================== Мастер установки =====================
   Проверяет всё, что нужно для работы, и показывает, что исправить. Можно запускать сколько угодно раз. */
function setupWizard() {
  const ui = SpreadsheetApp.getUi(), props = PropertiesService.getScriptProperties();
  const rows = [];   // [ок?, что проверили, подсказка]
  const add = (ok, what, hint) => rows.push([ok, what, hint || '']);

  // 1. Листы и их структура
  try {
    setup_();
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    protect_(ss.getSheetByName(CARS), CARS); protect_(ss.getSheetByName(LOG), LOG);
    add(true, 'Листы «Автомобили», «Журнал», «Отчёт по машине» на месте, колонки в правильном порядке, защита от случайной правки включена');
  } catch (e) { add(false, 'Структура таблицы', String(e.message || e)); }

  // 2. Доступ к Диску (фото) и Картам (населённый пункт)
  try { DriveApp.getRootFolder().getName(); add(true, 'Доступ к Google Диску (фото)'); }
  catch (e) { add(false, 'Доступ к Google Диску (фото)', 'Откройте Расширения → Apps Script, выберите функцию «authorize» → ▶ Выполнить → разрешите всё.'); }
  try {
    const st = Maps.newGeocoder().setLanguage('ru').reverseGeocode(52.2297, 21.0122).status;
    add(st === 'OK', 'Доступ к Google Картам (населённый пункт по GPS)', st === 'OK' ? '' : 'Ответ геокодера: ' + st + '. Возможно, исчерпан суточный лимит — повторите завтра.');
  } catch (e) { add(false, 'Доступ к Google Картам', 'Выполните функцию «authorize» в редакторе Apps Script. ' + e); }

  // 3. Веб-приложение: адрес …/exec и доступ «Все»
  let id = webAppId_();
  if (!id) {
    const r = ui.prompt('Адрес веб-приложения',
      'Apps Script → Развернуть → Управление развертываниями → скопируйте «URL веб-приложения» (заканчивается на /exec) и вставьте сюда. ' +
      'Если развёртывания ещё нет: Развернуть → Новое развертывание → тип «Веб-приложение», «Выполнять от имени»: Я, «У кого есть доступ»: Все.',
      ui.ButtonSet.OK_CANCEL);
    const m = r.getSelectedButton() === ui.Button.OK && r.getResponseText().trim().match(/\/s\/([\w-]+)\/exec/);
    if (m) {
      props.setProperties({ WEBAPP_URL: 'https://script.google.com/macros/s/' + m[1] + '/exec', WEBAPP_FOR: SpreadsheetApp.getActiveSpreadsheet().getId() });
      id = m[1];
    }
  }
  if (!id) add(false, 'Веб-приложение', 'Адрес …/exec не указан. Разверните скрипт как веб-приложение и запустите мастер ещё раз.');
  else {
    try {
      const resp = UrlFetchApp.fetch('https://script.google.com/macros/s/' + id + '/exec', { muteHttpExceptions: true, followRedirects: true });
      let j = null; try { j = JSON.parse(resp.getContentText()); } catch (e) {}
      if (j && j.service === 'driver-shift') {
        add(true, 'Веб-приложение отвечает (версия скрипта на сервере: ' + (j.v || 'старая') + ')',
          (j.v || 0) < SCRIPT_VERSION ? 'Развёрнута старая версия: Развернуть → Управление развертываниями → ✏️ → Версия «Новая версия» → Развернуть.' : '');
        if ((j.v || 0) < SCRIPT_VERSION) rows[rows.length - 1][0] = false;
      } else add(false, 'Веб-приложение не отвечает как нужно', 'Проверьте в настройках развёртывания: «Выполнять от имени» — Я, «У кого есть доступ» — Все. Если адрес неверный, удалите его: Настройки проекта → Свойства скрипта → WEBAPP_URL.');
    } catch (e) { add(false, 'Проверка веб-приложения', String(e)); }
  }

  // 4. Машины и ссылки
  const sh = sheet_(CARS), n = Math.max(0, sh.getLastRow() - 1);
  const v = n ? sh.getRange(2, 1, n, CAR_HEAD.length).getValues().filter(r => String(r[C.plate - 1]).trim()) : [];
  const noCode = v.filter(r => !String(r[C.code - 1]).trim()).length;
  const oldLink = id ? v.filter(r => String(r[C.code - 1]).trim() && String(r[C.link - 1]) !== driverLink_(String(r[C.code - 1]).trim())).length : 0;
  if (!v.length) add(false, 'Автомобили', 'Впишите госномер и водителя в лист «Автомобили», затем «Создать коды и ссылки».');
  else add(!noCode && !oldLink, 'Автомобилей: ' + v.length,
    (noCode ? 'Без кода: ' + noCode + '. ' : '') + (oldLink ? 'Ссылок старого вида: ' + oldLink + '. ' : '') +
    (noCode || oldLink ? 'Выполните «Создать коды и ссылки».' : ''));

  // 5. Диспетчер и автоархив
  const key = adminKey_(false);
  add(!!key, 'Ссылка для диспетчера', key ? '' : 'Выполните «Ссылка для диспетчера».');
  const arch = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'archiveOld');
  add(arch, 'Автоархив (1-го числа каждого месяца)', arch ? '' : 'Рекомендуем: «Включить автоархив» — основная таблица останется быстрой.');

  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const bad = rows.filter(r => !r[0]).length;
  const html = '<div style="font:14px Arial,sans-serif;line-height:1.45">' +
    '<p><b>' + (bad ? 'Нужно исправить: ' + bad : 'Всё готово — можно отправлять ссылки водителям.') + '</b> Версия скрипта: ' + SCRIPT_VERSION + '.</p>' +
    rows.map(r => '<p style="margin:6px 0">' + (r[0] ? '✅ ' : '⚠️ ') + esc(r[1]) +
      (r[2] ? '<br><span style="color:#555">' + esc(r[2]) + '</span>' : '') + '</p>').join('') +
    (key && id ? '<p style="margin-top:12px">Ссылка диспетчера: <input style="width:100%;font:12px monospace" readonly onclick="this.select()" value="' +
      esc(dispatcherLink_(key)) + '"></p>' : '') +
    '<p style="margin-top:12px"><a href="' + SETUP_URL + '" target="_blank">Подробная инструкция</a></p></div>';
  ui.showModalDialog(HtmlService.createHtmlOutput(html).setWidth(600).setHeight(520), 'Мастер установки «Смена»');
}

/** Как обновить скрипт: 3 шага. Адрес веб-приложения не меняется, водителям ничего делать не нужно. */
function updateMenu() {
  const html = '<div style="font:14px Arial,sans-serif;line-height:1.5">' +
    '<p>Установлена версия скрипта <b>' + SCRIPT_VERSION + '</b>. Чтобы обновить:</p><ol>' +
    '<li>Откройте <a href="' + CODE_URL + '" target="_blank">новый код</a>, выделите всё (Ctrl+A) и скопируйте.</li>' +
    '<li>Расширения → Apps Script: выделите весь старый код, вставьте новый, нажмите 💾 «Сохранить».</li>' +
    '<li>Развернуть → Управление развертываниями → ✏️ → Версия: «Новая версия» → Развернуть.</li></ol>' +
    '<p>Адрес веб-приложения не меняется — водителям и диспетчеру ничего делать не нужно. ' +
    'После обновления обновите вкладку с таблицей и запустите «Мастер установки».</p>' +
    '<p><a href="' + SETUP_URL + '#update" target="_blank">Инструкция с картинками</a></p></div>';
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(html).setWidth(560).setHeight(330), 'Обновление скрипта');
}
