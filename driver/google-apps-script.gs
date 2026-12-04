/**
 * Облачная база для приложения Kabina Driver — Google Таблица.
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
 *
 * СЕБЕСТОИМОСТЬ (лист «Расходы машин», меню «Расходы машин»):
 * - Строка «По умолчанию» действует на все машины; в строке машины заполняйте только то, что у неё отличается.
 * - Постоянные расходы в месяц (лизинг, страховка, стоянка…), зарплата водителя за день, цена дизеля и AdBlue,
 *   нормы расхода (пусто — считаем по заправкам), оси / масса / Euro / CO₂ — для дорожных сборов.
 * - Диспетчер получает эти данные только для машин, входящих в лицензию.
 *
 * ЗАДАНИЯ ВОДИТЕЛЯМ (лист «Задания», создаётся сам): диспетчер в Kabina Dispo задаёт машине загрузку и разгрузку
 * (страна, индекс, адрес, координаты, сроки), переправы (паром, поезд, туннель, мост), номер заказа и примечание; водитель видит кнопку «Задание», открывает навигацию и нажимает «Принял».
 * Отметки загрузки/разгрузки привязываются к заданию. Только для машин, входящих в лицензию.
 *
 * МАРШРУТЫ (для дорожных сборов): меню «Ключ openrouteservice (маршруты)» — бесплатный ключ компании
 * с https://openrouteservice.org/dev/#/signup. Между соседними отметками с GPS скрипт строит грузовой маршрут
 * и запоминает км по странам и по платным дорогам в листе «Маршруты» (каждое плечо — один раз).
 */

const SCRIPT_VERSION = 27;       // приложения сверяют версию (поле v в ответах) и просят обновить скрипт, если он старее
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

const COSTS = 'Расходы машин';
const COST_HEAD = ['Госномер', 'Постоянные расходы в месяц', 'З/п водителя за день', 'Дизель, цена за л', 'AdBlue, цена за л',
                   'Норма дизеля, л/100 км', 'Норма AdBlue, % от дизеля', 'Оси', 'Полная масса, т', 'Класс Euro', 'Класс CO₂ (Германия)',
                   'Валюта', 'Примечание', 'Круг закрывается разгрузкой в стране (код, напр. PL)'];
const COST_KEYS = ['plate', 'fix', 'pay', 'dp', 'ap', 'dn', 'an', 'ax', 'wt', 'eu', 'co2', 'cur', '', 'home'];
// рейсы, объединённые диспетчером в круг вручную
const ROUNDS = 'Круги';
const ROUND_HEAD = ['Госномер', 'С разгрузки (ID записи)', 'По разгрузку (ID записи)', 'Объединил', 'Когда'];
const COST_DEFAULT = 'По умолчанию';
// свои ставки дорожных сборов компании — перекрывают общую таблицу Kabina (dispatcher/tolls.json)
const TOLLS = 'Ставки Maut';
const TOLL_HEAD = ['Страна (код, напр. DE)', 'Масса от, т', 'Масса до, т', 'Оси (пусто — любые)', 'Ставка за км', 'Сумма за день (виньетка)',
                   'Какие км (платные / главные / все)', 'Примечание'];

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
      return out({ ok: true, plate: car.plate, driver: car.driver, state: state_(car), tasks: tasksForCar_(car) });
    }
    if (req.action === 'tasks') return out({ ok: true, tasks: tasksForCar_(car) });
    if (req.action === 'taskAck') return out(taskAck_(car, req));
    if (req.action === 'events') {
      lock = LockService.getScriptLock();
      // таблица занята другой записью дольше 25 с — приложение повторит отправку с нарастающей паузой
      if (!lock.tryLock(25000)) { lock = null; return out({ ok: false, error: 'busy', message: 'Сервер занят, повтор через минуту' }); }
      setup_();
      const r = saveEvents_(car, req.events || []);
      taskLinkEvents_(car, req.events || []);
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

/** Населённый пункт по координатам (геокодер Google, ответ на русском, кэш 6 ч).
 *  strict: при сбое или исчерпании лимита бросить ошибку (ночное дозаполнение останавливается), иначе вернуть ''. */
function place_(lat, lon, strict) {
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
    if (r.status !== 'OK' && r.status !== 'ZERO_RESULTS') throw new Error('geocoder: ' + r.status);   // лимит и сбои не кэшируем
    const s = [city || area, country].filter(String).join(', ');
    cache.put(key, s, 21600);
    return s;
  } catch (err) {
    if (strict) throw err;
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
   Чтение; запись — только круги (лист «Круги») и задания водителям (лист «Задания»). Доступ по ключу из свойств скрипта (меню «Ссылка для диспетчера»). */
function admin_(req) {
  const key = adminKey_(false);
  if (!key || String(req.key || '') !== key) return { ok: false, error: 'bad_key', message: 'Неверный ключ диспетчера' };
  // Лицензия проверяется здесь, в скрипте: без действующего ключа диспетчер получает данные только первых машин в пределах лимита.
  const lim = licenseState_(), cars = licensedCars_(fleet_(), lim);
  attachCosts_(cars);                    // расходы — только машинам из лицензии
  const info = { lic: lim.key, sid: SpreadsheetApp.getActiveSpreadsheet().getId(), lim: licensePublic_(lim) };
  if (req.action === 'routes') return Object.assign(adminRoutes_(req, cars), info);
  if (req.action === 'fleet') return Object.assign({ ok: true, cars: cars, tz: Session.getScriptTimeZone() }, info);
  if (req.action === 'log') {
    const to = req.to ? new Date(req.to) : new Date();
    let from = req.from ? new Date(req.from) : new Date(to.getTime() - 31 * 864e5);
    if (isNaN(from) || isNaN(to)) return { ok: false, error: 'bad_request', message: 'Неверный период' };
    if (to - from > 400 * 864e5) from = new Date(to.getTime() - 400 * 864e5);
    let events = adminLog_(from, to, req.plate ? String(req.plate) : '');
    if (lim.limited) { const keep = {}; cars.forEach(c => { keep[c.plate] = 1; }); events = events.filter(e => keep[e.p]); }
    return Object.assign({ ok: true, cars: cars, events: events, tollOwn: tollOwn_(), rounds: rounds_(cars), tasks: adminTasks_(cars, from),
      tz: Session.getScriptTimeZone() }, info);
  }
  if (req.action === 'round') return Object.assign(roundEdit_(req, cars), info);
  if (req.action === 'task') return Object.assign(adminTaskEdit_(req, cars), info);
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

/* ===================== Расходы машин (себестоимость) ===================== */

/** Лист «Расходы машин»: создать (с примером «По умолчанию») и дописать госномера, которых в нём нет. */
function costSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(COSTS);
  if (!sh) {
    sh = ss.insertSheet(COSTS);
    sh.getRange(1, 1, 1, COST_HEAD.length).setValues([COST_HEAD]).setFontWeight('bold').setBackground('#e8eef9').setWrap(true);
    sh.setFrozenRows(1); sh.setColumnWidth(1, 120); sh.setColumnWidth(COST_HEAD.length, 320);
    sh.appendRow([COST_DEFAULT, '', '', '', '', '', 5, 5, 40, 6, 1, 'EUR',
      'Действует на все машины. В строке машины заполняйте только то, что отличается. Пустая норма дизеля — расход по заправкам.', '']);
    sh.getRange(2, 1, 1, COST_HEAD.length).setBackground('#f3f6fb');
    try { sh.getRange(1, 1, 1, COST_HEAD.length).protect().setDescription('Заголовки — не переименовывайте и не переставляйте').setWarningOnly(true); } catch (e) {}
  } else {
    const cur = sh.getRange(1, 1, 1, COST_HEAD.length).getValues()[0].map(String);
    if (cur.join('|') !== COST_HEAD.join('|')) {
      const moved = cur.findIndex((h, i) => h && h !== COST_HEAD[i] && COST_HEAD.indexOf(h) >= 0);
      if (moved >= 0) { const e = new Error('Лист «' + COSTS + '» изменён: колонка «' + cur[moved] + '» стоит не на своём месте.'); e.code = 'bad_structure'; throw e; }
      sh.getRange(1, 1, 1, COST_HEAD.length).setValues([COST_HEAD]).setFontWeight('bold').setBackground('#e8eef9');
    }
  }
  const have = {}, n = sh.getLastRow() - 1;
  if (n > 0) sh.getRange(2, 1, n, 1).getValues().forEach(r => { have[String(r[0]).trim()] = 1; });
  const add = fleet_().map(c => c.plate).filter(p => !have[p]).map(p => [p].concat(COST_HEAD.slice(1).map(() => '')));
  if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, COST_HEAD.length).setValues(add);
  return { sh: sh, added: add.length };
}

/** Число из ячейки («1 234,5» → 1234.5); пусто — null. */
function costNum_(v) {
  if (v === '' || v === null || v === undefined) return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  const x = Number(String(v).replace(/\s/g, '').replace(',', '.'));
  return isFinite(x) ? x : null;
}

/** Каждой машине (уже отобранной по лицензии) — её расходы поверх строки «По умолчанию». */
function attachCosts_(cars) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(COSTS);
  if (!sh || sh.getLastRow() < 2) return;
  const rows = {};
  sh.getRange(2, 1, sh.getLastRow() - 1, COST_KEYS.length).getValues().forEach(r => {
    const p = String(r[0]).trim(); if (!p) return;
    const o = {};
    COST_KEYS.forEach((k, i) => {
      if (!i || !k) return;
      if (k === 'home') { const s = String(r[i]).trim().toUpperCase(); if (/^[A-Z]{2}$/.test(s)) o.home = s; return; }
      if (k === 'cur' || k === 'eu') { const s = String(r[i]).trim(); if (s) o[k] = s.slice(0, 8); }
      else { const x = costNum_(r[i]); if (x !== null) o[k] = x; }
    });
    rows[p] = o;
  });
  const def = rows[COST_DEFAULT] || {};
  cars.forEach(c => { c.cost = Object.assign({}, def, rows[c.plate] || {}); });
}

function tollSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(TOLLS);
  if (!sh) {
    sh = ss.insertSheet(TOLLS);
    sh.getRange(1, 1, 1, TOLL_HEAD.length).setValues([TOLL_HEAD]).setFontWeight('bold').setBackground('#e8eef9').setWrap(true);
    sh.setFrozenRows(1); sh.setColumnWidth(TOLL_HEAD.length, 360);
    sh.getRange(2, 1, 1, TOLL_HEAD.length).setValues([['', '', '', '', '', '', '',
      'Пусто — действуют ставки Kabina. Пример строки: CZ | 12 | 50 | 5 | 0,22 | | платные — своя ставка для Чехии. Для виньетки: SE | | | | | 12 | — сумма за каждый день в стране.']]).setFontColor('#777777');
  }
  return sh;
}

/** Свои ставки компании (лист «Ставки Maut»). */
function tollOwn_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TOLLS);
  if (!sh || sh.getLastRow() < 2) return [];
  const basis = v => { v = String(v).toLowerCase(); return /глав|main/.test(v) ? 'main' : /все|all/.test(v) ? 'all' : /плат|toll/.test(v) ? 'toll' : ''; };
  return sh.getRange(2, 1, sh.getLastRow() - 1, TOLL_HEAD.length).getValues().map(r => ({
    cc: String(r[0]).trim().toUpperCase().slice(0, 3), t1: costNum_(r[1]), t2: costNum_(r[2]), ax: costNum_(r[3]),
    r: costNum_(r[4]), day: costNum_(r[5]), b: basis(r[6]),
  })).filter(o => /^[A-Z]{2}$/.test(o.cc) && (o.r !== null || o.day !== null));
}

/** Ручные круги машин из лицензии: [{ p, a, b }] — с разгрузки a (не включая) по разгрузку b. */
function rounds_(cars) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(ROUNDS);
  if (!sh || sh.getLastRow() < 2) return [];
  const ok = {}; cars.forEach(c => { ok[c.plate] = 1; });
  return sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues()
    .map(r => ({ p: String(r[0]).trim(), a: String(r[1]).trim(), b: String(r[2]).trim() })).filter(o => ok[o.p] && o.a && o.b);
}

/** Диспетчер объединяет рейсы в круг (op add) или разъединяет (op del). */
function roundEdit_(req, cars) {
  const p = String(req.plate || '').trim(), a = String(req.a || '').trim(), b = String(req.b || '').trim();
  if (!cars.some(c => c.plate === p) || !/^[\w.-]{1,80}$/.test(a) || !/^[\w.-]{1,80}$/.test(b)) return { ok: false, error: 'bad_request', message: 'Неверный круг' };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy', message: 'Таблица занята, попробуйте ещё раз' };
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sh = ss.getSheetByName(ROUNDS);
    if (!sh) {
      sh = ss.insertSheet(ROUNDS);
      sh.getRange(1, 1, 1, ROUND_HEAD.length).setValues([ROUND_HEAD]).setFontWeight('bold').setBackground('#e8eef9');
      sh.setFrozenRows(1);
    }
    const n = sh.getLastRow() - 1, v = n > 0 ? sh.getRange(2, 1, n, 3).getValues() : [];
    if (req.op === 'del') {
      for (let i = v.length - 1; i >= 0; i--) if (String(v[i][0]).trim() === p && String(v[i][1]) === a && String(v[i][2]) === b) sh.deleteRow(i + 2);
    } else if (!v.some(r => String(r[0]).trim() === p && String(r[1]) === a && String(r[2]) === b)) {
      sh.appendRow([p, a, b, String(req.by || 'Kabina Dispo').slice(0, 60), new Date()]);
    }
  } finally { lock.releaseLock(); }
  return { ok: true, rounds: rounds_(cars) };
}

/* ===================== Задания (диспетчер → водитель) =====================
   Диспетчер в Kabina Dispo создаёт задание для машины: номер заказа, точки загрузки и разгрузки (адрес, срок «с — до»),
   примечание. Приложение водителя забирает задания при открытии и раз в несколько минут (своего сервера для
   мгновенных уведомлений нет), водитель нажимает «Принял». Отметки загрузки/разгрузки водитель привязывает к точкам
   задания; когда отмечены все точки, задание выполнено.
   Лицензия: создать задание и увидеть его в приложении водителя можно только для машин, входящих в лицензию —
   проверка здесь, в скрипте, а не в приложениях (строки, вписанные в лист вручную, водителю тоже не показываются). */
const TASKS = 'Задания';
const TASK_HEAD = ['ID', 'Госномер', 'Номер заказа', 'Загрузка', 'Разгрузка', 'Переправы', 'Примечание', 'Статус', 'Создано', 'Кто создал',
                   'Изменено', 'Принято водителем', 'Служебное (не менять)'];
const TK = { id: 1, plate: 2, no: 3, load: 4, unload: 5, cross: 6, note: 7, st: 8, created: 9, by: 10, upd: 11, ack: 12, meta: 13 };
// переправы: паром, поезд (Rola, Eurotunnel Le Shuttle), платный туннель, платный мост
const CROSS_KINDS = { ferry: 'Паром', train: 'Поезд', tunnel: 'Туннель', bridge: 'Мост' };
const TASK_CROSS = 8;
const TASK_ST = { new: 'Новое', accepted: 'Принято', done: 'Выполнено', cancelled: 'Отменено' };
const TASK_STOPS = 12, TASK_RECENT_DAYS = 3, TASK_FOR_DRIVER = 20, TASK_SCAN = 3000;

function taskSheet_(create) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(TASKS);
  if (!sh && create) {
    sh = ss.insertSheet(TASKS);
    sh.getRange(1, 1, 1, TASK_HEAD.length).setValues([TASK_HEAD]).setFontWeight('bold').setBackground('#e8eef9');
    sh.setFrozenRows(1);
    sh.hideColumns(TK.meta);
    try { sh.protect().setDescription('Задания создаются в Kabina Dispo — не редактируйте вручную').setWarningOnly(true); } catch (e) { logError_('protect', e); }
  }
  return sh;
}

/** Задания из листа (последние TASK_SCAN строк, если scanAll не задан). */
function taskRead_(sh, scanAll) {
  if (!sh || sh.getLastRow() < 2) return [];
  const last = sh.getLastRow(), from = scanAll ? 2 : Math.max(2, last - TASK_SCAN + 1);
  const byName = {}; Object.keys(TASK_ST).forEach(k => { byName[TASK_ST[k]] = k; });
  const iso = v => v instanceof Date && !isNaN(v) ? v.toISOString() : '';
  return sh.getRange(from, 1, last - from + 1, TASK_HEAD.length).getValues().map((r, i) => {
    let meta = null;
    try { meta = JSON.parse(r[TK.meta - 1] || 'null'); } catch (e) { meta = null; }
    if (!meta || !Array.isArray(meta.s)) return null;
    return {
      row: from + i, id: String(r[TK.id - 1]).trim(), plate: String(r[TK.plate - 1]).trim(), no: String(r[TK.no - 1]),
      note: String(r[TK.note - 1]), st: byName[r[TK.st - 1]] || 'new', created: iso(r[TK.created - 1]), by: String(r[TK.by - 1]),
      upd: iso(r[TK.upd - 1]), ack: iso(r[TK.ack - 1]), stops: meta.s, cross: Array.isArray(meta.x) ? meta.x : [],
    };
  }).filter(t => t && t.id && t.plate);
}

/** Текст, который Google Таблица не примет за формулу. */
function cellText_(s) { s = String(s == null ? '' : s); return /^[=+\-@]/.test(s) ? "'" + s : s; }

