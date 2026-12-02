'use strict';
/* Смена водителя.
   - Телефон привязывается к аккаунту автомобиля по коду (персональная ссылка ...?code=XXXX).
   - Каждая запись сразу отправляется в Google Таблицу (Apps Script, адрес в config.js).
   - Без связи запись сохраняется на телефоне и досылается автоматически. */

const API = (window.APP_CONFIG && window.APP_CONFIG.api) || '';

const TYPES = {
  start:  { label: 'Начало смены', color: 'var(--start)',  icon: 'i-start' },
  end:    { label: 'Конец смены',  color: 'var(--end)',    icon: 'i-end' },
  load:   { label: 'Загрузка',     color: 'var(--load)',   icon: 'i-load' },
  unload: { label: 'Разгрузка',    color: 'var(--unload)', icon: 'i-unload' },
  fuel:   { label: 'Заправка',     color: 'var(--fuel)',   icon: 'i-fuel' },
};

const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, '0');
const fmtDate = d => `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
const fmtTime = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const km = n => Number(n).toLocaleString('ru-RU');
const num = n => Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 2 });
const sumOf = (list, key) => list.reduce((s, e) => s + (Number(e[key]) || 0), 0);
const fuelText = e => (e.liters ? ` · ${num(e.liters)} л` : '') + (e.adblue ? ` · AdBlue ${num(e.adblue)} л` : '');
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const sleep = ms => new Promise(r => setTimeout(r, ms));

let toastT;
function toast(msg, kind = '') {
  const t = $('toast'); t.textContent = msg; t.className = 'toast show ' + kind;
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 3200);
}

/* ---------- аккаунт автомобиля (localStorage) ---------- */
const ACC_KEY = 'ds-account';
let account = null;
try { account = JSON.parse(localStorage.getItem(ACC_KEY) || 'null'); } catch {}
function saveAccount() { try { localStorage.setItem(ACC_KEY, JSON.stringify(account)); } catch {} }

/* ---------- сервер (Google Apps Script) ---------- */
async function api(action, data = {}) {
  if (!API) throw new Error('Не указан адрес сервера (config.js)');
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(API, {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // без CORS-preflight
      body: JSON.stringify({ action, ...data }),
    });
    const j = await r.json();
    if (!j.ok) { const e = new Error(j.message || j.error || 'Ошибка сервера'); e.code = j.error; throw e; }
    return j;
  } finally { clearTimeout(tm); }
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
function applyServerState(st) {
  if (!st || !account) return;
  account.state = st; if (st.plate) account.plate = st.plate; if (st.driver != null) account.driver = st.driver;
  saveAccount();
}

/* ---------- отображение ---------- */
const pending = () => events.filter(e => !e.synced);

function render() {
  const bound = !!account;
  $('bindView').hidden = bound; $('mainView').hidden = !bound;
  if (!bound) return;

  $('plate').textContent = account.plate || account.code;
  $('driver').textContent = account.driver || '';

  const sh = openShift(), lo = lastOdo();
  $('status').classList.toggle('on', !!sh);
  if (sh) {
    const d = new Date(sh.ts), inShift = events.filter(e => e.ts >= sh.ts), fuel = inShift.filter(e => e.type === 'fuel');
    $('statusT').textContent = `Смена идёт с ${fmtTime(d)} (${fmtDate(d)})`;
    $('statusS').textContent = `Пробег: ${km(lo - sh.odometer)} км · загрузок ${inShift.filter(e => e.type === 'load').length}` +
      ` · разгрузок ${inShift.filter(e => e.type === 'unload').length}` +
      (fuel.length ? ` · дизель ${num(sumOf(fuel, 'liters'))} л · AdBlue ${num(sumOf(fuel, 'adblue'))} л` : '');
  } else {
    $('statusT').textContent = 'Смена не начата';
    $('statusS').textContent = lo != null ? `Последний одометр: ${km(lo)} км` : 'Нажмите «Начать смену»';
  }
  document.querySelectorAll('.act').forEach(b => { b.disabled = b.dataset.type === 'start' ? !!sh : !sh; });

  const p = pending().length, cb = $('cloudBtn');
  cb.className = 'iconbtn ' + (p ? (navigator.onLine ? 'wait' : 'bad') : 'ok');
  cb.innerHTML = '<svg><use href="#i-cloud"/></svg>' + (p ? `<span class="badge">${p}</span>` : '');

  const list = events.slice(-50).reverse();
  $('log').innerHTML = list.length ? list.map(e => {
    const t = TYPES[e.type], d = new Date(e.ts);
    const geo = e.lat != null ? `${e.lat.toFixed(5)}, ${e.lon.toFixed(5)}` : 'без GPS';
    const st = e.synced ? '<i class="ok" title="в таблице">✓</i>' : '<i class="wait" title="ждёт связи">⏳</i>';
    return `<li><span class="ic" style="background:${t.color}"><svg><use href="#${t.icon}"/></svg></span>
      <div class="m"><b>${t.label}${e.type === 'fuel' ? fuelText(e) : ''} ${st}</b><span>${geo}</span></div>
      <div class="r">${km(e.odometer)} км<small>${fmtDate(d)} ${fmtTime(d)}</small></div></li>`;
  }).join('') : '<li class="empty">Записей на этом телефоне пока нет</li>';
}

/* ---------- привязка к автомобилю ---------- */
async function bind(code, silent) {
  code = String(code || '').trim().toUpperCase();
  if (!code) return;
  $('bindErr').textContent = ''; $('bindBtn').disabled = true; $('bindBtn').textContent = 'Проверяем…';
  try {
    const j = await api('activate', { code });
    account = { code, plate: j.plate, driver: j.driver, state: j.state || null };
    saveAccount();
    // код остаётся в адресе — при «Добавить на главный экран» приложение откроется уже привязанным
    history.replaceState(null, '', `?code=${encodeURIComponent(code)}`);
    await loadEvents(); render();
    if (!silent) toast(`Подключено: ${j.plate}`);
    sync();
  } catch (e) {
    $('bindErr').textContent = e.code === 'not_found' ? 'Код не найден. Проверьте у диспетчера.'
      : e.code === 'disabled' ? 'Этот автомобиль отключён диспетчером.'
      : navigator.onLine ? e.message : 'Нет интернета. Для подключения нужна связь.';
    render();
  } finally { $('bindBtn').disabled = false; $('bindBtn').textContent = 'Подключить'; }
}
$('bindForm').addEventListener('submit', ev => { ev.preventDefault(); bind($('bindCode').value); });

function unbind(reason) {
  account = null; try { localStorage.removeItem(ACC_KEY); } catch {}
  history.replaceState(null, '', location.pathname);
  events = [];
  $('bindMsg').textContent = reason || 'Введите код автомобиля или откройте персональную ссылку.';
  render();
}

/* ---------- GPS ---------- */
let geo = null, geoState = 'wait', geoWatch = null;
function startGPS() {
  geo = null; setGps('wait', 'Определяем координаты…');
  if (!('geolocation' in navigator)) return setGps('bad', 'GPS недоступен на устройстве');
  geoWatch = navigator.geolocation.watchPosition(p => {
    if (!geo || p.coords.accuracy <= geo.acc) {
      geo = { lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy) };
      setGps('ok', `${geo.lat.toFixed(5)}, ${geo.lon.toFixed(5)} (±${geo.acc} м)`);
    }
  }, err => {
    if (!geo) setGps('bad', err.code === 1 ? 'Нет доступа к GPS — разрешите геолокацию в настройках' : 'Не удалось получить координаты');
  }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
}
function stopGPS() { if (geoWatch != null) navigator.geolocation.clearWatch(geoWatch); geoWatch = null; }
function setGps(cls, text) { geoState = cls; $('gps').className = 'gps ' + cls; $('gpsText').textContent = text; }

/* ---------- запись события ---------- */
let curType = null, clock = null;
function openEvent(type) {
  curType = type; const t = TYPES[type];
  $('evIc').style.background = t.color; $('evIc').innerHTML = `<svg><use href="#${t.icon}"/></svg>`;
  $('evTitle').textContent = t.label;
  const tick = () => { const d = new Date(); $('evWhen').textContent = `${fmtDate(d)}  ${fmtTime(d)}`; };
  tick(); clock = setInterval(tick, 5000);
  $('evOdo').value = ''; $('evLiters').value = ''; $('evAdblue').value = ''; $('fuelHint').hidden = true;
  $('fuelBox').hidden = type !== 'fuel';
  const lo = lastOdo();
  $('odoHint').className = 'hint';
  $('odoHint').textContent = lo != null ? `Предыдущее значение: ${km(lo)} км` : '';
  $('evSave').disabled = false; $('evSave').textContent = 'Сохранить';
  startGPS(); $('evDlg').showModal();
  setTimeout(() => $('evOdo').focus(), 50);
}
$('evDlg').addEventListener('close', () => { stopGPS(); clearInterval(clock); });
['evLiters', 'evAdblue'].forEach(id => $(id).addEventListener('input', () => { $('fuelHint').hidden = true; }));

$('evForm').addEventListener('submit', async ev => {
  if (ev.submitter && ev.submitter.value !== 'save') return;
  ev.preventDefault();
  const raw = $('evOdo').value, odo = Number(raw), lo = lastOdo();
  if (raw === '' || !Number.isFinite(odo) || odo < 0) return;
  if (lo != null && odo < lo) {
    $('odoHint').className = 'hint err';
    $('odoHint').textContent = `Меньше предыдущего значения (${km(lo)} км). Проверьте одометр.`;
    return;
  }
  const liters = Number($('evLiters').value) || 0, adblue = Number($('evAdblue').value) || 0;
  if (curType === 'fuel' && !(liters > 0 || adblue > 0)) {   // нужно хотя бы одно: дизель или AdBlue
    $('fuelHint').hidden = false; $('fuelHint').className = 'hint err'; $('evLiters').focus(); return;
  }
  const when = new Date(); // время фиксируется в момент нажатия, водитель его не меняет
  $('evSave').disabled = true;
  if (!geo && geoState === 'wait') {          // даём GPS до 10 с поймать спутники
    $('evSave').textContent = 'Ждём GPS…';
    for (let i = 0; i < 20 && !geo && geoState === 'wait'; i++) await sleep(500);
  }
  const rec = {
    id: uid(), code: account.code, type: curType, ts: when.toISOString(),
    date: fmtDate(when), time: fmtTime(when), odometer: odo,
    ...(curType === 'fuel' ? { liters, adblue } : {}),
    lat: geo ? geo.lat : null, lon: geo ? geo.lon : null, accuracy: geo ? geo.acc : null,
    synced: false,
  };
  await putEvent(rec); events.push(rec);
  $('evDlg').close();
  if (navigator.vibrate) navigator.vibrate(40);
  render();
  const label = TYPES[rec.type].label;
  toast(`${label}: отправка…`);
  const ok = await sync();
  if (ok === true) toast(`✓ «${label}» записано в таблицу`);
  else if (ok !== 'revoked') toast(`Нет связи. «${label}» сохранено на телефоне и отправится автоматически`, 'warn');
});

/* ---------- отправка в таблицу ---------- */
let syncing = null;
function sync() {
  if (!account) return Promise.resolve(false);
  if (syncing) return syncing.then(() => sync()); // дождаться текущей отправки, затем дослать новое
  const batch = pending();
  if (!batch.length) return Promise.resolve(true);
  syncing = (async () => {
    try {
      const j = await api('events', {
        code: account.code,
        events: batch.map(({ synced, code, ...e }) => e),
      });
      const saved = new Set(j.saved || batch.map(e => e.id));
      for (const e of batch) if (saved.has(e.id)) { e.synced = true; await putEvent(e); }
      applyServerState(j.state);
      await pruneSynced();
      return pending().length === 0;
    } catch (e) {
      if (e.code === 'not_found' || e.code === 'disabled') {
        unbind('Автомобиль отключён диспетчером. Неотправленные записи остались на телефоне. Обратитесь к диспетчеру.');
        return 'revoked';
      }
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
  if (!n) return toast('✓ Все записи в таблице');
  toast('Отправка…');
  const ok = await sync();
  if (ok === true) toast(`✓ Отправлено записей: ${n}`);
  else if (ok !== 'revoked') toast(navigator.onLine ? 'Сервер недоступен, повторим позже' : 'Нет интернета, повторим позже', 'warn');
});
window.addEventListener('online', () => sync());
window.addEventListener('offline', render);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
setInterval(() => { if (pending().length) sync(); }, 60000);

// при открытии подтягиваем состояние из таблицы (например, если смену начинали на другом телефоне)
async function refresh() {
  if (!account) return;
  await sync();
  if (pending().length) return;
  try { const j = await api('state', { code: account.code }); applyServerState(j.state); render(); }
  catch (e) { if (e.code === 'not_found' || e.code === 'disabled') unbind('Автомобиль отключён диспетчером.'); }
}

/* ---------- аккаунт / экспорт ---------- */
$('accBtn').addEventListener('click', () => {
  $('aPlate').textContent = account.plate || '—'; $('aDriver').textContent = account.driver || '—';
  $('aCode').textContent = account.code; $('aPend').textContent = pending().length;
  $('accDlg').showModal();
});
$('csvBtn').addEventListener('click', () => {
  const head = ['Дата', 'Время', 'Событие', 'Одометр', 'Широта', 'Долгота', 'Точность, м', 'Дизель, л', 'AdBlue, л', 'Госномер', 'В таблице'];
  const rows = events.map(e => [e.date, e.time, TYPES[e.type].label, e.odometer, e.lat ?? '', e.lon ?? '', e.accuracy ?? '', e.liters ?? '', e.adblue ?? '',
    account.plate, e.synced ? 'да' : 'нет']);
  const csv = '﻿' + [head, ...rows].map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `${(account.plate || 'smena').replace(/\s+/g, '')}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('unbindBtn').addEventListener('click', () => {
  const p = pending().length;
  if (p) return toast(`Сначала дождитесь отправки ${p} записей`, 'bad');
  if (!confirm('Отвязать телефон от автомобиля? Для повторного подключения понадобится код от диспетчера.')) return;
  $('accDlg').close(); unbind();
});

document.querySelectorAll('.act').forEach(b => b.addEventListener('click', () => openEvent(b.dataset.type)));

/* ---------- старт ---------- */
(async () => {
  try { await openDB(); if (account) await loadEvents(); } catch { toast('Ошибка памяти телефона', 'bad'); }
  const urlCode = (new URLSearchParams(location.search).get('code') || '').trim().toUpperCase();
  // новая ссылка с другим кодом: перепривязываем, но только если всё отправлено
  if (urlCode && (!account || (account.code !== urlCode && !pending().length))) {
    $('bindCode').value = urlCode; render(); return bind(urlCode);
  }
  if (account) history.replaceState(null, '', `?code=${encodeURIComponent(account.code)}`);
  render(); refresh();
})();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
