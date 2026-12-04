'use strict';
/* Kabina Driver — приложение водителя.
   - Телефон привязывается к аккаунту автомобиля по коду (персональная ссылка ...?code=XXXX).
   - Каждая запись сразу отправляется в Google Таблицу (Apps Script). Адрес скрипта компании приходит в ссылке
     (...?code=XXXX&s=ID — ID из адреса https://script.google.com/macros/s/ID/exec), без неё — из config.js.
   - Без связи запись сохраняется на телефоне и досылается автоматически. */

const APP_VERSION = '27 (04.12.2026)';
/* ---------- адрес сервера компании ---------- */
const API_KEY = 'ds-api';
const scriptUrl = id => /^[\w-]{20,200}$/.test(id || '') ? `https://script.google.com/macros/s/${id}/exec` : '';
const scriptId = url => ((url || '').match(/\/macros\/s\/([\w-]+)\/exec/) || [])[1] || '';
const urlApi = scriptUrl(new URLSearchParams(location.search).get('s'));
let API = '';
try { API = localStorage.getItem(API_KEY) || ''; } catch {}
if (!API) API = (window.APP_CONFIG && window.APP_CONFIG.api) || '';
function setApi(url) { API = url; try { localStorage.setItem(API_KEY, url); } catch {} }
// адрес для «Добавить на главный экран»: код и сервер остаются в ссылке
function selfUrl(code) {
  const q = new URLSearchParams(); if (code) q.set('code', code);
  const id = scriptId(API); if (id && API !== ((window.APP_CONFIG || {}).api || '')) q.set('s', id);
  const qs = q.toString(); return location.pathname + (qs ? '?' + qs : '');
}
let scriptVer = null;   // версия скрипта таблицы (приходит в ответах сервера, поле v)

const TYPES = {
  start:  { color: 'var(--start)',  icon: 'i-start' },
  end:    { color: 'var(--end)',    icon: 'i-end' },
  load:   { color: 'var(--load)',   icon: 'i-load',   photos: 'photosCargo' },
  unload: { color: 'var(--unload)', icon: 'i-unload', photos: 'photosDocs' },
  fuel:   { color: 'var(--fuel)',   icon: 'i-fuel',   photos: 'photosReceipts' },
};
// название события — на текущем языке (i18n.js)
Object.keys(TYPES).forEach(k => Object.defineProperty(TYPES[k], 'label', { get: () => t(k) }));