function taskWrite_(sh, t) {
  const tz = Session.getScriptTimeZone(), fmt = s => s ? Utilities.formatDate(new Date(s), tz, 'dd.MM HH:mm') : '';
  const line = s => [s.c, s.z].filter(String).join(' ') + (s.c || s.z ? ', ' : '') + s.a + (s.la !== '' && s.la != null ? ' [' + s.la + ', ' + s.lo + ']' : '') + (s.f || s.u ? ' (' + (s.f ? fmt(s.f) : '') + (s.u ? ' – ' + fmt(s.u) : '') + ')' : '') +
    (s.ev ? ' ✓ ' + fmt(s.et) : '');
  const kind = k => t.stops.filter(s => s.t === k).map(line).join('\n');
  const d = s => s ? new Date(s) : '';
  const cross = (t.cross || []).map(x => CROSS_KINDS[x.k] + (x.n ? ': ' + x.n : '') + (x.t ? ' (' + fmt(x.t) + ')' : '') +
    (x.p !== '' && x.p != null ? ' — ' + x.p + ' ' + (x.cur || '') : '')).join('\n');
  const row = [t.id, cellText_(t.plate), cellText_(t.no), cellText_(kind('load')), cellText_(kind('unload')), cellText_(cross), cellText_(t.note), TASK_ST[t.st],
               d(t.created), cellText_(t.by), d(t.upd), d(t.ack), JSON.stringify({ s: t.stops, x: t.cross || [] })];
  if (!t.row) t.row = sh.getLastRow() + 1;
  sh.getRange(t.row, 1, 1, row.length).setValues([row]);
  sh.getRange(t.row, TK.created, 1, 1).setNumberFormat('dd.MM.yyyy HH:mm');
  sh.getRange(t.row, TK.upd, 1, 2).setNumberFormat('dd.MM.yyyy HH:mm');
}

/** То, что уходит в приложения: короткие ключи. Водителю — без стоимости переправ. */
function taskPublic_(t, forDriver) {
  const num = v => v === '' || v == null ? '' : Number(v);
  return { id: t.id, p: t.plate, no: t.no, note: t.note, st: t.st, cr: t.created, by: t.by, up: t.upd, ack: t.ack,
           s: t.stops.map(s => ({ t: s.t, a: s.a, c: s.c || '', z: s.z || '', la: num(s.la), lo: num(s.lo), f: s.f || '', u: s.u || '', ev: s.ev || '', et: s.et || '' })),
           x: (t.cross || []).map(x => forDriver ? { k: x.k, n: x.n || '', t: x.t || '' } : { k: x.k, n: x.n || '', t: x.t || '', p: num(x.p), cur: x.cur || '' }) };
}

/** Входит ли машина водителя в лицензию (те же правила, что для диспетчера). */
function carLicensed_(car) {
  const plate = String(car.plate).trim();
  return licensedCars_(fleet_(), licenseState_()).some(c => c.plate === plate);
}

/** Задания машины для приложения водителя: текущие и завершённые за последние дни. */
function tasksForCar_(car) {
  if (!carLicensed_(car)) return [];
  const plate = String(car.plate).trim(), since = new Date(Date.now() - TASK_RECENT_DAYS * 864e5).toISOString();
  const rank = { new: 0, accepted: 1, done: 2, cancelled: 3 };
  return taskRead_(taskSheet_(false), false)
    .filter(t => t.plate === plate && (t.st === 'new' || t.st === 'accepted' || (t.upd || t.created) >= since))
    .sort((a, b) => rank[a.st] - rank[b.st] || (a.created < b.created ? 1 : -1))
    .slice(0, TASK_FOR_DRIVER).map(t => taskPublic_(t, true));
}

/** Водитель нажал «Принял». */
function taskAck_(car, req) {
  if (!carLicensed_(car)) return { ok: false, error: 'not_licensed', message: 'Задания недоступны для этой машины' };
  const id = String(req.id || '').trim(), plate = String(car.plate).trim();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy', message: 'Сервер занят, повтор через минуту' };
  try {
    const sh = taskSheet_(false), t = taskRead_(sh, false).find(x => x.id === id && x.plate === plate);
    if (!t) return { ok: false, error: 'task_not_found', message: 'Задание не найдено' };
    if (t.st === 'new') { t.st = 'accepted'; t.ack = new Date().toISOString(); taskWrite_(sh, t); }
  } finally { lock.releaseLock(); }
  return { ok: true, tasks: tasksForCar_(car) };
}

/** Под блокировкой записи событий: отметки загрузки/разгрузки, которые водитель привязал к точке задания. */
function taskLinkEvents_(car, events) {
  const links = events.filter(ev => ev && ev.task && (ev.type === 'load' || ev.type === 'unload') && Number.isInteger(ev.stop));
  if (!links.length) return;
  try {
    const sh = taskSheet_(false);
    if (!sh || !carLicensed_(car)) return;
    const plate = String(car.plate).trim(), all = taskRead_(sh, false), changed = {};
    links.forEach(ev => {
      const t = all.find(x => x.id === String(ev.task) && x.plate === plate);
      const s = t && t.st !== 'cancelled' ? t.stops[ev.stop] : null;
      if (!s || s.t !== ev.type || (s.ev && s.ev !== ev.id)) return;
      s.ev = String(ev.id); s.et = new Date(ev.ts).toISOString();
      if (t.st === 'new') { t.st = 'accepted'; t.ack = new Date().toISOString(); }   // водитель уже работает по заданию
      if (t.stops.every(x => x.ev)) t.st = 'done';
      changed[t.id] = t;
    });
    Object.keys(changed).forEach(k => taskWrite_(sh, changed[k]));
  } catch (err) { logError_('tasks', err); }      // задание не должно мешать записи отметки
}

/** Задания для Kabina Dispo: машины из лицензии; текущие и изменённые не раньше from. */
function adminTasks_(cars, from) {
  const ok = {}; cars.forEach(c => { ok[c.plate] = 1; });
  const since = from ? from.toISOString() : '';
  return taskRead_(taskSheet_(false), true)
    .filter(t => ok[t.plate] && (t.st === 'new' || t.st === 'accepted' || (t.upd || t.created) >= since)).map(t => taskPublic_(t));
}

/** Диспетчер создаёт или меняет задание (op save), отменяет (cancel) или закрывает вручную (done). */
function adminTaskEdit_(req, cars) {
  const bad = m => ({ ok: false, error: 'bad_request', message: m });
  const str = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n);
  const when = v => { if (!v) return ''; const d = new Date(v); return isNaN(d) ? null : d.toISOString(); };
  const op = String(req.op || 'save'), id = str(req.id, 40);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy', message: 'Таблица занята, попробуйте ещё раз' };
  try {
    const sh = taskSheet_(true), all = taskRead_(sh, true), now = new Date().toISOString();
    let t = id ? all.find(x => x.id === id) : null;
    if (id && !t) return { ok: false, error: 'task_not_found', message: 'Задание не найдено' };
    // машину проверяем и у существующего задания: после окончания лицензии её задания менять нельзя
    const plateOk = p => cars.some(c => c.plate === p);
    if (t && !plateOk(t.plate)) return { ok: false, error: 'not_licensed', message: 'Машина не входит в лицензию' };
    if (op === 'cancel' || op === 'done') {
      if (!t) return bad('Нет задания');
      if (t.st !== 'done' && t.st !== 'cancelled') { t.st = op === 'cancel' ? 'cancelled' : 'done'; t.upd = now; taskWrite_(sh, t); }
      return { ok: true, task: taskPublic_(t) };
    }
    if (op !== 'save') return bad('Неизвестное действие');
    const plate = str(req.plate, 40);
    if (!plateOk(plate)) return { ok: false, error: 'not_licensed', message: 'Машина не входит в лицензию или не найдена' };
    const raw = Array.isArray(req.stops) ? req.stops : [];
    if (!raw.length || raw.length > TASK_STOPS) return bad('Нужна хотя бы одна точка (не больше ' + TASK_STOPS + ')');
    const stops = [];
    for (let i = 0; i < raw.length; i++) {
      const s = raw[i] || {}, a = str(s.a, 300), f = when(s.f), u = when(s.u), c = str(s.c, 2).toUpperCase(), z = str(s.z, 12);
      const hasGeo = s.la !== '' && s.la != null, la = Number(s.la), lo = Number(s.lo);
      if ((s.t !== 'load' && s.t !== 'unload') || !a || f === null || u === null) return bad('Точка ' + (i + 1) + ': укажите адрес и верное время');
      if (c && !/^[A-Z]{2}$/.test(c)) return bad('Точка ' + (i + 1) + ': страна — двухбуквенный код (DE, PL…)');
      if (hasGeo && !(isFinite(la) && isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180)) return bad('Точка ' + (i + 1) + ': неверные координаты');
      const old = t && t.stops[i] && t.stops[i].t === s.t ? t.stops[i] : null;     // отметка водителя сохраняется
      stops.push({ t: s.t, a: a, c: c, z: z, la: hasGeo ? Math.round(la * 1e6) / 1e6 : '', lo: hasGeo ? Math.round(lo * 1e6) / 1e6 : '',
                   f: f, u: u, ev: old ? old.ev || '' : '', et: old ? old.et || '' : '' });
    }
    const rawX = Array.isArray(req.cross) ? req.cross : [];
    if (rawX.length > TASK_CROSS) return bad('Не больше ' + TASK_CROSS + ' переправ');
    const cross = [];
    for (let i = 0; i < rawX.length; i++) {
      const x = rawX[i] || {}, tt = when(x.t), hasP = x.p !== '' && x.p != null, p = Number(x.p), cur = str(x.cur, 3).toUpperCase();
      if (!CROSS_KINDS[x.k] || tt === null || (hasP && !(isFinite(p) && p >= 0 && p < 1e6)) || (cur && !/^[A-Z]{3}$/.test(cur)))
        return bad('Переправа ' + (i + 1) + ': проверьте вид, время и стоимость');
      cross.push({ k: x.k, n: str(x.n, 120), t: tt, p: hasP ? Math.round(p * 100) / 100 : '', cur: cur });
    }
    if (t && t.st === 'done') return bad('Задание уже выполнено');
    if (!t) t = { id: 'T' + Utilities.getUuid().replace(/-/g, '').slice(0, 9).toUpperCase(), created: now, by: str(req.by, 60) || 'Kabina Dispo', ack: '' };
    // изменённое задание водитель подтверждает заново
    Object.assign(t, { plate: plate, no: str(req.no, 60), note: str(req.note, 1000), stops: stops, cross: cross, st: stops.every(x => x.ev) ? 'done' : 'new', ack: '', upd: now });
    taskWrite_(sh, t);
    return { ok: true, task: taskPublic_(t) };
  } finally { lock.releaseLock(); }
}

