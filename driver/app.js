'use strict';
/* Смена водителя: записи хранятся в IndexedDB на телефоне и (если задан URL)
   отправляются в Google Таблицу через Apps Script. */

const TYPES = {
  start:  { label: 'Начало смены',    color: 'var(--start)',  icon: 'i-start' },
  end:    { label: 'Конец смены',     color: 'var(--end)',    icon: 'i-end' },
  load:   { label: 'Загрузка',        color: 'var(--load)',   icon: 'i-load' },
  unload: { label: 'Разгрузка',       color: 'var(--unload)', icon: 'i-unload' },
};

const $ = id => document.getElementById(id);
const ico = (name, color) => `<span class="ic" style="background:${color}"><svg><use href="#${name}"/></svg></span>`;

/* ---------- настройки (localStorage) ---------- */
const settings = (() => {
  let s = {};
  try { s = JSON.parse(localStorage.getItem('ds-settings') || '{}'); } catch {}
  return {
    get: k => s[k] || '',
    save(obj) { s = { ...s, ...obj }; try { localStorage.setItem('ds-settings', JSON.stringify(s)); } catch {} },
  };
})();

/* ---------- база IndexedDB ---------- */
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
    const t = db.transaction('events', mode); const st = t.objectStore('events');
    const out = fn(st);
    t.oncomplete = () => res(out && out.result !== undefined ? out.result : out);
    t.onerror = () => rej(t.error);
  });
}
const allEvents = () => tx('readonly', st => st.getAll()).then(a => a.sort((x, y) => x.ts.localeCompare(y.ts)));
const putEvent = e => tx('readwrite', st => st.put(e));
const clearEvents = () => tx('readwrite', st => st.clear());