const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, '0');
const fmtDate = d => `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
const fmtTime = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const km = n => Number(n).toLocaleString(LOC());
const num = n => Number(n).toLocaleString(LOC(), { maximumFractionDigits: 2 });
const kmU = n => `${km(n)} ${t('km')}`;
const lU = n => `${num(n)} ${t('l')}`;
const fuelText = e => (e.liters ? ` · ${lU(e.liters)}` : '') + (e.adblue ? ` · AdBlue ${lU(e.adblue)}` : '');
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const sleep = ms => new Promise(r => setTimeout(r, ms));

let toastT;
function toast(msg, kind = '', ms = 3200) {
  const t = $('toast'); t.textContent = msg; t.className = 'toast show ' + kind;
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms);
}

/* ---------- аккаунт автомобиля (localStorage) ---------- */
const ACC_KEY = 'ds-account';
let account = null;
try { account = JSON.parse(localStorage.getItem(ACC_KEY) || 'null'); } catch {}
function saveAccount() { try { localStorage.setItem(ACC_KEY, JSON.stringify(account)); } catch {} }

/* ---------- сервер (Google Apps Script) ---------- */
async function api(action, data = {}) {
  if (!API) throw new Error(t('errNoApi'));
  const body = JSON.stringify({ action, ...data });
  // тайм-аут растёт с размером запроса (фото): 20 с + 1 с на каждые 50 КБ
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 20000 + body.length / 50e3 * 1000);
  try {
    const r = await fetch(API, {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // без CORS-preflight
      body,
    });
    const txt = await r.text();
    let j;
    try { j = JSON.parse(txt); } catch {
      // Apps Script вернул не JSON: страницу ошибки скрипта или входа в Google — показываем её текст
      const plain = txt.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/\s+/g, ' ').trim();
      const e = new Error(`HTTP ${r.status}: ${plain.slice(0, 200) || 'empty response'}`);
      e.transient = r.status >= 500 || r.status === 429 || /too many|lock|timed? ?out|занят/i.test(plain);
      throw e;
    }
    if (j.v) scriptVer = j.v;
    if (!j.ok) {
      const e = new Error(j.message || j.error || 'Server error'); e.code = j.error;
      e.transient = j.error === 'busy' || /too many|lock|занят/i.test(e.message);
      throw e;
    }
    return j;
  } catch (e) {
    if (e.name === 'AbortError') e.transient = true; // тайм-аут: сервер не ответил вовремя
    throw e;
  } finally { clearTimeout(tm); }
}
// временная ошибка (сервер занят, тайм-аут, 5xx) — повторяем с нарастающей паузой: ~2 с, 5 с, 12 с
const RETRY_DELAYS = [2000, 5000, 12000];
const jitter = ms => Math.round(ms * (0.8 + Math.random() * 0.4));
async function apiRetry(action, data) {
  for (let i = 0; ; i++) {
    try { return await api(action, data); }
    catch (e) {
      if (!e.transient || i >= RETRY_DELAYS.length || !navigator.onLine) throw e;
      await new Promise(r => setTimeout(r, jitter(RETRY_DELAYS[i])));
    }
  }
}

/* ---------- локальная очередь (IndexedDB) ---------- */
let db;
function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('driver-shift', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('events', { keyPath: 'id' });
    r.onsuccess = () => { db = r.result; res(); };
    r.onerror = () => rej(r.error);
  });
}
function tx(mode, fn) {
  return new Promise((res, rej) => {
    const t = db.transaction('events', mode); const req = fn(t.objectStore('events'));
    t.oncomplete = () => res(req && req.result); t.onerror = () => rej(t.error);
  });
}
const putEvent = e => tx('readwrite', st => st.put(e));
const delEvent = id => tx('readwrite', st => st.delete(id));

let events = [];
async function loadEvents() {
  const all = await tx('readonly', st => st.getAll());
  events = all.filter(e => account && e.code === account.code).sort((a, b) => a.ts.localeCompare(b.ts));
}

/* ---------- состояние смены (локальные записи + данные из таблицы) ---------- */
function lastOdo() {
  const vals = events.map(e => e.odometer);
  if (account && account.state && account.state.lastOdo != null) vals.push(account.state.lastOdo);
  return vals.length ? Math.max(...vals) : null;
}
function openShift() {
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].type === 'end') return null;
    if (events[i].type === 'start') return events[i];
  }
  return account && account.state ? account.state.shift : null;
}
/* ---------- режим труда и отдыха (Регламент ЕС 561/2006) ----------
   Смена до 13 ч → после неё обычная пауза 11 ч.
   Смена до 15 ч → сокращённая (короткая) пауза 9 ч, не больше 3 раз за неделю (пн 00:00 – вс 24:00).
   Перерыв между сменами меньше 9 ч — это не отдых: смены объединяются в одну (отсчёт 13/15 ч идёт с первой).
   Короткая пауза засчитывается, если смена > 13 ч или отдых до следующей смены от 9 до 11 ч. */
const H = 3600e3;
const RULES = { normal: 13, extended: 15, reducedPerWeek: 3, fullRest: 11, minRest: 9 };

function weekStart(d) {
  const w = new Date(d); w.setHours(0, 0, 0, 0);
  w.setDate(w.getDate() - ((w.getDay() + 6) % 7)); // понедельник
  return w;
}
// все смены: из записей на телефоне + из таблицы (если телефон новый или память очищалась)
function shiftsList() {
  const list = []; let cur = null;
  for (const e of events) {
    if (e.type === 'start') { cur = { start: e.ts, end: null }; list.push(cur); }
    else if (e.type === 'end' && cur) { cur.end = e.ts; cur = null; }
  }
  const srv = (account && account.state && account.state.shifts) || [];
  for (const s of srv) {
    const same = list.find(l => Math.abs(new Date(l.start) - new Date(s.start)) < 120e3);
    if (!same) list.push({ start: s.start, end: s.end });
    else if (!same.end && s.end) same.end = s.end;
  }
  return list.sort((a, b) => a.start.localeCompare(b.start));
}
// периоды работы: смены, между которыми был перерыв меньше 9 ч, — одна смена
function dutyList() {
  const out = [];
  for (const s of shiftsList()) {
    const last = out[out.length - 1];
    if (last && last.end && new Date(s.start) - new Date(last.end) < RULES.minRest * H) { last.end = s.end; last.parts++; }
    else out.push({ start: s.start, end: s.end, parts: 1 });
  }
  return out;
}
// сколько коротких пауз 9 ч уже использовано на этой неделе
function reducedUsed(now, skipOpen) {
  const list = dutyList(), ws = weekStart(now);
  let used = 0;
  list.forEach((s, i) => {
    const st = new Date(s.start);
    if (st < ws || (skipOpen && !s.end)) return;
    const en = s.end ? new Date(s.end) : now, next = list[i + 1];
    const long = en - st > RULES.normal * H;
    const shortRest = s.end && next && new Date(next.start) - en < RULES.fullRest * H;
    if (long || shortRest) used++;
  });
  return used;
}
const fmtWhen = (d, now) => fmtTime(d) + (d.toDateString() === now.toDateString() ? '' : ` (${pad(d.getDate())}.${pad(d.getMonth() + 1)})`);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function limitLine(label, end, now, note) {
  const left = end - now;
  const cls = left <= 0 ? 'bad' : left <= H ? 'warn' : '';
  const txt = t(left <= 0 ? 'expiredAt' : 'until', { t: fmtWhen(end, now) });
  return `<div class="lim ${cls}"><span>${label}</span><b>${txt}</b></div>` + (note ? `<div class="lim-note">${esc(note)}</div>` : '');
}
function pausesLine(left) {
  const cls = left === 0 ? 'bad' : left === 1 ? 'warn' : '';
  return `<div class="lim ${cls}"><span>${t('pauses')}</span><b>${t('pausesLeft', { n: left, m: RULES.reducedPerWeek })}</b></div>`;
}

function applyServerState(st) {
  if (!st || !account) return;
  account.state = st; if (st.plate) account.plate = st.plate; if (st.driver != null) account.driver = st.driver;
  saveAccount();
}

/* ---------- отображение ---------- */
const pending = () => events.filter(e => !e.synced);
const photoN = e => e.photoCount || (e.photos ? e.photos.length : 0);

function render() {
  const bound = !!account;
  $('bindView').hidden = bound; $('mainView').hidden = !bound || statsOpen || rulesOpen || tasksOpen;
  $('statsView').hidden = !bound || !statsOpen; $('rulesView').hidden = !bound || !rulesOpen; $('taskView').hidden = !bound || !tasksOpen;
  if (!bound) return;
  renderTaskBtn();

  $('plate').textContent = account.plate || account.code;
  $('driver').textContent = account.driver || '';

  const sh = openShift(), lo = lastOdo();
  $('status').classList.toggle('on', !!sh);
  if (sh) {
    const now = new Date(), per = dutyList().pop();
    // если перерыв перед этой сменой был меньше 9 ч — отсчёт с начала первой части
    const merged = per && !per.end && per.parts > 1 && new Date(per.start) < new Date(sh.ts);
    const d = new Date(merged ? per.start : sh.ts);
    const usedBefore = reducedUsed(now, true);                 // без текущей смены
    const thisLong = now - d > RULES.normal * H;               // текущая смена уже длиннее 13 ч
    const left = Math.max(0, RULES.reducedPerWeek - usedBefore - (thisLong ? 1 : 0));
    const noReduced = usedBefore >= RULES.reducedPerWeek;
    $('statusT').textContent = t('shiftSince', { t: fmtWhen(d, now) });
    $('statusS').innerHTML =
      (merged ? `<div class="lim-note">${esc(t('mergedNote', { n: RULES.minRest }))}</div>` : '') +
      limitLine(t('limit', { n: RULES.normal }), new Date(+d + RULES.normal * H), now) +
      limitLine(t('limit', { n: RULES.extended }), new Date(+d + RULES.extended * H), now,
        noReduced ? t('noReduced') : '') +
      pausesLine(left);
  } else {
    const now = new Date();
    $('statusT').textContent = t('notStarted');
    $('statusS').innerHTML = `<div>${lo != null ? t('lastOdo', { v: kmU(lo) }) : t('pressStart')}</div>` +
      pausesLine(Math.max(0, RULES.reducedPerWeek - reducedUsed(now, false)));
  }
  document.querySelectorAll('.act').forEach(b => { b.disabled = b.dataset.type === 'start' ? !!sh : !sh; });

  const p = pending().length, cb = $('cloudBtn');
  cb.className = 'iconbtn ' + (p ? (navigator.onLine ? 'wait' : 'bad') : 'ok');
  cb.innerHTML = '<svg><use href="#i-cloud"/></svg>' + (p ? `<span class="badge">${p}</span>` : '');

  const list = events.slice(-50).reverse();
  $('log').innerHTML = list.length ? list.map(e => {
    const ty = TYPES[e.type], d = new Date(e.ts);
    const coords = e.lat != null ? `${e.lat.toFixed(5)}, ${e.lon.toFixed(5)}` : t('noGps');
    const geo = (e.place ? `<span class="pl">${esc(e.place)}</span> · ` : '') + coords;
    const ph = photoN(e) ? ` · <span class="nw">📷${photoN(e)}</span>` : '';
    const st = e.synced ? `<i class="ok" title="${t('inSheet')}">✓</i>` : e.rowSaved ? `<i class="ok" title="${t('inSheet')}">✓</i><i class="wait">📷⏳</i>` : `<i class="wait" title="${t('waitNet')}">⏳</i>`;
    return `<li><span class="ic" style="background:${ty.color}"><svg><use href="#${ty.icon}"/></svg></span>
      <div class="m"><b>${ty.label}${e.type === 'fuel' ? fuelText(e) : ''} ${st}</b><span>${geo}${ph}</span></div>
      <div class="r">${kmU(e.odometer)}<small${e.pressed ? ` class="fixed" title="${t('timeFixed')}"` : ''}>${e.pressed ? '✎ ' : ''}${fmtDate(d)} ${fmtTime(d)}</small></div></li>`;
  }).join('') : `<li class="empty">${t('noRecords')}</li>`;
}

/* ---------- привязка к автомобилю ---------- */
async function bind(code, silent) {
  code = String(code || '').trim().toUpperCase();
  if (!code) return;
  $('bindErr').textContent = ''; $('bindBtn').disabled = true; $('bindBtn').textContent = t('checking');
  try {
    const j = await api('activate', { code });
    account = { code, plate: j.plate, driver: j.driver, state: j.state || null };
    saveAccount();
    // код остаётся в адресе — при «Добавить на главный экран» приложение откроется уже привязанным
    history.replaceState(null, '', selfUrl(code));
    await loadEvents(); render();
    if (!silent) toast(t('connected', { p: j.plate }));
    if (j.tasks) applyTasks(j.tasks);
    showGeoNotice();
    sync();
    if (taskAfterBind) { openTasks(taskAfterBind); taskAfterBind = ''; }
  } catch (e) {
    $('bindErr').textContent = e.code === 'not_found' ? t('errNotFound')
      : e.code === 'disabled' ? t('errDisabled')
      : navigator.onLine ? e.message : t('errNoNetBind');
    render();
  } finally { $('bindBtn').disabled = false; $('bindBtn').textContent = t('connect'); }
}
$('bindForm').addEventListener('submit', ev => { ev.preventDefault(); bind($('bindCode').value); });

// один раз на телефоне: какие данные уходят в таблицу (GDPR — водитель должен знать о сборе геоданных)
function showGeoNotice() {
  try { if (localStorage.getItem('ds-geo-ok')) return; } catch {}
  const d = $('geoDlg'); if (!d || d.open) return;
  d.addEventListener('close', () => { try { localStorage.setItem('ds-geo-ok', new Date().toISOString()); } catch {} }, { once: true });
  d.showModal();
}

function unbind(reason) {
  account = null; try { localStorage.removeItem(ACC_KEY); } catch {}
  history.replaceState(null, '', selfUrl(''));
  events = [];
  $('bindMsg').textContent = reason || t('bindMsg2');
  render();
}

/* ---------- GPS ---------- */
let geo = null, geoState = 'wait', geoWatch = null;
function startGPS() {
  geo = null; setGps('wait', t('gpsWait'));
  if (!('geolocation' in navigator)) return setGps('bad', t('gpsNone'));
  geoWatch = navigator.geolocation.watchPosition(p => {
    if (!geo || p.coords.accuracy <= geo.acc) {
      geo = { lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy) };
      setGps('ok', `${geo.lat.toFixed(5)}, ${geo.lon.toFixed(5)} (±${geo.acc} m)`);
    }
  }, err => {
    if (!geo) setGps('bad', t(err.code === 1 ? 'gpsDenied' : 'gpsFail'));
  }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
}
function stopGPS() { if (geoWatch != null) navigator.geolocation.clearWatch(geoWatch); geoWatch = null; }
function setGps(cls, text) { geoState = cls; $('gps').className = 'gps ' + cls; $('gpsText').textContent = text; }

/* ---------- запись события ---------- */
let curType = null, clock = null, timeEdited = false;
const toLocalInput = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
// самое раннее допустимое время: не раньше предыдущей записи; начало смены — не раньше чем 24 ч назад
function minTime(type) {
  const last = events.length ? new Date(events[events.length - 1].ts) : null;
  const floor = type === 'start' ? new Date(Date.now() - 24 * H) : null;
  return [last, floor].filter(Boolean).reduce((a, b) => (a > b ? a : b), new Date(0));
}
$('tfixBtn').addEventListener('click', () => {
  const now = new Date();
  $('evTime').max = toLocalInput(now); $('evTime').min = toLocalInput(minTime(curType)); $('evTime').value = toLocalInput(now);
  $('tfixBtn').hidden = true; $('tfixEdit').hidden = false; $('evTime').focus();
});
$('evTime').addEventListener('input', () => {
  const v = $('evTime').value; if (!v) return;
  const d = new Date(v); timeEdited = true;
  $('evWhen').textContent = `${fmtDate(d)}  ${fmtTime(d)}`; $('evWhen').classList.add('edited');
  $('tfixHint').className = 'hint'; $('tfixHint').textContent = t('editTimeHint');
});
function openEvent(type) {
  curType = type; const ty = TYPES[type];
  $('evIc').style.background = ty.color; $('evIc').innerHTML = `<svg><use href="#${ty.icon}"/></svg>`;
  $('evTitle').textContent = ty.label;
  const tick = () => { if (timeEdited) return; const d = new Date(); $('evWhen').textContent = `${fmtDate(d)}  ${fmtTime(d)}`; };
  timeEdited = false; $('evWhen').classList.remove('edited');
  // начало/конец смены: водитель мог нажать в тахографе раньше и забыть про приложение
  const canFix = type === 'start' || type === 'end';
  $('tfixBox').hidden = !canFix; $('tfixBtn').hidden = false; $('tfixEdit').hidden = true;
  $('tfixHint').className = 'hint'; $('tfixHint').textContent = t('editTimeHint');
  tick(); clock = setInterval(tick, 5000);
  $('evOdo').value = ''; $('evLiters').value = ''; $('evAdblue').value = ''; $('fuelHint').hidden = true;
  $('fuelBox').hidden = type !== 'fuel';
  photos = []; $('photoBox').hidden = !ty.photos;
  if (ty.photos) { $('photoLbl').textContent = t('photosHint', { what: t(ty.photos), n: MAX_PHOTOS }); renderThumbs(); }
  const lo = lastOdo();
  $('odoHint').className = 'hint';
  $('odoHint').textContent = lo != null ? t('prevOdo', { v: kmU(lo) }) : '';
  if (type === 'load' || type === 'unload') fillTaskSelect(type); else $('taskBox').hidden = true;
  $('evSave').disabled = false; $('evSave').textContent = t('save');
  startGPS(); $('evDlg').showModal();
  setTimeout(() => $('evOdo').focus(), 50);
}
$('evDlg').addEventListener('close', () => { stopGPS(); clearInterval(clock); photos = []; });

/* ---------- фото (чеки, документы) ---------- */
const MAX_PHOTOS = 3;
let photos = [];          // dataURL сжатых JPEG
function renderThumbs() {
  $('thumbs').innerHTML = photos.map((p, i) =>
    `<div class="thumb"><img src="${p}" alt=""><button type="button" data-del="${i}" aria-label="${t('del')}">×</button></div>`).join('') +
    (photos.length < MAX_PHOTOS ? `<div class="addbox${canScan() ? ' three' : ''}">` +
      (canScan() ? `<button type="button" class="addph scan" id="addScan"><svg><use href="#i-img"/></svg>${t('scan')}</button>` : '') +
      `<button type="button" class="addph cam" id="addCam"><svg><use href="#i-cam"/></svg>${t('camera')}</button>` +
      `<button type="button" class="addph" id="addGal"><svg><use href="#i-img"/></svg>${t('gallery')}</button></div>` : '');
}
$('thumbs').addEventListener('click', ev => {
  const del = ev.target.closest('[data-del]');
  if (del) { photos.splice(Number(del.dataset.del), 1); renderThumbs(); return; }
  if (ev.target.closest('#addCam')) $('photoCam').click();
  if (ev.target.closest('#addGal')) $('photoInput').click();
  if (ev.target.closest('#addScan')) { $('photoScan').click(); if (navigator.onLine) KabinaScan.loadCV().catch(() => {}); } // модуль грузим, пока водитель снимает
});
const onPhotos = async ev => {
  const files = [...ev.target.files].slice(0, MAX_PHOTOS - photos.length);
  ev.target.value = '';
  for (const f of files) {
    try { photos.push(await compressPhoto(f)); } catch { toast(t('photoErr'), 'bad'); }
  }
  renderThumbs();
};
$('photoInput').addEventListener('change', onPhotos);
$('photoCam').addEventListener('change', onPhotos);  // съёмка камерой прямо из приложения

/* ---------- сканер документа: края листа, выравнивание, ч/б (scan-core.js, OpenCV загружается при первом скане) ---------- */
const canScan = () => curType === 'unload' || curType === 'fuel';
const SC = { full: null, pts: null, mode: 'bw', aspect: 0, drag: null };
$('photoScan').addEventListener('change', async ev => {
  const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
  $('scanHint').textContent = t('scanLoading'); $('scanOk').disabled = true;
  SC.aspect = curType === 'unload' ? 1.4142 : 0;          // CMR — лист A4, чек — как снято
  segOn('scanFmt', 'a', String(SC.aspect)); segOn('scanMode', 'm', SC.mode);
  let img;
  try { [, img] = await Promise.all([KabinaScan.loadCV(), loadImage(f)]); }
  catch {
    // без модуля — обычное фото, чтобы документ не потерялся
    try { photos.push(await compressPhoto(f)); renderThumbs(); } catch {}
    return toast(t('scanFail'), 'warn', 6000);
  }
  const k = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(img.src);
  SC.full = c;
  let found = null; try { found = KabinaScan.detectCorners(c); } catch {}
  const m = Math.round(Math.min(c.width, c.height) * 0.05);
  SC.pts = found || [{ x: m, y: m }, { x: c.width - m, y: m }, { x: c.width - m, y: c.height - m }, { x: m, y: c.height - m }];
  $('scanHint').textContent = found ? t('scanHint') : t('scanNotFound');
  $('scanOk').disabled = false;
  $('scanDlg').showModal(); drawScan();
});
function loadImage(file) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
}
function segOn(id, key, val) { $(id).querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset[key] === val)); }
function drawScan() {
  const v = $('scanView'), c = SC.full, k = Math.min(1, 1000 / Math.max(c.width, c.height));
  v.width = Math.round(c.width * k); v.height = Math.round(c.height * k);
  const g = v.getContext('2d'); g.drawImage(c, 0, 0, v.width, v.height);
  const path = () => { g.beginPath(); SC.pts.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](p.x * k, p.y * k)); g.closePath(); };
  g.fillStyle = 'rgb(0 0 0 / .45)'; g.beginPath(); g.rect(0, 0, v.width, v.height);
  SC.pts.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](p.x * k, p.y * k)); g.closePath(); g.fill('evenodd');
  g.strokeStyle = '#f5a524'; g.lineWidth = Math.max(2, v.width / 300); path(); g.stroke();
  // ручки углов создаём один раз и только двигаем — иначе палец «теряет» ручку при перетаскивании
  const st = $('scanStage'), r = v.getBoundingClientRect(), sr = st.getBoundingClientRect(), sx = r.width / c.width;
  let hs = st.querySelectorAll('.h');
  if (hs.length !== 4) { hs.forEach(h => h.remove()); for (let i = 0; i < 4; i++) { const h = document.createElement('div'); h.className = 'h'; h.dataset.i = i; st.appendChild(h); } hs = st.querySelectorAll('.h'); }
  SC.pts.forEach((p, i) => { hs[i].style.left = (r.left - sr.left + p.x * sx) + 'px'; hs[i].style.top = (r.top - sr.top + p.y * sx) + 'px'; });
}
$('scanStage').addEventListener('pointerdown', e => { const h = e.target.closest('.h'); if (!h) return; SC.drag = +h.dataset.i; h.setPointerCapture(e.pointerId); });
$('scanStage').addEventListener('pointermove', e => {
  if (SC.drag === null) return;
  const r = $('scanView').getBoundingClientRect(), s = SC.full.width / r.width;
  SC.pts[SC.drag] = { x: Math.max(0, Math.min(SC.full.width, (e.clientX - r.left) * s)), y: Math.max(0, Math.min(SC.full.height, (e.clientY - r.top) * s)) };
  drawScan();
});
$('scanStage').addEventListener('pointerup', () => { SC.drag = null; });
$('scanMode').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { SC.mode = b.dataset.m; segOn('scanMode', 'm', SC.mode); } });
$('scanFmt').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { SC.aspect = +b.dataset.a; segOn('scanFmt', 'a', b.dataset.a); } });
$('scanOk').addEventListener('click', () => {
  try {
    // ширина до 1240 px (A4 при 150 dpi): текст читается, файл 80–150 КБ
    const out = KabinaScan.warpDoc(SC.full, SC.pts, SC.mode, SC.aspect, 1240);
    photos.push(out.toDataURL('image/jpeg', SC.mode === 'bw' ? 0.7 : 0.72));
    renderThumbs();
  } catch { toast(t('photoErr'), 'bad'); }
  $('scanDlg').close();
});
$('scanDlg').addEventListener('close', () => { SC.full = null; });
// уменьшаем до 1280 px по длинной стороне, JPEG 0.65 → обычно 80–180 КБ (документы читаются, Диск заполняется вдвое медленнее)
function compressPhoto(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', 0.65));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('bad image')); };
    img.src = url;
  });
}
['evLiters', 'evAdblue'].forEach(id => $(id).addEventListener('input', () => { $('fuelHint').hidden = true; }));

$('evForm').addEventListener('submit', async ev => {
  if (ev.submitter && ev.submitter.value !== 'save') return;
  ev.preventDefault();
  const raw = $('evOdo').value, odo = Number(raw), lo = lastOdo();
  if (raw === '' || !Number.isFinite(odo) || odo < 0) return;
  if (lo != null && odo < lo) {
    $('odoHint').className = 'hint err';
    $('odoHint').textContent = t('odoLess', { v: kmU(lo) });
    return;
  }
  const liters = Number($('evLiters').value) || 0, adblue = Number($('evAdblue').value) || 0;
  if (curType === 'fuel' && !(liters > 0 || adblue > 0)) {   // нужно хотя бы одно: дизель или AdBlue
    $('fuelHint').hidden = false; $('fuelHint').className = 'hint err'; $('evLiters').focus(); return;
  }
  const pressed = new Date();
  let when = pressed;                        // время нажатия; для начала/конца смены можно указать время из тахографа
  if (timeEdited && $('evTime').value) {
    const d = new Date($('evTime').value), min = minTime(curType);
    if (d < new Date(+min - 59e3)) {
      $('tfixHint').className = 'hint err'; $('tfixHint').textContent = t('timeTooEarly', { t: `${fmtDate(min)} ${fmtTime(min)}` }); return;
    }
    if (d < pressed - 60e3) when = d < min ? min : d;   // сдвиг меньше минуты не считаем исправлением
  }
  $('evSave').disabled = true;
  if (!geo && geoState === 'wait') {          // даём GPS до 10 с поймать спутники
    $('evSave').textContent = t('gpsWaitBtn');
    for (let i = 0; i < 20 && !geo && geoState === 'wait'; i++) await sleep(500);
  }
  const rec = {
    id: uid(), code: account.code, type: curType, ts: when.toISOString(),
    date: fmtDate(when), time: fmtTime(when), odometer: odo,
    ...(curType === 'fuel' ? { liters, adblue } : {}),
    ...(photos.length ? { photos: photos.slice(), photoCount: photos.length } : {}),
    lat: geo ? geo.lat : null, lon: geo ? geo.lon : null, accuracy: geo ? geo.acc : null,
    ...(when !== pressed ? { pressed: pressed.toISOString() } : {}),
    synced: false,
  };
  const tv = !$('taskBox').hidden && (curType === 'load' || curType === 'unload') ? $('evTask').value : '';
  if (tv) { const [id, i] = tv.split('|'); rec.task = id; rec.stop = +i; }
  await putEvent(rec); events.push(rec);
  if (rec.task) { const x = tasks().find(z => z.id === rec.task); if (x) { markStop(x, rec.stop, rec); saveAccount(); } }
  $('evDlg').close();
  if (navigator.vibrate) navigator.vibrate(40);
  render();
  const label = TYPES[rec.type].label;
  toast(t('sending', { l: label }));
  const ok = await sync();
  if (ok === true) toast(t('savedCloud', { l: label }));
  else if (ok !== 'revoked') toast(lastSyncErr && rec.rowSaved ? lastSyncErr : t('savedLocal', { l: label }), 'warn', lastSyncErr ? 9000 : 3200);
});

/* ---------- отправка в таблицу ---------- */
let syncing = null;
let lastSyncErr = '';   // текст последней ошибки сервера — показываем по кнопке облака и в аккаунте
let failStreak = 0, nextTry = 0; // фоновые повторы после неудачи: 30 с · 2^n, не реже раза в 15 мин
function sync() {
  if (!account) return Promise.resolve(false);
  if (syncing) return syncing.then(() => sync()); // дождаться текущей отправки, затем дослать новое
  if (!pending().length) return Promise.resolve(true);
  let photoFail = '';
  syncing = (async () => {
    try {
      // отправляем частями до ~3 МБ (фото), по порядку
      while (pending().length) {
        const batch = []; let size = 0;
        for (const e of pending()) {
          const s = JSON.stringify(e).length;
          if (batch.length && size + s > 3e6) break;
          batch.push(e); size += s;
        }
        const j = await apiRetry('events', {
          code: account.code,
          events: batch.map(({ synced, code, photoCount, place, rowSaved, ...e }) => e),
        });
        const saved = new Set(j.saved || batch.map(e => e.id)), pErr = j.photoErr || {};
        for (const e of batch) if (saved.has(e.id)) {
          if (j.places && j.places[e.id]) e.place = j.places[e.id];
          if (pErr[e.id] && e.photos) {
            // запись в таблице есть, а фото сервер сохранить не смог — храним фото и досылаем позже
            e.rowSaved = true; photoFail = pErr[e.id];
          } else {
            e.synced = true; delete e.rowSaved;
            if (e.photos) { e.photoCount = e.photos.length; delete e.photos; } // фото уже на Диске — память телефона освобождаем
          }
          await putEvent(e);
        }
        applyServerState(j.state);
        if (!saved.size || photoFail) break;          // фото не прошли — не крутимся, повторим при следующей отправке
      }
      await pruneSynced();
      failStreak = 0; nextTry = 0;
      lastSyncErr = photoFail ? t('photosWait', { m: photoFail }) : '';
      return pending().length === 0;
    } catch (e) {
      if (e.code === 'not_found' || e.code === 'disabled') {
        unbind(t('revoked'));
        return 'revoked';
      }
      nextTry = Date.now() + jitter(Math.min(30000 * 2 ** failStreak, 900000)); failStreak++;
      lastSyncErr = navigator.onLine ? t('serverErr', { m: String(e.message || e) }) : '';
      return false;
    } finally { syncing = null; render(); }
  })();
  return syncing;
}
// на телефоне храним только последние 200 отправленных записей
async function pruneSynced() {
  const done = events.filter(e => e.synced);
  for (const e of done.slice(0, Math.max(0, done.length - 200))) await delEvent(e.id);
  if (done.length > 200) await loadEvents();
}

$('cloudBtn').addEventListener('click', async () => {
  const n = pending().length;
  if (!n) return toast(t('allSynced'));
  toast(t('sendingAll'));
  const ok = await sync();
  if (ok === true) toast(t('sentN', { n }));
  else if (ok !== 'revoked') toast(navigator.onLine && lastSyncErr ? lastSyncErr : t(navigator.onLine ? 'serverDown' : 'noNet'), 'warn', 9000);
});
window.addEventListener('online', () => sync());
window.addEventListener('offline', render);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
setInterval(() => { if (pending().length && Date.now() >= nextTry) sync(); }, 15000);
setInterval(() => { if (!document.hidden) render(); }, 30000); // подсказки по времени смены

// при открытии подтягиваем состояние из таблицы (например, если смену начинали на другом телефоне)
async function refresh() {
  if (!account) return;
  await sync();
  if (pending().length || (account.ackQ || []).length) { loadTasks(); return; }
  try {
    const j = await api('state', { code: account.code }); applyServerState(j.state);
    if (j.tasks) { taskFetch = Date.now(); applyTasks(j.tasks); }
    render();
  } catch (e) { if (e.code === 'not_found' || e.code === 'disabled') unbind(t('revokedShort')); }
}

/* ---------- аккаунт / экспорт ---------- */
$('accBtn').addEventListener('click', () => {
  $('aPlate').textContent = account.plate || '—'; $('aDriver').textContent = account.driver || '—';
  $('aCode').textContent = account.code; $('aVer').textContent = APP_VERSION + (scriptVer ? ` · ${t('scriptVer')} ${scriptVer}` : ''); $('aPend').textContent = pending().length + (lastSyncErr ? ` — ${lastSyncErr}` : '');
  $('accDlg').showModal();
});
$('csvBtn').addEventListener('click', () => {
  const head = t('csvHead');
  const rows = events.map(e => [e.date, e.time, TYPES[e.type].label, e.odometer, e.lat ?? '', e.lon ?? '', e.accuracy ?? '', e.liters ?? '', e.adblue ?? '', e.place ?? '',
    account.plate, t(e.synced ? 'yes' : 'no')]);
  const csv = '﻿' + [head, ...rows].map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `${(account.plate || 'kabina').replace(/\s+/g, '')}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