function costsMenu() {
  tollSheet_();
  const r = costSheet_();
  SpreadsheetApp.getActiveSpreadsheet().setActiveSheet(r.sh);
  SpreadsheetApp.getUi().alert('Лист «' + COSTS + '»' + (r.added ? ': добавлено машин — ' + r.added + '.' : ' открыт.') +
    '\n\nЗаполните строку «' + COST_DEFAULT + '» (действует на все машины), а в строках машин — только то, что отличается. ' +
    'Себестоимость видна в Kabina Dispo на вкладке «Себестоимость».\n\nСтавки дорожных сборов Kabina обновляет сама; ' +
    'свои ставки (договор, скидки, виньетки) можно задать на листе «' + TOLLS + '».');
}

/* ===================== Маршруты (openrouteservice) =====================
   Плечо — две соседние по времени отметки одной машины с GPS. Для плеча строим грузовой маршрут (driving-hgv)
   и делим его км по странам, а внутри страны — на платные дороги (tollways, по разметке OpenStreetMap),
   главные дороги (waytype «State Road»: автомагистрали, федеральные и т. п.) и паромы. Результат — в листе «Маршруты». */
const ROUTES = 'Маршруты';
const ROUTE_HEAD = ['Откуда (ID записи)', 'Куда (ID записи)', 'Госномер', 'Время отправления', 'Км по маршруту', 'Км по странам', 'Рассчитано', 'Ошибка',
                    'Страна отправления', 'Страна прибытия'];
const ORS_URL = 'https://api.openrouteservice.org/v2/directions/driving-hgv/json';
const ROUTES_PER_CALL = 25;          // за один запрос диспетчера (ограничение openrouteservice — 40 маршрутов в минуту)
const ROUTE_MAX_KM = 2500;           // плечо по прямой длиннее — скорее всего ошибка GPS, не считаем
// country_id openrouteservice → ISO 3166 (https://giscience.github.io/openrouteservice/technical-details/country-list)
const ORS_COUNTRY = { 2: 'AL', 11: 'AT', 17: 'BE', 23: 'BA', 30: 'BG', 49: 'HR', 51: 'CY', 52: 'CZ', 53: 'DK', 63: 'EE', 69: 'FI',
  70: 'FR', 74: 'DE', 75: 'DE', 78: 'GR', 88: 'HU', 94: 'IE', 97: 'IT', 110: 'LV', 116: 'LT', 117: 'LU', 118: 'MK', 124: 'MT',
  129: 'MD', 132: 'ME', 141: 'NL', 148: 'NO', 159: 'PL', 160: 'PT', 162: 'RO', 175: 'RS', 179: 'SK', 180: 'SI', 187: 'ES',
  192: 'SE', 193: 'CH', 200: 'NL', 206: 'TR', 211: 'UA', 213: 'GB' };

function orsKey_() { return PropertiesService.getScriptProperties().getProperty('ORS_KEY') || ''; }

function routesSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(ROUTES);
  if (!sh) {
    sh = ss.insertSheet(ROUTES);
    sh.getRange(1, 1, 1, ROUTE_HEAD.length).setValues([ROUTE_HEAD]).setFontWeight('bold').setBackground('#e8eef9');
    sh.setFrozenRows(1);
    try { sh.protect().setDescription('Заполняется скриптом — маршруты для расчёта дорожных сборов').setWarningOnly(true); } catch (e) {}
  }
  return sh;
}

/** Кеш маршрутов: «idA|idB» → { km, c: { DE: { k, t, m, f } }, err }. */
function routesCache_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(ROUTES), res = {};
  if (!sh || sh.getLastRow() < 2) return res;
  sh.getRange(2, 1, sh.getLastRow() - 1, ROUTE_HEAD.length).getValues().forEach(r => {
    const k = String(r[0]) + '|' + String(r[1]);
    let c = null; try { c = r[5] ? JSON.parse(r[5]) : null; } catch (e) {}
    res[k] = { km: Number(r[4]) || 0, c: c, err: String(r[7] || ''), s: String(r[8] || ''), e: String(r[9] || '') };
  });
  return res;
}

/** Плечи (соседние отметки с GPS) машин из списка за период. */
function routeLegs_(from, to, plates) {
  const ev = adminLog_(from, to, '').filter(e => plates[e.p] && e.la != null && e.lo != null);
  const by = {};
  ev.forEach(e => { (by[e.p] = by[e.p] || []).push(e); });
  const legs = [];
  Object.keys(by).forEach(p => {
    const list = by[p].sort((a, b) => a.t < b.t ? -1 : a.t > b.t ? 1 : 0);
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i];
      if (Math.abs(a.la - b.la) < 1e-4 && Math.abs(a.lo - b.lo) < 1e-4) continue;    // стоял на месте
      legs.push({ a: a, b: b, p: p });
    }
  });
  return legs;
}