/* ---------- утилиты ---------- */
const pad = n => String(n).padStart(2, '0');
const localInput = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const fmtDate = d => `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
const fmtTime = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const km = n => Number(n).toLocaleString('ru-RU');

let toastT;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600);
}

/* ---------- состояние ---------- */
let events = [];
const lastOdo = () => events.length ? Math.max(...events.map(e => e.odometer)) : null;
const openShift = () => {               // последнее «начало» без «конца» после него
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].type === 'end') return null;
    if (events[i].type === 'start') return events[i];
  }
  return null;
};

function render() {
  const sh = openShift();
  $('status').classList.toggle('on', !!sh);
  if (sh) {
    const d = new Date(sh.ts);
    const n = events.filter(e => e.ts >= sh.ts);
    const loads = n.filter(e => e.type === 'load').length, unl = n.filter(e => e.type === 'unload').length;
    $('statusT').textContent = `Смена идёт с ${fmtTime(d)} (${fmtDate(d)})`;
    $('statusS').textContent = `Пробег: ${km(lastOdo() - sh.odometer)} км · загрузок ${loads} · разгрузок ${unl}`;
  } else {
    $('statusT').textContent = 'Смена не начата';
    $('statusS').textContent = lastOdo() != null ? `Последний одометр: ${km(lastOdo())} км` : 'Нажмите «Начать смену»';
  }
  document.querySelectorAll('.act').forEach(b => {
    b.disabled = b.dataset.type === 'start' ? !!sh : !sh;
  });

  $('driverName').textContent = settings.get('name') || 'Водитель';
  $('vehicle').textContent = settings.get('car') || 'Нажмите ⚙ чтобы указать имя и авто';

  const pend = events.filter(e => !e.synced).length;
  const b = $('pending');
  b.textContent = pend; b.classList.toggle('show', !!settings.get('url') && pend > 0);

  const list = events.slice(-50).reverse();
  $('log').innerHTML = list.length ? list.map(e => {
    const t = TYPES[e.type], d = new Date(e.ts);
    const geo = e.lat != null ? `${e.lat.toFixed(5)}, ${e.lon.toFixed(5)}` : 'без GPS';
    return `<li>${ico(t.icon, t.color)}<div class="m"><b>${t.label}</b><span>${geo}</span></div>
      <div class="r">${km(e.odometer)} км<small>${fmtDate(d)} ${fmtTime(d)}${e.synced ? ' ✓' : ''}</small></div></li>`;
  }).join('') : '<li class="empty" style="display:block">Записей пока нет</li>';
}

/* ---------- GPS ---------- */
let geo = null, geoWatch = null;
function startGPS() {
  geo = null; setGps('wait', 'Определяем координаты…');
  if (!('geolocation' in navigator)) return setGps('bad', 'GPS недоступен на устройстве');
  geoWatch = navigator.geolocation.watchPosition(p => {
    if (!geo || p.coords.accuracy <= geo.acc) {
      geo = { lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy) };
      setGps('ok', `${geo.lat.toFixed(5)}, ${geo.lon.toFixed(5)} (±${geo.acc} м)`);
    }
  }, err => {
    if (!geo) setGps('bad', err.code === 1 ? 'Нет доступа к GPS — разрешите геолокацию' : 'Не удалось получить координаты');
  }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
}
function stopGPS() { if (geoWatch != null) navigator.geolocation.clearWatch(geoWatch); geoWatch = null; }
function setGps(cls, text) { $('gps').className = 'gps ' + cls; $('gpsText').textContent = text; }

/* ---------- запись события ---------- */
let curType = null;
function openEvent(type) {
  curType = type;
  const t = TYPES[type];
  $('evIc').outerHTML = `<span class="ic" id="evIc" style="background:${t.color}"><svg><use href="#${t.icon}"/></svg></span>`;
  $('evTitle').textContent = t.label;
  $('evTime').value = localInput(new Date());
  $('evOdo').value = '';
  const lo = lastOdo();
  $('odoHint').className = 'hint';
  $('odoHint').textContent = lo != null ? `Предыдущее значение: ${km(lo)} км` : '';
  startGPS();
  $('evDlg').showModal();
  setTimeout(() => $('evOdo').focus(), 50);
}

$('evForm').addEventListener('submit', async ev => {
  if (ev.submitter && ev.submitter.value !== 'save') return;
  const odo = Number($('evOdo').value), lo = lastOdo();
  if (!Number.isFinite(odo) || $('evOdo').value === '') { ev.preventDefault(); return; }
  if (lo != null && odo < lo) {
    ev.preventDefault();
    $('odoHint').className = 'hint err';
    $('odoHint').textContent = `Значение меньше предыдущего (${km(lo)} км). Проверьте одометр.`;
    return;
  }
  const when = new Date($('evTime').value);
  const rec = {
    id: uid(), type: curType, ts: when.toISOString(),
    date: fmtDate(when), time: fmtTime(when), odometer: odo,
    lat: geo ? geo.lat : null, lon: geo ? geo.lon : null, accuracy: geo ? geo.acc : null,
    driver: settings.get('name'), vehicle: settings.get('car'),
    recordedAt: new Date().toISOString(), synced: false,
  };
  await putEvent(rec);
  events.push(rec); events.sort((x, y) => x.ts.localeCompare(y.ts));
  if (navigator.vibrate) navigator.vibrate(40);
  toast(`${TYPES[curType].label}: сохранено`);
  render(); sync();
});
$('evDlg').addEventListener('close', stopGPS);

/* ---------- синхронизация с Google Таблицей ---------- */
let syncing = false;
async function sync(manual) {
  const url = settings.get('url');
  if (!url) { if (manual) toast('Адрес базы не указан (⚙)'); return; }
  if (syncing) return;
  const pend = events.filter(e => !e.synced);
  if (!pend.length) { if (manual) toast('Всё отправлено'); return; }
  syncing = true; $('syncBtn').disabled = true;
  try {
    const body = JSON.stringify({ events: pend.map(({ synced, ...e }) => e) });
    // text/plain — без CORS-preflight, Apps Script это принимает
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || 'ошибка сервера');
    for (const e of pend) { e.synced = true; await putEvent(e); }
    if (manual) toast(`Отправлено записей: ${pend.length}`);
  } catch (err) {
    if (manual) toast('Не удалось отправить: ' + (navigator.onLine ? err.message : 'нет интернета'));
  } finally { syncing = false; $('syncBtn').disabled = false; render(); }
}
$('syncBtn').addEventListener('click', () => sync(true));
window.addEventListener('online', () => sync());

/* ---------- настройки / экспорт ---------- */
$('settingsBtn').addEventListener('click', () => {
  $('sName').value = settings.get('name'); $('sCar').value = settings.get('car'); $('sUrl').value = settings.get('url');
  $('setDlg').showModal();
});
$('setForm').addEventListener('submit', ev => {
  if (ev.submitter && ev.submitter.value !== 'save') return;
  settings.save({ name: $('sName').value.trim(), car: $('sCar').value.trim(), url: $('sUrl').value.trim() });
  render(); sync();
});
$('csvBtn').addEventListener('click', () => {
  const head = ['Дата', 'Время', 'Событие', 'Одометр', 'Широта', 'Долгота', 'Точность, м', 'Водитель', 'Авто'];
  const rows = events.map(e => [e.date, e.time, TYPES[e.type].label, e.odometer, e.lat ?? '', e.lon ?? '', e.accuracy ?? '', e.driver, e.vehicle]);
  const csv = '﻿' + [head, ...rows].map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `smeny-${localInput(new Date()).slice(0, 10)}.csv`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('clearBtn').addEventListener('click', async () => {
  const pend = events.filter(e => !e.synced).length;
  if (!confirm(`Удалить все записи с телефона?${pend ? `\n${pend} ещё не отправлены в базу!` : ''}`)) return;
  await clearEvents(); events = []; render(); $('setDlg').close(); toast('Записи удалены');
});

document.querySelectorAll('.act').forEach(b => b.addEventListener('click', () => openEvent(b.dataset.type)));

/* ---------- старт ---------- */
openDB().then(allEvents).then(a => { events = a; render(); sync(); })
  .catch(() => toast('Ошибка локальной базы'));
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