// «Сообщить о проблеме»: технический отчёт без координат и фото — водитель пересылает его диспетчеру
async function problemReport() {
  const pend = pending(), oldest = pend.reduce((m, e) => !m || e.ts < m.ts ? e : m, null);
  let storage = '';
  try { const q = await navigator.storage.estimate(); storage = `${Math.round(q.usage / 1e6)} / ${Math.round(q.quota / 1e6)} MB`; } catch {}
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  return [
    t('reportTitle'),
    `Time: ${new Date().toISOString()} (${Intl.DateTimeFormat().resolvedOptions().timeZone})`,
    `App: ${APP_VERSION} · script: ${scriptVer || '?'} · lang: ${LANG}`,
    `Car: ${account ? `${account.plate || '—'} · code ${account.code}` : 'not linked'}`,
    `Queue: ${pend.length} unsent${oldest ? ` (oldest ${oldest.date || ''} ${oldest.time || ''})` : ''} · photos waiting: ${pend.filter(e => e.rowSaved).length}`,
    `Last error: ${lastSyncErr || '—'} · failures in a row: ${failStreak}`,
    `Online: ${navigator.onLine} · installed: ${standalone} · storage: ${storage || '?'}`,
    `Device: ${navigator.userAgent}`,
  ].join('\n');
}
$('reportBtn').addEventListener('click', async () => {
  const text = await problemReport();
  if (navigator.share) { try { await navigator.share({ title: t('reportTitle'), text }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(text); toast(t('reportCopied'), '', 6000); }
  catch { prompt(t('reportTitle'), text); }
});
$('unbindBtn').addEventListener('click', () => {
  const p = pending().length;
  if (p) return toast(t('waitPending', { n: p }), 'bad');
  if (!confirm(t('unbindConfirm'))) return;
  $('accDlg').close(); unbind();
});

document.querySelectorAll('.act').forEach(b => b.addEventListener('click', () => openEvent(b.dataset.type)));

/* ---------- задания от диспетчера ----------
   Задания лежат в аккаунте на телефоне — видны и без связи. Своего сервера для мгновенных уведомлений нет:
   задания приходят при открытии приложения и раз в 5 минут, пока оно открыто. «Принял» без связи ждёт в очереди. */
let tasksOpen = false, taskFetch = 0, taskAfterBind = '';
const TASK_POLL = 5 * 60e3;
const tasks = () => (account && account.tasks) || [];
const taskActive = x => x.st === 'new' || x.st === 'accepted';
const nextStop = x => x.s.find(s => !s.ev);
const fmtDT = iso => { if (!iso) return ''; const d = new Date(iso); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)} ${fmtTime(d)}`; };
const hasGeo = s => s.la !== '' && s.la != null && s.lo !== '' && s.lo != null;
const stopAddr = s => [[s.c, s.z].filter(Boolean).join(' '), s.a].filter(Boolean).join(', ');
// навигация: по координатам, если диспетчер их указал, иначе по адресу с индексом и страной
const navUrl = s => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(hasGeo(s) ? s.la + ',' + s.lo : stopAddr(s))}&travelmode=driving`;
const CROSS = { ferry: '⛴', train: '🚆', tunnel: '🚇', bridge: '🌉' };
function stopWhen(s) {
  const f = s.f ? new Date(s.f) : null, u = s.u ? new Date(s.u) : null;
  if (f && u) return fmtDT(s.f) + ' – ' + (f.toDateString() === u.toDateString() ? fmtTime(u) : fmtDT(s.u));
  return f ? t('taskFrom', { t: fmtDT(s.f) }) : u ? t('taskUntil', { t: fmtDT(s.u) }) : '';
}
// отметка водителя, которую сервер ещё не получил (запись в очереди), — не теряем при обновлении списка
function markStop(x, i, ev) {
  const s = x.s[i]; if (!s) return;
  Object.assign(s, { ev: ev.id, et: ev.ts, local: true });
  if (x.st === 'new') { x.st = 'accepted'; x.ack = new Date().toISOString(); }
  if (x.s.every(z => z.ev)) x.st = 'done';
}
function applyTasks(list) {
  if (!account || !Array.isArray(list)) return;
  const known = new Set(tasks().map(x => x.id + '|' + x.up)), ackQ = account.ackQ || [];
  list.forEach(x => {
    if (ackQ.includes(x.id) && x.st === 'new') x.st = 'accepted';
    events.filter(e => !e.synced && e.task === x.id && x.s[e.stop] && !x.s[e.stop].ev).forEach(e => markStop(x, e.stop, e));
  });
  const fresh = list.filter(x => x.st === 'new' && !known.has(x.id + '|' + x.up));
  account.tasks = list; if (list.length) account.hadTasks = true;
  saveAccount();
  if (fresh.length) { toast(t('taskArrived'), '', 5000); if (navigator.vibrate) navigator.vibrate([80, 60, 80]); }
  render(); if (tasksOpen) renderTasks();
}
async function flushAcks() {
  for (const id of ((account && account.ackQ) || []).slice()) {
    try {
      const j = await api('taskAck', { code: account.code, id });
      account.ackQ = account.ackQ.filter(x => x !== id); saveAccount();
      if (j.tasks) applyTasks(j.tasks);
    } catch (e) {
      if (['task_not_found', 'not_licensed', 'bad_action'].includes(e.code)) { account.ackQ = account.ackQ.filter(x => x !== id); saveAccount(); }
      else break;                                          // нет связи — повторим позже
    }
  }
}
async function loadTasks() {
  if (!account) return false;
  await flushAcks();
  try { const j = await api('tasks', { code: account.code }); taskFetch = Date.now(); applyTasks(j.tasks); return true; }
  catch (e) { if (e.code === 'not_found' || e.code === 'disabled') unbind(t('revokedShort')); return false; }
}
function renderTaskBtn() {
  const b = $('taskBtn'); b.hidden = !account.hadTasks;
  if (b.hidden) return;
  const act = tasks().filter(taskActive), nNew = tasks().filter(x => x.st === 'new').length, cur = act[0], nx = cur && nextStop(cur);
  b.className = 'taskbtn' + (nNew ? ' new' : '');
  b.innerHTML = `<svg><use href="#i-task"/></svg><span><b>${t('task')}${cur && cur.no ? ' № ' + esc(cur.no) : ''}</b>` +
    `<small>${nx ? esc(`${TYPES[nx.t].label}: ${stopAddr(nx)}`) : t('taskNone')}</small></span>` +
    (nNew ? `<i class="tnew">${t('taskSt_new')}${nNew > 1 ? ' · ' + nNew : ''}</i>` : '') + '<b>›</b>';
}
function renderTasks() {
  const list = tasks();
  $('taskList').innerHTML = list.length ? list.map(x => {
    const nx = nextStop(x), on = taskActive(x);
    const stops = x.s.map(s => {
      const w = stopWhen(s);
      return `<li class="${s.ev ? 'done' : s === nx && on ? 'next' : ''}"><span class="ic" style="background:${TYPES[s.t].color}"><svg><use href="#${TYPES[s.t].icon}"/></svg></span>` +
        `<div class="m"><b>${TYPES[s.t].label}</b><span class="addr">${esc(stopAddr(s))}</span>${w ? `<small>${w}</small>` : ''}` +
        (hasGeo(s) ? `<small>📍 ${t('taskGeo')}: ${s.la}, ${s.lo}</small>` : '') +
        `${s.ev ? `<small class="ok">✓ ${t('taskMarked', { t: fmtDT(s.et) })}</small>` : ''}</div>` +
        (on && !s.ev ? `<a class="navbtn" href="${navUrl(s)}" target="_blank" rel="noopener"><svg><use href="#i-nav"/></svg>${t('taskNav')}</a>` : '<span></span>') + '</li>';
    }).join('');
    return `<section class="tcard ${x.st}" id="task-${esc(x.id)}">` +
      `<div class="th"><b>${x.no ? '№ ' + esc(x.no) : t('task')}</b><span class="tst ${x.st}">${t('taskSt_' + x.st)}</span></div>` +
      (x.st === 'new' && x.up && x.cr && x.up > x.cr ? `<div class="tchanged">${t('taskChanged')}</div>` : '') +
      `<ol class="tstops">${stops}</ol>` +
      ((x.x || []).length ? `<div class="tcross"><b>${t('taskCross')}</b>${x.x.map(c => `<div>${CROSS[c.k] || ''} ${t('cross_' + c.k)}${c.n ? ': ' + esc(c.n) : ''}${c.t ? ` <small>${fmtDT(c.t)}</small>` : ''}</div>`).join('')}</div>` : '') +
      (x.note ? `<p class="tnote">${esc(x.note)}</p>` : '') +
      `<div class="tmeta">${t('taskSent', { t: fmtDT(x.up || x.cr) })}${x.ack ? ' · ' + t('taskAckAt', { t: fmtDT(x.ack) }) : ''}</div>` +
      (x.st === 'new' ? `<button class="btn tack" type="button" data-ack="${esc(x.id)}">${t('taskAck')}</button>` : '') + '</section>';
  }).join('') : `<div class="stmsg">${t('taskNone')}</div>`;
}
async function openTasks(focus) {
  tasksOpen = true; render(); renderTasks(); window.scrollTo(0, 0);
  const show = () => { const el = focus && document.getElementById('task-' + focus); if (el) el.scrollIntoView({ block: 'start' }); };
  show();
  $('taskMsg').textContent = t('updating');
  const ok = await loadTasks();
  $('taskMsg').textContent = ok ? '' : t('offline');
  if (tasksOpen) { renderTasks(); show(); }
}
async function ackTask(id) {
  const x = tasks().find(z => z.id === id); if (!x || x.st !== 'new') return;
  x.st = 'accepted'; x.ack = new Date().toISOString();
  account.ackQ = [...new Set([...(account.ackQ || []), id])]; saveAccount();
  if (navigator.vibrate) navigator.vibrate(40);
  render(); renderTasks();
  await flushAcks();
  toast((account.ackQ || []).includes(id) ? t('taskAckLocal') : t('taskAcked'), (account.ackQ || []).includes(id) ? 'warn' : '', 5000);
}
$('taskBtn').addEventListener('click', () => openTasks());
$('taskBack').addEventListener('click', () => { tasksOpen = false; render(); });
$('taskReload').addEventListener('click', () => openTasks());
$('taskList').addEventListener('click', ev => { const b = ev.target.closest('[data-ack]'); if (b) ackTask(b.dataset.ack); });
setInterval(() => { if (account && !document.hidden && Date.now() - taskFetch > TASK_POLL) loadTasks(); }, 60e3);
// окно отметки: к какой точке задания относится загрузка/разгрузка
function fillTaskSelect(type) {
  const opts = [];
  tasks().filter(taskActive).sort((a, b) => (b.st === 'accepted') - (a.st === 'accepted')).forEach(x => x.s.forEach((s, i) => {
    if (s.t === type && !s.ev) opts.push({ v: x.id + '|' + i, l: (x.no ? '№ ' + x.no + ' · ' : '') + stopAddr(s), first: s === nextStop(x) });
  }));
  $('taskBox').hidden = !opts.length;
  if (!opts.length) return;
  const def = opts.find(o => o.first) || opts[0];
  $('evTask').innerHTML = opts.map(o => `<option value="${esc(o.v)}"${o === def ? ' selected' : ''}>${esc(o.l)}</option>`).join('') +
    `<option value="">${t('taskNoLink')}</option>`;
}

/* ---------- статистика ----------
   История за 70 дней из таблицы + записи на телефоне (в т.ч. ещё не отправленные). */
const HIST_KEY = 'ds-history';
let statsOpen = false, rulesOpen = false;
function loadHistCache() {
  try { const h = JSON.parse(localStorage.getItem(HIST_KEY) || 'null'); return h && account && h.code === account.code ? h : null; }
  catch { return null; }
}
function mergedEvents() {
  const map = new Map();
  const h = loadHistCache();
  if (h) h.events.forEach(e => map.set(e.id, e));
  events.forEach(e => { const s = map.get(e.id); map.set(e.id, s ? { ...s, ...e, place: e.place || s.place } : e); });
  return [...map.values()].sort((a, b) => a.ts.localeCompare(b.ts));
}
const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monthKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const fmtDur = ms => { const m = Math.round(ms / 60e3); return t('dur', { h: Math.floor(m / 60), m: pad(m % 60) }); };
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const icon = (id, color) => `<svg style="color:${color}"><use href="#${id}"/></svg>`;

function buildStats(list) {
  // смены: км = одометр конца − одометр начала (для идущей смены — по последней записи)
  const shifts = []; let cur = null;
  for (const e of list) {
    if (e.type === 'start') { cur = { start: e, end: null, maxOdo: e.odometer }; shifts.push(cur); }
    else if (cur) { cur.maxOdo = Math.max(cur.maxOdo, e.odometer); if (e.type === 'end') { cur.end = e; cur = null; } }
  }
  shifts.forEach(s => { s.km = Math.max(0, (s.end ? s.end.odometer : s.maxOdo) - s.start.odometer); });
  const shiftByEnd = new Map(shifts.filter(s => s.end).map(s => [s.end.id, s]));
  const days = new Map(), weeks = new Map(), months = new Map();
  const bucket = (m, k, init) => { if (!m.has(k)) m.set(k, init()); return m.get(k); };
  const tot = () => ({ km: 0, liters: 0, adblue: 0 });
  for (const e of list) {
    const d = new Date(e.ts);
    bucket(days, dayKey(d), () => ({ date: d, events: [], km: 0 })).events.push(e);
    if (e.type === 'fuel') {
      for (const t of [bucket(weeks, dayKey(weekStart(d)), tot), bucket(months, monthKey(d), tot)]) {
        t.liters += Number(e.liters) || 0; t.adblue += Number(e.adblue) || 0;
      }
    }
  }
  for (const s of shifts) {    // пробег смены относим ко дню, неделе и месяцу её начала
    const d = new Date(s.start.ts);
    days.get(dayKey(d)).km += s.km;
    bucket(weeks, dayKey(weekStart(d)), tot).km += s.km;
    bucket(months, monthKey(d), tot).km += s.km;
  }
  return { days, weeks, months, shiftByEnd };
}

function eventLine(e, st) {
  const ty = TYPES[e.type], d = new Date(e.ts), parts = [];
  if (e.type === 'start' || e.type === 'end') parts.push(kmU(e.odometer));
  if (e.type === 'end' && st.shiftByEnd.has(e.id)) {
    const s = st.shiftByEnd.get(e.id);
    parts.push(t('shiftDur', { d: fmtDur(new Date(s.end.ts) - new Date(s.start.ts)), k: `<b>${kmU(s.km)}</b>` }));
  }
  if (e.type === 'load' || e.type === 'unload' || e.type === 'fuel') parts.push(e.place ? esc(e.place) : (e.lat != null ? `${e.lat.toFixed(3)}, ${e.lon.toFixed(3)}` : t('noGps')));
  if (e.type === 'fuel') {
    if (e.liters) parts.push(`${t('diesel')} ${lU(e.liters)}`);
    if (e.adblue) parts.push(`AdBlue ${lU(e.adblue)}`);
  }
  if (photoN(e)) parts.push(`<span class="nw">📷${photoN(e)}</span>`);
  return `<div class="ev">${icon(ty.icon, ty.color)}<time${e.pressed ? ` class="fixed" title="${t('timeFixed')}"` : ''}>${e.pressed ? '✎' : ''}${fmtTime(d)}</time><div>${ty.label}${parts.length ? ' <span class="x">· ' + parts.join(' · ') + '</span>' : ''}</div></div>`;
}

function renderStats() {
  const list = mergedEvents(), st = buildStats(list), now = new Date();
  const wk = st.weeks.get(dayKey(weekStart(now))) || { km: 0 }, mo = st.months.get(monthKey(now)) || { km: 0, liters: 0, adblue: 0 };
  $('stTiles').innerHTML =
    `<div class="tile"><span>${t('thisWeek')}</span><b>${kmU(wk.km)}</b></div>` +
    `<div class="tile"><span>${cap(now.toLocaleDateString(LOC(), { month: 'long' }))}</span><b>${kmU(mo.km)}</b></div>` +
    `<div class="tile"><span>${t('dieselMonth')}</span><b>${lU(mo.liters)}</b></div>` +
    `<div class="tile"><span>${t('adblueMonth')}</span><b>${lU(mo.adblue)}</b></div>`;
  let html = '', lastM = '', lastW = '';
  [...st.days.values()].sort((a, b) => b.date - a.date).forEach(day => {
    const d = day.date, mk = monthKey(d), ws = weekStart(d), wkey = dayKey(ws);
    if (mk !== lastM) {
      const m = st.months.get(mk);
      html += `<div class="mhead"><span>${cap(d.toLocaleDateString(LOC(), { month: 'long', year: 'numeric' }).replace(/\s?[гр]\.$/, ''))}</span>` +
        `<small>${kmU(m.km)}<br>${t('diesel')} ${lU(m.liters)} · AdBlue ${lU(m.adblue)}</small></div>`;
      lastM = mk; lastW = '';
    }
    if (wkey !== lastW) {
      const we = new Date(ws); we.setDate(we.getDate() + 6);
      const fmt = x => `${pad(x.getDate())}.${pad(x.getMonth() + 1)}`;
      html += `<div class="whead"><span>${t('week', { a: fmt(ws), b: fmt(we) })}</span><b>${kmU(st.weeks.get(wkey).km)}</b></div>`;
      lastW = wkey;
    }
    html += `<div class="day"><div class="dh"><span>${d.toLocaleDateString(LOC(), { weekday: 'long', day: '2-digit', month: '2-digit' })}</span>` +
      `<span>${day.km ? kmU(day.km) : ''}</span></div>${day.events.map(e => eventLine(e, st)).join('')}</div>`;
  });
  $('stList').innerHTML = html || `<div class="stmsg">${t('noRecordsShort')}</div>`;
}

async function openStats() {
  statsOpen = true; $('mainView').hidden = true; $('statsView').hidden = false; window.scrollTo(0, 0);
  renderStats();
  $('stMsg').textContent = t('updating');
  try {
    await sync();
    const j = await api('history', { code: account.code, days: 70 });
    try { localStorage.setItem(HIST_KEY, JSON.stringify({ code: account.code, at: Date.now(), events: j.events })); } catch {}
    applyServerState(j.state);
    $('stMsg').textContent = '';
  } catch {
    const h = loadHistCache();
    $('stMsg').textContent = t('offline') + (h ? t('offlineFrom', { d: `${fmtDate(new Date(h.at))} ${fmtTime(new Date(h.at))}` }) : '');
  }
  if (statsOpen) renderStats();
}
function closeStats() { statsOpen = false; $('statsView').hidden = true; render(); }
$('statsBtn').addEventListener('click', openStats);
$('statsBack').addEventListener('click', closeStats);

/* ---------- режим труда и отдыха (rules.js) ---------- */
$('rulesBtn').addEventListener('click', () => { rulesOpen = true; renderRules(); render(); window.scrollTo(0, 0); });
$('rulesBack').addEventListener('click', () => { rulesOpen = false; render(); });

/* ---------- язык ---------- */
function setLang(l) {
  if (!I18N[l]) return;
  LANG = l; try { localStorage.setItem('ds-lang', l); } catch {}
  $('toast').classList.remove('show');
  applyStaticI18n();
  if (!account) $('bindMsg').textContent = t('bindMsg');
  if ($('evDlg').open && curType) {                  // перевести открытое окно записи
    $('evTitle').textContent = TYPES[curType].label;
    if (TYPES[curType].photos) { $('photoLbl').textContent = t('photosHint', { what: t(TYPES[curType].photos), n: MAX_PHOTOS }); renderThumbs(); }
  }
  if ($('evDlg').open && (curType === 'load' || curType === 'unload') && !$('taskBox').hidden) {
    const v = $('evTask').value; fillTaskSelect(curType); $('evTask').value = v;
  }
  render(); if (statsOpen) renderStats(); if (rulesOpen) renderRules(); if (tasksOpen) renderTasks();
}
document.addEventListener('click', ev => { const b = ev.target.closest('.langs button'); if (b) setLang(b.dataset.lang); });
applyStaticI18n();

/* ---------- старт ---------- */
(async () => {
  try { await openDB(); if (account) await loadEvents(); } catch { toast(t('memErr'), 'bad'); }
  const urlCode = (new URLSearchParams(location.search).get('code') || '').trim().toUpperCase();
  // ссылка другой компании (другой сервер): переключаемся, только если всё отправлено
  const newServer = urlApi && urlApi !== API;
  if (newServer && (!account || !pending().length)) {
    setApi(urlApi);
    if (account && !urlCode) { account = null; events = []; try { localStorage.removeItem(ACC_KEY); } catch {} }
  }
  // новая ссылка с другим кодом: перепривязываем, но только если всё отправлено
  if (urlCode && (!account || ((account.code !== urlCode || newServer) && !pending().length))) {
    $('bindCode').value = urlCode; render(); return bind(urlCode);
  }
  const urlTask = (new URLSearchParams(location.search).get('task') || '').trim();
  if (!account && urlTask) taskAfterBind = urlTask;      // ссылка на задание из WhatsApp/Telegram, телефон ещё не привязан
  if (account) history.replaceState(null, '', selfUrl(account.code));
  render();
  if (account && urlTask) openTasks(urlTask).then(refresh); else refresh();
  if (account) showGeoNotice();     // для уже подключённых телефонов — один раз после обновления
})();
/* ---------- обновление приложения ----------
   При каждом открытии проверяем новую версию; когда она установилась — перезагружаемся один раз. */
if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return;            // первая установка — без перезагрузки
    if ($('evDlg').open) return;                       // не мешаем, если водитель вводит данные
    reloaded = true; location.reload();
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
}