/** Декодирование encoded polyline (точность 5) → [[lat, lon], …]. */
function polyline_(str) {
  const pts = []; let i = 0, lat = 0, lon = 0;
  while (i < str.length) {
    for (let k = 0; k < 2; k++) {
      let shift = 0, res = 0, b;
      do { b = str.charCodeAt(i++) - 63; res |= (b & 31) << shift; shift += 5; } while (b >= 32);
      const d = (res & 1) ? ~(res >> 1) : (res >> 1);
      if (k === 0) lat += d; else lon += d;
    }
    pts.push([lat / 1e5, lon / 1e5]);
  }
  return pts;
}
function distKm_(a, b) {
  const R = 6371, r = x => x * Math.PI / 180, dLa = r(b[0] - a[0]), dLo = r(b[1] - a[1]);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Ответ openrouteservice → км по странам: k — всего, t — платные, m — главные дороги, f — паром. */
function routeSplit_(route) {
  const pts = polyline_(route.geometry), n = pts.length - 1;
  if (n < 1) return { km: 0, c: {} };
  const seg = []; for (let i = 0; i < n; i++) seg.push(distKm_(pts[i], pts[i + 1]));
  const fill = (ex, def) => { const a = new Array(n).fill(def); ((ex && ex.values) || []).forEach(v => { for (let i = v[0]; i < v[1] && i < n; i++) a[i] = v[2]; }); return a; };
  const ex = route.extras || {}, cn = fill(ex.countryinfo, -1), tl = fill(ex.tollways, 0), wt = fill(ex.waytypes || ex.waytype, 0);
  const total = route.summary && route.summary.distance ? route.summary.distance / 1000 : seg.reduce((a, b) => a + b, 0);
  const sum = seg.reduce((a, b) => a + b, 0) || 1, scale = total / sum, c = {};
  for (let i = 0; i < n; i++) {
    const iso = ORS_COUNTRY[cn[i]] || (cn[i] >= 0 ? '#' + cn[i] : '?'), d = seg[i] * scale;
    const o = c[iso] = c[iso] || { k: 0, t: 0, m: 0, f: 0 };
    o.k += d; if (tl[i] === 1) o.t += d; if (wt[i] === 1) o.m += d; if (wt[i] === 9) o.f += d;
  }
  Object.keys(c).forEach(k => { ['k', 't', 'm', 'f'].forEach(x => { c[k][x] = Math.round(c[k][x] * 10) / 10; }); });
  const iso = id => ORS_COUNTRY[id] || '';
  return { km: Math.round(total * 10) / 10, c: c, s: iso(cn[0]), e: iso(cn[n - 1]) };
}

/** Посчитать маршруты, которых нет в кеше (не больше ROUTES_PER_CALL). Возвращает число ещё не посчитанных. */
function computeRoutes_(legs, cache, limit) {
  const key = orsKey_(); if (!key) return legs.filter(l => !cache[l.a.i + '|' + l.b.i]).length;
  const todo = legs.filter(l => !cache[l.a.i + '|' + l.b.i] && distKm_([l.a.la, l.a.lo], [l.b.la, l.b.lo]) < ROUTE_MAX_KM);
  const now = todo.slice(0, limit), rows = [];
  for (let i = 0; i < now.length; i += 5) {
    const part = now.slice(i, i + 5);
    const resp = UrlFetchApp.fetchAll(part.map(l => ({
      url: ORS_URL, method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: key, Accept: 'application/json' },
      payload: JSON.stringify({ coordinates: [[l.a.lo, l.a.la], [l.b.lo, l.b.la]], extra_info: ['countryinfo', 'tollways', 'waytype'],
        instructions: false, radiuses: [2000, 2000], options: { vehicle_type: 'hgv' } }),
    })));
    let stop = false;
    resp.forEach((r, j) => {
      const l = part[j], code = r.getResponseCode();
      if (code === 429 || code === 403 || code === 401) { stop = true; return; }     // лимит или ключ — попробуем позже
      let o = { km: 0, c: null, err: '' };
      try {
        const js = JSON.parse(r.getContentText());
        if (code === 200 && js.routes && js.routes[0]) o = routeSplit_(js.routes[0]);
        else o.err = String((js.error && (js.error.message || js.error)) || 'HTTP ' + code).slice(0, 200);
      } catch (e) { o.err = 'HTTP ' + code; }
      cache[l.a.i + '|' + l.b.i] = o;
      rows.push([l.a.i, l.b.i, l.p, new Date(l.a.t), o.km, o.c ? JSON.stringify(o.c) : '', new Date(), o.err || '', o.s || '', o.e || '']);
    });
    if (stop) { if (resp.some(r => r.getResponseCode() === 401 || r.getResponseCode() === 403)) logError_('routes', 'openrouteservice: ключ не подошёл'); break; }
  }
  if (rows.length) {
    const lock = LockService.getScriptLock();
    if (lock.tryLock(20000)) {
      try { const sh = routesSheet_(); sh.getRange(sh.getLastRow() + 1, 1, rows.length, ROUTE_HEAD.length).setValues(rows); }
      finally { lock.releaseLock(); }
    }
  }
  return legs.filter(l => !cache[l.a.i + '|' + l.b.i]).length;
}

/** Для диспетчера: маршруты плеч за период (только машины из лицензии), досчитывая недостающие. */
function adminRoutes_(req, cars) {
  const to = req.to ? new Date(req.to) : new Date();
  let from = req.from ? new Date(req.from) : new Date(to.getTime() - 31 * 864e5);
  if (isNaN(from) || isNaN(to)) return { ok: false, error: 'bad_request', message: 'Неверный период' };
  if (to - from > 100 * 864e5) from = new Date(to.getTime() - 100 * 864e5);
  const plates = {}; cars.forEach(c => { if (!req.plate || c.plate === String(req.plate)) plates[c.plate] = 1; });
  const legs = routeLegs_(from, to, plates), cache = routesCache_();
  const pending = computeRoutes_(legs, cache, ROUTES_PER_CALL);
  const out = [];
  legs.forEach(l => { const r = cache[l.a.i + '|' + l.b.i]; if (r) out.push({ a: l.a.i, b: l.b.i, km: r.km, c: r.c, s: r.s || undefined, e: r.e || undefined, err: r.err || undefined }); });
  return { ok: true, routes: out, pending: pending, noKey: !orsKey_() };
}

/** Ночью: досчитать маршруты за последние 3 дня, чтобы диспетчеру не ждать. */
function nightlyRoutes_() {
  if (!orsKey_()) return;
  const lim = licenseState_(), cars = licensedCars_(fleet_(), lim), plates = {};
  cars.forEach(c => { plates[c.plate] = 1; });
  const to = new Date(), legs = routeLegs_(new Date(to.getTime() - 3 * 864e5), to, plates);
  computeRoutes_(legs, routesCache_(), 200);
}

function orsKeyMenu() {
  const ui = SpreadsheetApp.getUi(), cur = orsKey_();
  const r = ui.prompt('Ключ openrouteservice',
    'Нужен для расчёта км по странам и платным дорогам (дорожные сборы).\n' +
    '1. Зарегистрируйтесь бесплатно: https://openrouteservice.org/dev/#/signup\n' +
    '2. В личном кабинете скопируйте ключ (Basic Key) и вставьте сюда.\n' +
    'Бесплатно — около 2000 маршрутов в день, этого хватает на 100+ машин.\n\n' +
    (cur ? 'Сейчас ключ задан (…' + cur.slice(-4) + '). Пустое поле — оставить как есть.' : 'Сейчас ключ не задан.'), ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const v = r.getResponseText().trim();
  if (!v) return;
  const t = UrlFetchApp.fetch(ORS_URL, { method: 'post', contentType: 'application/json', muteHttpExceptions: true, headers: { Authorization: v },
    payload: JSON.stringify({ coordinates: [[13.7373, 51.0504], [14.4378, 50.0755]], extra_info: ['countryinfo'], instructions: false }) });
  if (t.getResponseCode() !== 200) { ui.alert('Ключ не подошёл (ответ ' + t.getResponseCode() + '). Проверьте и попробуйте ещё раз.'); return; }
  PropertiesService.getScriptProperties().setProperty('ORS_KEY', v);
  routesSheet_();
  ui.alert('Ключ сохранён. Проверка Дрезден → Прага прошла. Маршруты будут считаться при открытии Kabina Dispo и ночью (если включено ночное обслуживание).');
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

/* ===================== Лицензия =====================
   Ключ лицензии хранится в свойствах скрипта: base64url(JSON {c, s: ID таблицы, n: машин, e: последний день, i})
   + '.' + base64url(подпись ECDSA P-256 / SHA-256 первой части). Скрипт сам проверяет подпись открытым ключом Kabina
   и отдаёт диспетчеру данные только тех машин, что входят в лицензию. Время берётся с серверов Google,
   а не с компьютера диспетчера. Водителей лицензия не касается: их записи принимаются всегда. */
const LIC_PUB = { x: 'VDLlBzdJOYGTCJzkTOva6vSNhL2WPvkukWG87o0fJ3Y', y: 'q7bvnnt59ouy1SSjxJlH-7sfAo1cU0FwSOzsCXoO7ic' };
const LIC_FREE_CARS = 2, LIC_GRACE_DAYS = 14;

/** Состояние лицензии: mode paid | grace | free | expired | invalid, max — сколько машин видит диспетчер. */
function licenseState_(now) {
  now = now || new Date();
  const key = PropertiesService.getScriptProperties().getProperty('LICENSE') || '';
  const free = mode => ({ mode: mode, max: LIC_FREE_CARS, key: key });
  if (!key) return free('free');
  const d = licenseVerify_(key);
  if (!d) return free('invalid');
  if (d.s !== SpreadsheetApp.getActiveSpreadsheet().getId()) return Object.assign(free('invalid'), { other: true });
  let until;
  try { until = Utilities.parseDate(String(d.e) + ' 23:59:59', Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss'); } catch (e) { return free('invalid'); }
  const base = { max: Math.max(LIC_FREE_CARS, Number(d.n) || 0), until: until, company: String(d.c || ''), key: key };
  if (now <= until) return Object.assign({ mode: 'paid', soon: until - now < LIC_GRACE_DAYS * 864e5 }, base);
  const graceEnd = new Date(until.getTime() + LIC_GRACE_DAYS * 864e5);
  if (now <= graceEnd) return Object.assign({ mode: 'grace', graceEnd: graceEnd }, base);
  return Object.assign(free('expired'), { until: until });
}

/** То, что видит приложение диспетчера (без самого ключа). */
function licensePublic_(lim) {
  const o = { mode: lim.mode, max: lim.max, total: lim.total || 0, limited: !!lim.limited };
  if (lim.until) o.until = lim.until.toISOString();
  if (lim.graceEnd) o.graceEnd = lim.graceEnd.toISOString();
  if (lim.soon) o.soon = true;
  if (lim.other) o.other = true;
  if (lim.company) o.company = lim.company;
  return o;
}

/** Машины для диспетчера: при превышении лимита — первые активные по госномеру. */
function licensedCars_(cars, lim) {
  const active = cars.filter(c => c.active).sort((a, b) => a.plate < b.plate ? -1 : a.plate > b.plate ? 1 : 0);
  lim.total = active.length;
  lim.limited = active.length > lim.max;
  if (!lim.limited) return cars;
  const keep = {};
  active.slice(0, lim.max).forEach(c => { keep[c.plate] = 1; });
  return cars.filter(c => keep[c.plate]);
}

/** Содержимое ключа, если подпись верна, иначе null. Результат проверки кешируется на 6 часов. */
function licenseVerify_(key) {
  const parts = String(key).split('.');
  if (parts.length !== 2) return null;
  const cache = CacheService.getScriptCache(), ck = 'lic:' + hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key));
  let ok = cache.get(ck);
  if (ok === null) {
    try { ok = licenseSigOk_(parts[0], parts[1]) ? '1' : '0'; }
    catch (e) { logError_('license', e); return null; }      // сбой проверки не ломает ответ диспетчеру
    cache.put(ck, ok, 21600);
  }
  if (ok !== '1') return null;
  try { return JSON.parse(Utilities.newBlob(b64u_(parts[0])).getDataAsString('UTF-8')); } catch (e) { return null; }
}

function b64u_(s) { s = String(s); while (s.length % 4) s += '='; return Utilities.base64DecodeWebSafe(s); }
function hex_(bytes) { return bytes.map(b => ('0' + (b & 255).toString(16)).slice(-2)).join(''); }

/** Проверка подписи ECDSA P-256 (формат WebCrypto: r||s по 32 байта) — на BigInt, без внешних библиотек. */
function licenseSigOk_(head, sigB64) {
  let sig;
  try { sig = b64u_(sigB64); } catch (e) { return false; }
  if (sig.length !== 64) return false;
  const Z0 = BigInt(0), Z1 = BigInt(1);   // литералы 0n/1n редактор Apps Script не принимает
  const P = BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff');
  const N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
  const G = [BigInt('0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'), BigInt('0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5')];
  const big = bytes => BigInt('0x' + (hex_(bytes) || '0'));
  const r = big(sig.slice(0, 32)), s = big(sig.slice(32));
  if (r < Z1 || r >= N || s < Z1 || s >= N) return false;
  const Q = [big(b64u_(LIC_PUB.x)), big(b64u_(LIC_PUB.y))];
  const z = big(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, head, Utilities.Charset.US_ASCII));
  const mod = (a, m) => { a %= m; return a < Z0 ? a + m : a; };
  const inv = (a, m) => {            // обратный по модулю (расширенный алгоритм Евклида)
    let [x0, x1, r0, r1] = [Z0, Z1, m, mod(a, m)];
    while (r1) { const q = r0 / r1; [x0, x1] = [x1, x0 - q * x1]; [r0, r1] = [r1, r0 - q * r1]; }
    return mod(x0, m);
  };
  // Точки в якобиевых координатах [X, Y, Z]; Z = 0 — бесконечность.
  const dbl = p => {
    const [X, Y, Z] = p; if (!Z || !Y) return [Z0, Z1, Z0];
    const YY = Y * Y % P, S = BigInt(4) * X * YY % P, ZZ = Z * Z % P, M = BigInt(3) * (X - ZZ) * (X + ZZ) % P;
    const X3 = mod(M * M - BigInt(2) * S, P);
    return [X3, mod(M * (S - X3) - BigInt(8) * YY * YY, P), BigInt(2) * Y * Z % P];
  };
  const add = (p, q) => {
    if (!p[2]) return q; if (!q[2]) return p;
    const Z1Z1 = p[2] * p[2] % P, Z2Z2 = q[2] * q[2] % P;
    const U1 = p[0] * Z2Z2 % P, U2 = q[0] * Z1Z1 % P, S1 = p[1] * q[2] * Z2Z2 % P, S2 = q[1] * p[2] * Z1Z1 % P;
    if (U1 === U2) return S1 === S2 ? dbl(p) : [Z0, Z1, Z0];
    const H = mod(U2 - U1, P), R = mod(S2 - S1, P), HH = H * H % P, HHH = H * HH % P, V = U1 * HH % P;
    const X3 = mod(R * R - HHH - BigInt(2) * V, P);
    return [X3, mod(R * (V - X3) - S1 * HHH, P), H * p[2] * q[2] % P];
  };
  const w = inv(s, N), u1 = z * w % N, u2 = r * w % N;
  const g = [G[0], G[1], Z1], q = [Q[0], Q[1], Z1], gq = add(g, q);
  let acc = [Z0, Z1, Z0];
  for (let i = 255; i >= 0; i--) {   // u1·G + u2·Q за один проход (приём Шамира)
    acc = dbl(acc);
    const b1 = (u1 >> BigInt(i)) & Z1, b2 = (u2 >> BigInt(i)) & Z1;
    if (b1 && b2) acc = add(acc, gq); else if (b1) acc = add(acc, g); else if (b2) acc = add(acc, q);
  }
  if (!acc[2]) return false;
  const zi = inv(acc[2], P);
  return acc[0] * zi % P * zi % P % N === r;
}

/** Строка о лицензии для меню и отчёта поддержки. */
function licenseText_(lim) {
  const day = d => Utilities.formatDate(d, Session.getScriptTimeZone(), 'dd.MM.yyyy');
  if (lim.mode === 'paid') return 'ключ действует до ' + day(lim.until) + ', машин: ' + lim.max + (lim.company ? ' (' + lim.company + ')' : '');
  if (lim.mode === 'grace') return 'срок ключа истёк ' + day(lim.until) + '; до ' + day(lim.graceEnd) + ' ограничений нет, потом — ' + LIC_FREE_CARS + ' машины';
  if (lim.mode === 'expired') return 'срок ключа истёк ' + day(lim.until) + ' — бесплатный режим, ' + LIC_FREE_CARS + ' машины';
  if (lim.mode === 'invalid') return (lim.other ? 'ключ выпущен для другой таблицы' : 'ключ не прошёл проверку подписи') + ' — бесплатный режим, ' + LIC_FREE_CARS + ' машины';
  return 'ключ не введён — бесплатный режим, ' + LIC_FREE_CARS + ' машины';
}

function licenseMenu() {
  const ui = SpreadsheetApp.getUi(), props = PropertiesService.getScriptProperties(), cur = props.getProperty('LICENSE') || '';
  const r = ui.prompt('Ключ лицензии Kabina',
    'Сейчас: ' + licenseText_(licenseState_()) + '.\n\n' +
    'Вставьте ключ из письма. Чтобы удалить ключ, введите «-».\nID этой таблицы (нужен для выпуска ключа): ' + SpreadsheetApp.getActiveSpreadsheet().getId(),
    ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const v = r.getResponseText().replace(/\s+/g, '');
  if (v === '-') { props.deleteProperty('LICENSE'); ui.alert('Ключ удалён.'); return; }
  if (!/^[\w-]{20,}\.[\w-]{40,}$/.test(v)) { ui.alert('Это не похоже на ключ Kabina. Скопируйте его из письма целиком.'); return; }
  props.setProperty('LICENSE', v);
  const lim = licenseState_();
  ui.alert(lim.mode === 'paid' || lim.mode === 'grace' ? 'Ключ сохранён: ' + licenseText_(lim) + '.'
    : 'Ключ сохранён, но не действует: ' + licenseText_(lim) + '. Проверьте, что ключ выпущен для этой таблицы, или напишите в поддержку Kabina.');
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
    .addItem('Расходы машин (себестоимость)', 'costsMenu')
    .addItem('Ключ openrouteservice (маршруты)', 'orsKeyMenu')
    .addSeparator()
    .addItem('Ссылка для диспетчера', 'dispatcherMenu')
    .addItem('Сменить ключ диспетчера', 'dispatcherResetMenu')
    .addItem('Ключ лицензии', 'licenseMenu')
    .addSeparator()
    .addItem('Архивировать старые записи сейчас', 'archiveMenu')
    .addItem('Включить автоархив (1-го числа каждого месяца)', 'archiveTriggerMenu')
    .addItem('Пересчитать состояние машин', 'rebuildMenu')
    .addSeparator()
    .addItem('Проверить и починить таблицу', 'repairMenu')
    .addItem('Включить ночное обслуживание (копии и города)', 'nightlyTriggerMenu')
    .addItem('Резервную копию сейчас', 'backupMenu')
    .addItem('Отчёт для поддержки', 'supportMenu')
    .addSeparator()
    .addItem('Обновить скрипт (версия ' + SCRIPT_VERSION + ')', 'updateMenu')
    .addToUi();
  // после обновления скрипта листы себестоимости появляются сами (без меню)
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (ss.getSheetByName(CARS)) {
      if (!ss.getSheetByName(COSTS)) costSheet_();
      if (!ss.getSheetByName(TOLLS)) tollSheet_();
    }
  } catch (e) { logError_('onOpen', e); }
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
  if (!ss.getSheetByName(COSTS)) costSheet_();
  if (!ss.getSheetByName(TOLLS)) tollSheet_();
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
  const night = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'nightly');
  add(night, 'Ночное обслуживание: резервная копия журнала (14 дней) и дозаполнение городов',
    night ? '' : 'Рекомендуем: «Включить ночное обслуживание (копии и города)».');

  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const bad = rows.filter(r => !r[0]).length;
  const html = '<div style="font:14px Arial,sans-serif;line-height:1.45">' +
    '<p><b>' + (bad ? 'Нужно исправить: ' + bad : 'Всё готово — можно отправлять ссылки водителям.') + '</b> Версия скрипта: ' + SCRIPT_VERSION + '.</p>' +
    rows.map(r => '<p style="margin:6px 0">' + (r[0] ? '✅ ' : '⚠️ ') + esc(r[1]) +
      (r[2] ? '<br><span style="color:#555">' + esc(r[2]) + '</span>' : '') + '</p>').join('') +
    (key && id ? '<p style="margin-top:12px">Ссылка диспетчера: <input style="width:100%;font:12px monospace" readonly onclick="this.select()" value="' +
      esc(dispatcherLink_(key)) + '"></p>' : '') +
    '<p style="margin-top:12px"><a href="' + SETUP_URL + '" target="_blank">Подробная инструкция</a></p></div>';
  ui.showModalDialog(HtmlService.createHtmlOutput(html).setWidth(600).setHeight(520), 'Мастер установки Kabina');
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


/* ===================== Ночное обслуживание =====================
   Каждую ночь (~2:00): резервная копия журнала и автомобилей (хранится 14 дней) и дозаполнение
   населённых пунктов, которые днём не определились (исчерпан лимит геокодера или сбой). */
const BACKUP_DAYS = 14;
const BACKUP_PREFIX = 'Kabina — копия ';
const GEO_PER_NIGHT = 300;          // ≤ 1/3 суточного лимита геокодера обычного аккаунта Google (1000)

function nightly() {
  try { backupNow_(); } catch (e) { logError_('backup', e); }
  try { backfillPlaces_(); } catch (e) { logError_('places', e); }
  try { nightlyRoutes_(); } catch (e) { logError_('routes', e); }
}

function nightlyTriggerMenu() {
  const has = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'nightly');
  if (!has) ScriptApp.newTrigger('nightly').timeBased().everyDays(1).atHour(2).create();
  SpreadsheetApp.getUi().alert(has ? 'Ночное обслуживание уже включено.' :
    'Включено: каждую ночь около 2:00 создаётся резервная копия журнала и автомобилей (хранится ' + BACKUP_DAYS +
    ' дней, папка «Kabina — резервные копии» на Диске) и дозаполняются населённые пункты.');
}

function backupMenu() {
  const r = backupNow_();
  SpreadsheetApp.getUi().alert('Резервная копия создана: «' + r.name + '» (записей журнала: ' + r.rows + ').\n' +
    'Папка на Диске: «Kabina — резервные копии». Старше ' + BACKUP_DAYS + ' дней удалено: ' + r.removed + '.');
}

/** Копия листов «Журнал» и «Автомобили» в отдельную таблицу; копии старше BACKUP_DAYS дней — в корзину. */
function backupNow_() {
  const src = SpreadsheetApp.getActiveSpreadsheet(), tz = Session.getScriptTimeZone();
  const name = BACKUP_PREFIX + Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const folder = backupFolder_();
  // одна копия в день: повторный запуск перезаписывает сегодняшнюю
  const same = folder.getFilesByName(name);
  while (same.hasNext()) same.next().setTrashed(true);
  const data = {};
  [LOG, CARS].forEach(n => {                 // читаем под блокировкой, чтобы не попасть на середину записи
    const sh = src.getSheetByName(n);
    data[n] = sh ? sh.getDataRange().getValues() : [];
  });
  const copy = SpreadsheetApp.create(name);
  try { DriveApp.getFileById(copy.getId()).moveTo(folder); } catch (e) { /* останется в корне Диска */ }
  const first = copy.getSheets()[0].setName(LOG);
  [LOG, CARS].forEach((n, i) => {
    const v = data[n]; if (!v.length) return;
    const sh = i ? copy.insertSheet(n) : first;
    if (sh.getMaxRows() < v.length) sh.insertRowsAfter(sh.getMaxRows(), v.length - sh.getMaxRows());
    if (sh.getMaxColumns() < v[0].length) sh.insertColumnsAfter(sh.getMaxColumns(), v[0].length - sh.getMaxColumns());
    sh.getRange(1, 1, v.length, v[0].length).setValues(v);
    sh.getRange(1, 1, 1, v[0].length).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  const limit = Utilities.formatDate(new Date(Date.now() - BACKUP_DAYS * 864e5), tz, 'yyyy-MM-dd');
  let removed = 0;
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next(), d = f.getName().slice(BACKUP_PREFIX.length);
    if (f.getName().indexOf(BACKUP_PREFIX) === 0 && /^\d{4}-\d\d-\d\d$/.test(d) && d < limit) { f.setTrashed(true); removed++; }
  }
  return { name: name, rows: Math.max(0, data[LOG].length - 1), removed: removed };
}

function backupFolder_() {
  const props = PropertiesService.getScriptProperties(), ssId = SpreadsheetApp.getActiveSpreadsheet().getId();
  try {
    const id = props.getProperty('BACKUP_ROOT');
    if (id && props.getProperty('BACKUP_FOR') === ssId) { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; }
  } catch (err) { /* создадим */ }
  const f = DriveApp.createFolder('Kabina — резервные копии');
  props.setProperties({ BACKUP_ROOT: f.getId(), BACKUP_FOR: ssId });
  return f;
}

/** Населённые пункты для загрузок/разгрузок/заправок с GPS, где колонка пустая. Геокодер вызывается без блокировки,
 *  запись — под блокировкой и только если строка всё ещё та же (по ID). */
function backfillPlaces_() {
  const sh = sheet_(LOG), last = sh.getLastRow();
  if (last < 2) return 0;
  const from = Math.max(2, last - DEDUP_ROWS + 1), n = last - from + 1;
  const v = sh.getRange(from, 1, n, LOG_HEAD.length).getValues();
  const byLabel = {}; Object.keys(LABELS).forEach(k => { byLabel[LABELS[k]] = k; });
  const todo = [];
  for (let i = 0; i < n && todo.length < GEO_PER_NIGHT; i++) {
    const r = v[i], type = byLabel[r[L.type - 1]];
    if (!PLACE_TYPES[type] || String(r[L.place - 1]).trim()) continue;
    if (typeof r[5] !== 'number' || typeof r[6] !== 'number') continue;
    todo.push({ row: from + i, id: String(r[L.id - 1]), lat: r[5], lon: r[6] });
  }
  const found = [];
  for (const t of todo) {
    let p;
    try { p = place_(t.lat, t.lon, true); } catch (e) { break; }     // лимит исчерпан — продолжим следующей ночью
    if (p) found.push([t, p]);
  }
  if (!found.length) return 0;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(60000)) return 0;
  let filled = 0;
  try {
    found.forEach(([t, p]) => {
      if (String(sh.getRange(t.row, L.id).getValue()) !== t.id) return;   // журнал сдвинулся (архив) — пропускаем
      const cell = sh.getRange(t.row, L.place);
      if (!String(cell.getValue()).trim()) { cell.setValue(p); filled++; }
    });
  } finally { lock.releaseLock(); }
  return filled;
}

/* ===================== Проверить и починить =====================
   Безопасные исправления делаются сразу, удаление повторов — только после подтверждения. */
function repairMenu() {
  const ui = SpreadsheetApp.getUi(), done = [], found = [];
  try { setup_(); } catch (e) {
    ui.alert('Структура таблицы нарушена', String(e.message || e) + '\n\nПосле исправления запустите проверку ещё раз.', ui.ButtonSet.OK);
    return;
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  let dups = [];
  try {
    protect_(ss.getSheetByName(CARS), CARS); protect_(ss.getSheetByName(LOG), LOG);
    done.push('Заголовки и защита листов от случайной правки проверены');

    // Журнал
    const log = sheet_(LOG), n = log.getLastRow() - 1;
    if (n > 0) {
      const v = log.getRange(2, 1, n, LOG_HEAD.length).getValues();
      const labels = new Set(Object.keys(LABELS).map(k => LABELS[k]));
      const seen = new Map(); let noId = 0, badType = 0, badDate = 0, badOdo = 0;
      v.forEach((r, i) => {
        const id = String(r[L.id - 1]).trim();
        if (!id) noId++; else if (seen.has(id)) dups.push(i + 2); else seen.set(id, i + 2);
        if (!labels.has(String(r[L.type - 1]))) badType++;
        if (!(r[L.ts - 1] instanceof Date)) badDate++;
        if (r[L.odo - 1] === '' || isNaN(Number(r[L.odo - 1]))) badOdo++;
      });
      log.getRange(2, 1, n, 1).setNumberFormat('dd.MM.yyyy HH:mm');
      log.getRange(2, 10, n, 1).setNumberFormat('dd.MM.yyyy HH:mm:ss');
      log.getRange(2, L.pressed, n, 1).setNumberFormat('dd.MM.yyyy HH:mm');
      done.push('Журнал: записей ' + n + ', форматы дат восстановлены');
      if (noId) found.push('Записей без ID: ' + noId + ' (скорее всего, добавлены вручную; приложение их не видит)');
      if (badType) found.push('Записей с неизвестным событием: ' + badType + ' (проверьте колонку «Событие»)');
      if (badDate) found.push('Записей без правильной даты: ' + badDate);
      if (badOdo) found.push('Записей без одометра: ' + badOdo);
    }

    // Автомобили
    const cars = sheet_(CARS), m = cars.getLastRow() - 1;
    if (m > 0) {
      const c = cars.getRange(2, 1, m, CAR_HEAD.length).getValues();
      const codes = new Map(); let box = 0;
      c.forEach((r, i) => {
        const code = String(r[C.code - 1]).trim().toUpperCase();
        if (!code) return;
        if (codes.has(code)) found.push('Код ' + code + ' повторяется в строках ' + codes.get(code) + ' и ' + (i + 2) + ' — удалите код в одной из них и выполните «Создать коды и ссылки»');
        else codes.set(code, i + 2);
        const a = r[C.active - 1];
        if (a !== true && a !== false) { cars.getRange(i + 2, C.active).insertCheckboxes().setValue(String(a).toLowerCase() !== 'нет'); box++; }
      });
      if (box) done.push('Галочки «Активен» восстановлены: ' + box);
      const noCode = c.filter(r => String(r[C.plate - 1]).trim() && !String(r[C.code - 1]).trim()).length;
      if (noCode) found.push('Машин без кода: ' + noCode + ' — выполните «Создать коды и ссылки»');
    }
  } finally { lock.releaseLock(); }

  // Пересчёт состояния машин (одометр, смены) — по журналу
  try {
    const cars = sheet_(CARS), m = cars.getLastRow() - 1; let k = 0;
    if (m > 0) cars.getRange(2, C.code, m, 1).getValues().forEach(r => {
      const car = findCar_(r[0]); if (car) { writeCarState_(car, rebuildMeta_(car)); k++; }
    });
    if (k) done.push('Состояние машин пересчитано по журналу: ' + k);
  } catch (e) { found.push('Пересчёт состояния: ' + e); }

  // Ошибки за 7 дней
  const err = ss.getSheetByName(ERRORS);
  if (err && err.getLastRow() > 1) {
    const week = Date.now() - 7 * 864e5;
    const cnt = err.getRange(2, 1, err.getLastRow() - 1, 1).getValues().filter(r => r[0] instanceof Date && r[0].getTime() > week).length;
    if (cnt) found.push('Ошибок сервера за 7 дней: ' + cnt + ' (лист «Ошибки»; при повторах отправьте «Отчёт для поддержки»)');
  }

  if (dups.length && ui.alert('Найдены повторы', 'В журнале ' + dups.length + ' повторных записей (тот же ID). Удалить повторы? ' +
      'Первая запись каждого события останется.', ui.ButtonSet.YES_NO) === ui.Button.YES) {
    const lk = LockService.getScriptLock(); lk.waitLock(30000);
    try {
      const log = sheet_(LOG);
      dups.sort((a, b) => b - a).forEach(row => log.deleteRow(row));
      done.push('Удалено повторов: ' + dups.length);
    } finally { lk.releaseLock(); }
  } else if (dups.length) found.push('Повторных записей: ' + dups.length + ' (не удалены)');

  const esc = x => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const html = '<div style="font:14px Arial,sans-serif;line-height:1.45">' +
    '<p><b>' + (found.length ? 'Нужно внимание: ' + found.length : 'Таблица в порядке.') + '</b></p>' +
    done.map(x => '<p style="margin:5px 0">✅ ' + esc(x) + '</p>').join('') +
    found.map(x => '<p style="margin:5px 0">⚠️ ' + esc(x) + '</p>').join('') + '</div>';
  ui.showModalDialog(HtmlService.createHtmlOutput(html).setWidth(560).setHeight(420), 'Проверка таблицы');
}

/* ===================== Отчёт для поддержки =====================
   Только технические данные: версии, количества, расписания, последние ошибки. Без госномеров, имён, кодов и координат. */
function supportReport_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet(), tz = Session.getScriptTimeZone(), fmt = d => Utilities.formatDate(d, tz, 'yyyy-MM-dd HH:mm');
  const L1 = [];
  L1.push('Kabina — отчёт для поддержки, ' + fmt(new Date()) + ' (' + tz + ')');
  L1.push('Версия скрипта: ' + SCRIPT_VERSION + '; веб-приложение: ' + (webAppId_() ? 'задано' : 'НЕ задано') + '; ключ диспетчера: ' + (adminKey_(false) ? 'есть' : 'нет') +
    '; лицензия: ' + licenseText_(licenseState_()));
  let cells = 0;
  ss.getSheets().forEach(sh => { cells += sh.getMaxRows() * sh.getMaxColumns(); });
  L1.push('Листы: ' + ss.getSheets().map(sh => sh.getName() + ' (' + Math.max(0, sh.getLastRow() - 1) + ')').join(', ') + '; ячеек: ' + cells + ' из 10 000 000');
  try {
    const head = r => ss.getSheetByName(r).getRange(1, 1, 1, r === LOG ? LOG_HEAD.length : CAR_HEAD.length).getValues()[0].join('|');
    L1.push('Заголовки журнала: ' + (head(LOG) === LOG_HEAD.join('|') ? 'как надо' : 'ИЗМЕНЕНЫ'));
    L1.push('Заголовки автомобилей: ' + (head(CARS) === CAR_HEAD.join('|') ? 'как надо' : 'ИЗМЕНЕНЫ'));
  } catch (e) { L1.push('Заголовки: ошибка проверки ' + e); }
  try {
    const cars = sheet_(CARS), m = cars.getLastRow() - 1;
    const c = m > 0 ? cars.getRange(2, 1, m, CAR_HEAD.length).getValues().filter(r => String(r[C.plate - 1]).trim()) : [];
    const act = c.filter(r => r[C.active - 1] === true).length;
    L1.push('Машин: ' + c.length + ' (активных ' + act + ', без кода ' + c.filter(r => !String(r[C.code - 1]).trim()).length + ')');
    const log = sheet_(LOG), n = log.getLastRow();
    if (n > 1) {
      const ts = log.getRange(n, 10).getValue();
      L1.push('Записей журнала: ' + (n - 1) + '; последняя получена: ' + (ts instanceof Date ? fmt(ts) : '—'));
    } else L1.push('Записей журнала: 0');
  } catch (e) { L1.push('Данные: ошибка чтения ' + e); }
  const trg = ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction());
  L1.push('Расписания: ' + (trg.length ? trg.join(', ') : 'нет'));
  const err = ss.getSheetByName(ERRORS);
  if (err && err.getLastRow() > 1) {
    const k = Math.min(15, err.getLastRow() - 1);
    L1.push('Последние ошибки (' + k + '):');
    err.getRange(err.getLastRow() - k + 1, 1, k, ERR_HEAD.length).getValues().forEach(r =>
      L1.push('  ' + (r[0] instanceof Date ? fmt(r[0]) : r[0]) + ' · ' + r[1] + ' · ' + String(r[2]).slice(0, 200) + ' · v' + r[3]));
  } else L1.push('Ошибок нет');
  return L1.join('\n');
}

function supportMenu() {
  const t = supportReport_().replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const html = '<div style="font:14px Arial,sans-serif">Скопируйте текст и отправьте в поддержку Kabina. ' +
    'В отчёте нет госномеров, имён, кодов и координат.<br><br>' +
    '<textarea style="width:100%;height:300px;font:12px monospace" readonly onclick="this.select()">' + t + '</textarea></div>';
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(html).setWidth(640).setHeight(420), 'Отчёт для поддержки');
}
