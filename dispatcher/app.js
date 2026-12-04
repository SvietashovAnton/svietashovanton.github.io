'use strict';
/* Приложение диспетчера: все записи из приложений водителей (лист «Журнал» Google Таблицы),
   переключение между машинами, смены, гружёный/пустой пробег, пробег по дням/неделям/месяцам, заправки. */

const KEY_LS = 'dispatcher-key', API_LS = 'dispatcher-api';
// адрес скрипта компании приходит в ссылке (?key=…&s=ID, ID из https://script.google.com/macros/s/ID/exec), без неё — config.js
const scriptUrl = id => /^[\w-]{20,200}$/.test(id || '') ? `https://script.google.com/macros/s/${id}/exec` : '';
let API = (() => {
  const fromUrl = scriptUrl(new URLSearchParams(location.search).get('s'));
  if (fromUrl) { try { localStorage.setItem(API_LS, fromUrl); } catch {} return fromUrl; }
  try { return localStorage.getItem(API_LS) || (window.APP_CONFIG || {}).api; } catch { return (window.APP_CONFIG || {}).api; }
})();
// версия скрипта таблицы, с которой работают приложения; старее — показываем «Обновите скрипт»
const SCRIPT_MIN = 27;
const $ = id => document.getElementById(id);
const DAY = 864e5;
const TYPES = {
  start: { get label() { return L('type_start'); }, color: 'var(--start)' }, end: { get label() { return L('type_end'); }, color: 'var(--end)' },
  load: { get label() { return L('type_load'); }, color: 'var(--load)' }, unload: { get label() { return L('type_unload'); }, color: 'var(--unload)' },
  fuel: { get label() { return L('type_fuel'); }, color: 'var(--fuel)' },
};
const ALL = '*';

const S = {
  key: null, demo: false,
  cars: [], byPlate: new Map(),          // plate → { car, events, shifts, legs, lastOdo }
  range: null,                            // загруженный диапазон [from, to]
  sel: ALL, preset: 'week', from: null, to: null,   // период [from, to)
  tab: 'summary', gran: 'day', logTypes: new Set(Object.keys(TYPES)), logQuery: '',
  sort: {}, loading: false, updated: null, err: '',
  routes: new Map(), rEnd: new Map(), rStart: new Map(), routeInfo: null, rounds: [],     // маршруты плеч «idA|idB» → { km, c: { DE: { k, t, m, f } } } (скрипт v26+)
  quietH: 4,                              // тревога «нет отметок дольше N ч» на смене (0 — не следить)
};

/* ---------- формат ---------- */
const pad = n => String(n).padStart(2, '0');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (n, d = 0) => n == null || isNaN(n) ? '' : Number(n).toLocaleString(LOC(), { minimumFractionDigits: d, maximumFractionDigits: d });
const km = n => n == null || isNaN(n) ? '—' : nf(Math.round(n)) + ' ' + L('u_km');
const lit = n => n ? nf(n, n % 1 ? 1 : 0) + ' ' + L('u_l') : '—';
const dkey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dstr = d => `${pad(d.getDate())}.${pad(d.getMonth() + 1)}${d.getFullYear() !== new Date().getFullYear() ? '.' + d.getFullYear() : ''}`;
const tstr = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const dt = d => d ? `${dstr(d)} ${tstr(d)}` : '';
const dur = ms => { if (ms == null || ms < 0) return '—'; const m = Math.round(ms / 60e3); return `${Math.floor(m / 60)} ${L('u_h')} ${pad(m % 60)} ${L('u_min')}`; };
const hrs = ms => nf(ms / 3600e3, 1) + ' ' + L('u_h');
const pct = (a, b) => b > 0 ? Math.round(a / b * 100) : null;
const startOfDay = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const weekStart = d => { const x = startOfDay(d); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return x; };
const monthStart = d => new Date(d.getFullYear(), d.getMonth(), 1);
const monthName = (d, f = 'long') => new Intl.DateTimeFormat(LOC(), { month: f }).format(d);
const wd = d => new Intl.DateTimeFormat(LOC(), { weekday: 'short' }).format(d);
const inP = t => t >= S.from && t < S.to;
const mapLink = e => e && e.lat != null ? `<a href="https://maps.google.com/?q=${e.lat},${e.lon}" target="_blank" rel="noopener">${e.lat.toFixed(4)}, ${e.lon.toFixed(4)}</a>` : `<span class="muted">${L('noGps')}</span>`;
const coordTxt = e => e && e.lat != null ? `${e.lat.toFixed(5)}, ${e.lon.toFixed(5)}` : '';
function haversine(a, b) {
  if (!a || !b || a.lat == null || b.lat == null) return null;
  const r = x => x * Math.PI / 180, dl = r(b.lat - a.lat), dn = r(b.lon - a.lon);
  const h = Math.sin(dl / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dn / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/* ---------- сервер ---------- */
async function api(action, data = {}) {
  if (!API) throw new Error(L('errNoApi'));
  const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 60000);
  try {
    const r = await fetch(API, { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, key: S.key, ...data }) });
    const txt = await r.text(); let j;
    try { j = JSON.parse(txt); } catch {
      const plain = txt.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      throw new Error(`HTTP ${r.status}: ${plain.slice(0, 200) || L('emptyResp')}`);
    }
    showScriptVersion(j.v); S.scriptV = Number(j.v) || 0;
    if (!j.ok) {
      const e = new Error(j.error === 'bad_action' ? L('errBadAction') : (j.message || j.error));
      e.code = j.error; throw e;
    }
    return j;
  } catch (e) { if (e.name === 'AbortError') throw new Error(L('errTimeout')); throw e; }
  finally { clearTimeout(tm); }
}

function showScriptVersion(v) {
  const bar = $('verBar'); if (!bar || S.demo) return;
  bar.hidden = (Number(v) || 0) >= SCRIPT_MIN;
  if (!bar.hidden) $('verText').textContent = L('scriptOld', { v: v || L('before21'), min: SCRIPT_MIN });
}

/* ---------- загрузка ---------- */
// Берём на 14 дней шире периода: рейс или смена могли начаться до периода и закончиться после.
function wantRange() {
  const now = new Date();
  return [addDays(S.from, -14), new Date(Math.min(now.getTime() + 60e3, addDays(S.to, 14).getTime()))];
}

let demoData = null;
async function load(force) {
  const [f, t] = wantRange();
  if (!force && S.range && S.range[0] <= f && S.range[1] >= t) return render();
  S.loading = true; S.err = ''; renderTop();
  try {
    let cars, events;
    if (S.demo) {
      demoData = demoData && !force ? demoData : DEMO.build(new Date());
      cars = demoData.cars; events = demoData.events.filter(e => { const x = new Date(e.t); return x >= f && x <= t; });
    } else {
      const j = await api('log', { from: f.toISOString(), to: t.toISOString() });
      cars = j.cars; events = j.events; S.tollOwn = j.tollOwn || []; S.rounds = j.rounds || []; setTasks(j.tasks);
      if (j.lim) S.lic = scriptLicense(j.lim);           // скрипт v24+: сам проверил ключ и урезал данные
      else {                                             // скрипт старше v24 лицензию не проверяет — 2 машины до обновления
        S.lic = LIC_PUBKEY ? { mode: 'old', max: LIC_FREE_CARS } : { mode: 'off', max: Infinity };
        ({ cars, events } = applyLicense(cars, events, S.lic));
      }
    }
    await loadTolls();
    ingest(cars, events); S.range = [f, t]; S.updated = new Date();
    if (S.demo) setRoutes(DEMO.routes(demoData.events), { pending: 0 });
    else if ((S.scriptV || 0) >= 26) loadRoutes(f, t, 0);
  } catch (e) {
    S.err = e.message;
    if (e.code === 'bad_key') { localStorage.removeItem(KEY_LS); return showLogin(L('badKey', { m: e.message })); }
  } finally { S.loading = false; }
  render();
}

/* ---------- Дорожные сборы ----------
   Общая таблица ставок Kabina — tolls.json (обновляется раз в год), свои ставки компании — лист «Ставки Maut» (tollOwn).
   Км берём из маршрутов между отметками и подгоняем под одометр каждого плеча. */
let TOLLS = null;
async function loadTolls() {
  if (TOLLS) return;
  try { const r = await fetch('tolls.json', { cache: 'no-cache' }); TOLLS = await r.json(); } catch { TOLLS = { countries: {}, euro_factor: {} }; }
}
/** Ставка в стране для машины на дату: { r — за км, b — какие км, day — за день, st — verified|approx|own|none|vignette|unknown } */
function tollRate(cc, cost, date) {
  const wt = cost.wt || 40, ax = Math.min(5, Math.max(2, Math.round(cost.ax || 5)));
  const own = (S.tollOwn || []).find(o => o.cc === cc && (o.t1 == null || wt >= o.t1) && (o.t2 == null || wt < o.t2) && (o.ax == null || Math.min(5, o.ax) === ax));
  const c = TOLLS && TOLLS.countries[cc];
  if (own) return { r: own.r || 0, day: own.day, b: own.b || (c && c.basis) || 'toll', st: 'own' };
  if (!c) return { r: 0, st: 'unknown' };
  if (c.status === 'none' || c.status === 'vignette' || (c.min_t && wt < c.min_t)) return { r: 0, st: c.min_t && wt < c.min_t ? 'none' : c.status };
  const band = c.rates.find(x => x.t == null || wt < x.t) || c.rates[c.rates.length - 1];
  let r = band.ax ? (band.ax[ax] ?? band.ax['5']) : band.r;
  const eu = parseInt(cost.eu, 10);
  if (eu && eu < 6) r *= (TOLLS.euro_factor || {})[Math.max(3, eu)] || 1;
  const d = dkey(date);
  (c.periods || []).forEach(p => { if (d >= p.from && d <= p.to) r *= p.factor; });
  if (c.per_t) r *= wt;
  return { r, b: c.basis || 'toll', st: c.status };
}
const BASIS_KM = { toll: o => o.t, main: o => Math.max(o.m || 0, o.t || 0), all: o => o.k };
/** Дорожные сборы машины за [from, to): по парам соседних отметок с GPS, начатым в периоде. */
function tollOf(g, from, to) {
  const c = g.car.cost || {}, pts = g.events.filter(e => e.lat != null && e.lon != null);
  const res = { sum: 0, by: {}, missing: 0, approx: false, unknown: new Set(), vdays: new Set(), any: false };
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (a.ts < from || a.ts >= to || sameSpot(a, b)) continue;
    const rt = S.routes.get(a.id + '|' + b.id);
    if (!rt || !rt.c) { res.missing++; continue; }
    res.any = true;
    const odo = b.odo - a.odo, f = rt.km > 0 && odo > 0 && odo / rt.km > 0.7 && odo / rt.km < 1.6 ? odo / rt.km : 1;
    for (const cc in rt.c) {
      const q = tollRate(cc, c, a.ts);
      if (q.st === 'unknown' && rt.c[cc].k > 1) res.unknown.add(cc);
      if (q.day != null || q.st === 'vignette') { res.vdays.add(cc + '|' + dkey(a.ts)); if (q.day != null) continue; }
      if (!q.r) continue;
      const v = (BASIS_KM[q.b] || BASIS_KM.toll)(rt.c[cc]) * f * q.r;
      if (q.st === 'approx') res.approx = true;
      res.by[cc] = (res.by[cc] || 0) + v; res.sum += v;
    }
  }
  // виньетки: сумма за каждый день в стране (если компания её задала)
  res.vdays.forEach(k => {
    const [cc, d] = k.split('|'), q = tollRate(cc, c, new Date(d + 'T12:00'));
    if (q.day) { res.by[cc] = (res.by[cc] || 0) + q.day; res.sum += q.day; }
    else res.unknown.add(cc);
  });
  return res;
}

/* Маршруты между отметками считает скрипт таблицы (openrouteservice), понемногу за запрос — досчитываем повторными запросами. */
function setRoutes(list, info) {
  list.forEach(r => { S.routes.set(r.a + '|' + r.b, r); if (r.e) S.rEnd.set(r.b, r.e); if (r.s) S.rStart.set(r.a, r.s); });
  S.routeInfo = info;
}
let routesTimer = null;
async function loadRoutes(f, t, n) {
  clearTimeout(routesTimer);
  try {
    const j = await api('routes', { from: f.toISOString(), to: t.toISOString() });
    setRoutes(j.routes || [], { pending: j.pending || 0, noKey: !!j.noKey });
    if (j.pending > 0 && !j.noKey && n < 6) routesTimer = setTimeout(() => loadRoutes(f, t, n + 1), 20000);
  } catch (e) { S.routeInfo = { err: e.message }; }
  if (S.tab === 'legs' || S.tab === 'cost') render();
}
const sameSpot = (a, b) => Math.abs(a.lat - b.lat) < 1e-4 && Math.abs(a.lon - b.lon) < 1e-4;
/** Км плеча по странам: сумма маршрутов между соседними отметками с GPS от начала до конца плеча. */
function legRoute(g, a, b) {
  if (!a || !b) return null;
  const pts = g.events.filter(e => e.lat != null && e.lon != null && e.ts >= a.ts && e.ts <= b.ts);
  const res = { km: 0, c: {}, missing: 0, n: 0 };
  for (let i = 1; i < pts.length; i++) {
    if (sameSpot(pts[i - 1], pts[i])) continue;
    const r = S.routes.get(pts[i - 1].id + '|' + pts[i].id);
    res.n++;
    if (!r || !r.c) { res.missing++; continue; }
    res.km += r.km;
    for (const k in r.c) { const o = res.c[k] = res.c[k] || { k: 0, t: 0, m: 0, f: 0 }; ['k', 't', 'm', 'f'].forEach(x => { o[x] += r.c[k][x] || 0; }); }
  }
  return res.n ? res : null;
}
const countriesTxt = (r, html) => {
  if (!r) return html ? '<span class="muted">—</span>' : '';
  const parts = Object.entries(r.c).sort((x, y) => y[1].k - x[1].k).map(([k, o]) => html
    ? `<span class="nw"><b>${esc(k)}</b> ${nf(o.k)}${o.t >= 1 ? `<small class="inl">${L('tollShort')} ${nf(o.t)}</small>` : ''}</span>`
    : `${k} ${Math.round(o.k)} (${L('tollShort')} ${Math.round(o.t)})`);
  const miss = r.missing ? (html ? `<small class="muted">${L('routesPending', { n: r.missing })}</small>` : ` [${L('routesPending', { n: r.missing })}]`) : '';
  return (html ? parts.join('<br>') : parts.join('; ')) + miss;
};
function routesHint() {
  const i = S.routeInfo;
  if (S.demo || !i) return (S.scriptV || 0) < 26 && !S.demo && S.updated ? `<p class="note">${L('routesOld')}</p>` : '';
  if (i.err) return `<p class="note bad">⚠ ${esc(i.err)}</p>`;
  if (i.noKey) return `<div class="hintbox">${L('routesNoKey')}</div>`;
  return i.pending ? `<p class="note">${L('routesWait', { n: i.pending })}</p>` : '';
}

/* Лицензия: без ключа (или с просроченным) Kabina Dispo показывает первые машины в пределах лимита.
   Таблица и приложения водителей не ограничиваются. */
function applyLicense(cars, events, lic) {
  const active = cars.filter(c => c.active !== false).sort((a, b) => a.plate.localeCompare(b.plate));
  lic.total = active.length;
  if (!(active.length > lic.max)) { lic.limited = false; return { cars, events }; }
  const keep = new Set(active.slice(0, lic.max).map(c => c.plate));
  lic.limited = true;
  return { cars: cars.filter(c => keep.has(c.plate)), events: events.filter(e => keep.has(e.p)) };
}
function renderLicense() {
  const bar = $('licBar'), lic = S.lic;
  if (!bar) return;
  const dd = d => d ? dstr(d) + (d.getFullYear() === new Date().getFullYear() ? '.' + d.getFullYear() : '') : '';
  let msg = '';
  if (lic && !S.demo) {
    const v = { max: lic.max, n: lic.total, d: dd(lic.until), g: dd(lic.graceEnd) };
    if (lic.mode === 'grace') msg = L('licGrace', { ...v, max: LIC_FREE_CARS });
    else if (lic.limited && lic.mode === 'paid') msg = L('licOver', v);
    else if (lic.limited && lic.mode === 'old') msg = L('licOld', v);
    else if (lic.limited) msg = (lic.mode === 'invalid' ? L('licInvalid') + ' ' : lic.mode === 'expired' ? L('licExpired', v) + ' ' : '') + L('licFree', v);
    else if (lic.mode === 'paid' && lic.soon) msg = L('licSoon', v);
    if (msg && lic.limited) msg += ' ' + L('licDrivers');
  }
  bar.hidden = !msg; bar.textContent = msg;
}

function ingest(cars, raw) {
  S.cars = cars.slice(); S.byPlate = new Map();
  const add = c => { if (!S.byPlate.has(c.plate)) S.byPlate.set(c.plate, { car: c, events: [] }); return S.byPlate.get(c.plate); };
  S.cars.forEach(add);
  raw.forEach(r => {
    const e = { id: r.i, ts: new Date(r.t), type: r.e, odo: r.o, plate: r.p, driver: r.d, lat: r.la, lon: r.lo, acc: r.a,
      place: r.c || '', liters: r.l || 0, adblue: r.b || 0, photos: r.f || [], photoWarn: !!r.fw, pressed: r.pr ? new Date(r.pr) : null };
    let g = S.byPlate.get(e.plate);
    if (!g) { const c = { plate: e.plate, driver: e.driver, active: false, ghost: true }; S.cars.push(c); g = add(c); }
    g.events.push(e);
  });
  S.cars.sort((a, b) => (b.active - a.active) || a.plate.localeCompare(b.plate, 'ru'));
  S.byPlate.forEach(g => analyze(g));
  if (S.sel !== ALL && !S.byPlate.has(S.sel)) S.sel = ALL;
}

/* ---------- расчёты по одной машине ----------
   Плечо — путь между двумя соседними отметками груза (загрузка/разгрузка).
   Пустое плечо: разгрузка → загрузка. Все остальные (загрузка → разгрузка, загрузка → загрузка (догруз),
   разгрузка → разгрузка (несколько точек выгрузки)) — гружёные. Км — по одометру. */
function analyze(g) {
  const ev = g.events.sort((a, b) => a.ts - b.ts || (a.odo || 0) - (b.odo || 0));
  const odoMax = ev.reduce((m, e) => e.odo > m ? e.odo : m, -Infinity);
  g.lastOdo = Math.max(isFinite(odoMax) ? odoMax : 0, g.car.lastOdo || 0) || null;
  g.lastEv = ev[ev.length - 1] || null;

  // смены
  const shifts = []; let cur = null;
  for (const e of ev) {
    if (e.type === 'start') { if (cur) cur.lost = true; cur = { plate: g.car.plate, driver: e.driver, start: e, end: null, maxOdo: e.odo, loads: 0, unloads: 0, diesel: 0, adblue: 0 }; shifts.push(cur); }
    else if (cur) {
      if (e.odo > cur.maxOdo) cur.maxOdo = e.odo;
      if (e.type === 'load') cur.loads++; if (e.type === 'unload') cur.unloads++;
      if (e.type === 'fuel') { cur.diesel += e.liters; cur.adblue += e.adblue; }
      if (e.type === 'end') { cur.end = e; cur = null; }
    }
  }
  const now = Date.now();
  shifts.forEach(s => {
    const o2 = s.end ? s.end.odo : s.maxOdo;
    s.km = Math.max(0, o2 - s.start.odo); s.o1 = s.start.odo; s.o2 = s.start.odo + s.km;
    s.open = !s.end && !s.lost;
    s.ms = (s.end ? s.end.ts : (s.open ? Math.min(now, S.range ? S.range[1] : now) : s.start.ts)) - s.start.ts;
    if (!s.end && !s.open) s.ms = null;
  });

  // плечи
  const cargo = ev.filter(e => e.type === 'load' || e.type === 'unload'), legs = [];
  for (let i = 0; i < cargo.length; i++) {
    const a = cargo[i], b = cargo[i + 1] || null;
    const kind = a.type === 'unload' && (b ? b.type === 'load' : true) ? 'empty' : 'loaded';
    const to = b ? b.odo : g.lastOdo;
    legs.push({ plate: g.car.plate, driver: a.driver, kind, a, b, open: !b, km: to - a.odo, o1: a.odo, o2: Math.max(a.odo, to),
      air: b ? haversine(a, b) : null, ms: b ? b.ts - a.ts : null });
  }
  g.shifts = shifts; g.legs = legs;

  // км гружёные/пустые внутри каждой смены — пересечение интервалов одометра
  shifts.forEach(s => {
    s.loaded = 0; s.empty = 0;
    for (const l of legs) {
      if (l.o2 <= s.o1 || l.o1 >= s.o2) continue;
      const ov = Math.min(l.o2, s.o2) - Math.max(l.o1, s.o1);
      if (ov > 0) s[l.kind] += ov;
    }
    s.other = Math.max(0, s.km - s.loaded - s.empty);
  });
}

/* ---------- выборка по периоду и машинам ---------- */
const selGroups = () => S.sel === ALL ? [...S.byPlate.values()] : [S.byPlate.get(S.sel)].filter(Boolean);
const pShifts = gs => gs.flatMap(g => g.shifts.filter(s => inP(s.start.ts)));
const pLegs = gs => gs.flatMap(g => g.legs.filter(l => inP(l.a.ts)));
const pEvents = (gs, types) => gs.flatMap(g => g.events.filter(e => inP(e.ts) && (!types || types.includes(e.type))));

function totals(gs) {
  const sh = pShifts(gs), fu = pEvents(gs, ['fuel']);
  const t = { km: 0, loaded: 0, empty: 0, other: 0, shifts: sh.length, ms: 0, diesel: 0, adblue: 0, loads: 0, unloads: 0, fuels: fu.length };
  sh.forEach(s => { t.km += s.km; t.loaded += s.loaded; t.empty += s.empty; t.other += s.other; t.ms += s.ms || 0; });
  fu.forEach(e => { t.diesel += e.liters; t.adblue += e.adblue; });
  pEvents(gs, ['load', 'unload']).forEach(e => { e.type === 'load' ? t.loads++ : t.unloads++; });
  return t;
}

function buckets(gs, gran) {
  const keyOf = gran === 'month' ? monthStart : gran === 'week' ? weekStart : startOfDay;
  const next = gran === 'month' ? d => new Date(d.getFullYear(), d.getMonth() + 1, 1) : gran === 'week' ? d => addDays(d, 7) : d => addDays(d, 1);
  const end = new Date(Math.min(S.to, Date.now() + 1)), m = new Map(), list = [];
  for (let d = keyOf(S.from); d < end; d = next(d)) {
    const b = { d, km: 0, loaded: 0, empty: 0, other: 0, shifts: 0, ms: 0, diesel: 0, adblue: 0 };
    m.set(+d, b); list.push(b);
  }
  pShifts(gs).forEach(s => { const b = m.get(+keyOf(s.start.ts)); if (!b) return;
    b.km += s.km; b.loaded += s.loaded; b.empty += s.empty; b.other += s.other; b.shifts++; b.ms += s.ms || 0; });
  pEvents(gs, ['fuel']).forEach(e => { const b = m.get(+keyOf(e.ts)); if (b) { b.diesel += e.liters; b.adblue += e.adblue; } });
  return list;
}
function bucketLabel(d, gran, long) {
  if (gran === 'monthShort') return monthName(d, 'short') + ' ' + String(d.getFullYear()).slice(2);
  if (gran === 'month') return new Intl.DateTimeFormat(LOC(), { month: 'long', year: 'numeric' }).format(d);
  if (gran === 'week') { const e = addDays(d, 6); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}–${pad(e.getDate())}.${pad(e.getMonth() + 1)}`; }
  return long ? `${wd(d)}, ${dstr(d)}` : `${pad(d.getDate())}.${pad(d.getMonth() + 1)}`;
}

/* ---------- период ---------- */
function setPreset(p) {
  const t = startOfDay(new Date());
  S.preset = p;
  if (p === 'today') { S.from = t; S.to = addDays(t, 1); }
  else if (p === 'yesterday') { S.from = addDays(t, -1); S.to = t; }
  else if (p === 'week') { S.from = weekStart(t); S.to = addDays(S.from, 7); }
  else if (p === 'month') { S.from = monthStart(t); S.to = new Date(t.getFullYear(), t.getMonth() + 1, 1); }
  else if (p === 'prevmonth') { S.from = new Date(t.getFullYear(), t.getMonth() - 1, 1); S.to = monthStart(t); }
  else if (p === '30') { S.from = addDays(t, -29); S.to = addDays(t, 1); }
  if (p === 'today' || p === 'yesterday') S.gran = 'day';
  else if (p === 'prevmonth' || p === 'month') S.gran = S.gran === 'month' ? 'week' : S.gran;
}
function periodText() {
  const last = addDays(S.to, -1);
  return +S.from === +last ? dstr(S.from) : `${dstr(S.from)} – ${dstr(last)}`;
}

/* ---------- отрисовка ---------- */
function renderTop() {
  document.querySelectorAll('#presets button').forEach(b => b.classList.toggle('on', b.dataset.p === S.preset));
  $('dFrom').value = dkey(S.from); $('dTo').value = dkey(addDays(S.to, -1));
  $('upd').innerHTML = S.loading ? '<span class="spin">⟳</span> ' + L('loading') : S.err ? `<span class="bad">⚠ ${esc(S.err)}</span>` : S.updated ? L('updatedAt', { t: tstr(S.updated) }) : '';
  $('demoBar').hidden = !S.demo;
}

function render() {
  renderTop(); renderLicense(); renderCars(); renderAlerts();
  const gs = selGroups(), one = S.sel !== ALL ? S.byPlate.get(S.sel) : null;
  if (one) {
    const c = one.car;
    $('title').textContent = c.plate;
    $('who').textContent = (c.driver || '') + (c.active === false && !c.ghost ? ' · ' + L('carOff') : '') + (c.ghost ? ' · ' + L('notInSheet') : '');
    const sh = c.shift || (one.shifts.length && one.shifts[one.shifts.length - 1].open ? { ts: one.shifts[one.shifts.length - 1].start.ts } : null);
    $('status').innerHTML = sh ? `<span class="pill on">● ${L('onShiftSince', { t: dt(new Date(sh.ts)) })} · ${dur(Date.now() - new Date(sh.ts))}</span>`
      : `<span class="pill">${L('notOnShift')}${one.lastEv ? ' · ' + L('lastRecord', { t: dt(one.lastEv.ts) }) : ''}</span>`;
  } else {
    $('title').textContent = L('allCars');
    const on = S.cars.filter(c => isOnShift(c)).length;
    $('who').textContent = `${L('carsN', { n: S.cars.length })} · ${periodText()}`;
    $('status').innerHTML = `<span class="pill on">● ${L('onShiftN', { n: on })}</span>`;
  }
  if (one) $('who').textContent += ' · ' + periodText();
  renderTiles(gs);
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === S.tab));
  const tn = $('taskNew'); tn.hidden = !one || one.car.ghost || one.car.active === false || (!S.demo && (S.scriptV || 0) < TASK_V);
  if (!tn.hidden) tn.textContent = L('tdNewFor', { p: one.car.plate });
  const nAct = (S.tasks || []).filter(x => taskActive(x) && gs.some(g => g.car.plate === x.p)).length;
  $('tabTasksN').textContent = nAct ? nAct : '';
  ({ summary: viewSummary, tasks: viewTasks, shifts: viewShifts, legs: viewLegs, trips: viewTrips, fuel: viewFuel, cost: viewCost, log: viewLog }[S.tab] || viewSummary)(gs);
}

function isOnShift(c) {
  if (c.shift) return true;
  const g = S.byPlate.get(c.plate);
  return !!(g && g.shifts.length && g.shifts[g.shifts.length - 1].open);
}

/* ---------- тревоги: смена дольше 15 ч, нет отметок N часов ----------
   Считаем по всем активным машинам, независимо от выбранного периода. */
const SHIFT_MAX_H = 15;
const CMR_GRACE_H = 1, CMR_DAYS = 7;   // фото CMR ждём в течение часа после разгрузки, проверяем последние 7 дней
function carAlerts(c) {
  if (c.active === false) return [];
  const g = S.byPlate.get(c.plate), now = Date.now(), out = [];
  // разгрузки без фото документов (CMR)
  const noCmr = g ? g.events.filter(e => e.type === 'unload' && !e.photos.length && now - e.ts > CMR_GRACE_H * 3600e3 && now - e.ts < CMR_DAYS * 864e5) : [];
  if (noCmr.length) {
    const last = noCmr[noCmr.length - 1], wait = noCmr.every(e => e.photoWarn);
    out.push({ kind: 'warn', key: 'cmr', st: last.ts, cmr: last.id,
      text: L(wait ? 'cmrWait' : 'cmrNone') + ' · ' + (noCmr.length > 1 ? L('unloadsN', { n: noCmr.length }) : L('unloadAt', { t: dt(last.ts) }) + (last.place ? ', ' + esc(last.place) : '')) });
  }
  const late = (S.tasks || []).filter(x => x.p === c.plate && x.st === 'new' && now - new Date(x.up || x.cr) > TASK_LATE_H * 3600e3);
  if (late.length) out.push({ kind: 'warn', key: 'task', st: new Date(late[0].up || late[0].cr), cmr: late[0].id,
    text: L('tdNotAcked', { n: late[0].no ? '№ ' + esc(late[0].no) : '', d: dur(now - new Date(late[0].up || late[0].cr)) }) });
  if (!isOnShift(c)) return out;
  const open = g && g.shifts.length && g.shifts[g.shifts.length - 1].open ? g.shifts[g.shifts.length - 1] : null;
  const st = c.shift ? new Date(c.shift.ts) : open ? open.start.ts : null;
  if (!st) return out;
  const shiftMs = now - st;
  if (shiftMs > SHIFT_MAX_H * 3600e3) out.push({ kind: 'bad', key: 'long', st, text: L('shiftDur', { d: dur(shiftMs) }) });
  const lasts = [g && g.lastEv ? +g.lastEv.ts : 0, c.lastTs ? +new Date(c.lastTs) : 0, +st];
  const idle = now - Math.max(...lasts);
  if (S.quietH && idle > S.quietH * 3600e3) out.push({ kind: 'warn', key: 'quiet', st, text: L('noMarks', { d: dur(idle) }) });
  return out;
}
function allAlerts() { return S.cars.flatMap(c => carAlerts(c).map(a => ({ ...a, c }))); }
const notified = new Set();
function renderAlerts() {
  const al = allAlerts(), box = $('alerts');
  document.title = (al.length ? `(${al.length}) ` : '') + L('appTitle');
  const quietSel = `<label>${L('quietLbl')} <select id="quietH">${[0, 2, 3, 4, 6, 8].map(h => `<option value="${h}"${h === S.quietH ? ' selected' : ''}>${h ? h + ' ' + L('u_h') : L('dontWatch')}</option>`).join('')}</select></label>`;
  const canNotify = 'Notification' in window && Notification.permission === 'default';
  box.hidden = false;
  box.innerHTML = (al.length
    ? `<b>⚠ ${L('attention')}</b>` + al.map(a => `<button class="al ${a.kind}" data-p="${esc(a.c.plate)}" title="${esc(a.c.driver || '')}">${esc(a.c.plate)} · ${a.text}</button>`).join('')
    : `<span class="muted">${L('noAlerts', { h: SHIFT_MAX_H })}${S.quietH ? L('noAlertsQuiet', { h: S.quietH }) : ''}${L('noAlertsCmr')}</span>`) +
    `<span class="cfg">${quietSel}${canNotify ? `<button id="notifyOn">${L('notifyBtn')}</button>` : ''}</span>`;
  // уведомление браузера — один раз на тревогу (машина + вид + смена)
  if ('Notification' in window && Notification.permission === 'granted' && !S.demo) {
    for (const a of al) {
      const k = a.c.plate + '|' + a.key + '|' + (a.cmr || +a.st);
      if (notified.has(k)) continue; notified.add(k);
      try { new Notification(`${a.c.plate}: ${a.text.replace(/&[^;]+;/g, ' ')}`, { body: a.c.driver || '', tag: k, icon: '../driver/icon-192.png' }); } catch {}
    }
  }
}

function renderCars() {
  const q = $('carSearch').value.trim().toLowerCase();
  const all = totals([...S.byPlate.values()]);
  let html = `<li data-p="${ALL}" class="${S.sel === ALL ? 'on' : ''}"><span class="dot all"></span><b>${L('allCars')}</b><span class="km">${km(all.km)}</span>` +
    `<span class="sub">${L('carsN', { n: S.cars.length })} · ${L('loadedPct', { p: pct(all.loaded, all.loaded + all.empty) ?? '—' })}</span></li>`;
  S.cars.forEach(c => {
    if (q && !(c.plate + ' ' + c.driver).toLowerCase().includes(q)) return;
    const g = S.byPlate.get(c.plate), t = totals([g]), on = isOnShift(c), al = carAlerts(c);
    const alk = al.some(a => a.kind === 'bad') ? 'bad' : al.length ? 'warn' : '';
    const last = g.lastEv ? g.lastEv.ts : (c.lastTs ? new Date(c.lastTs) : null);
    const sub = on ? (c.shift ? L('onShiftSince', { t: tstr(new Date(c.shift.ts)) }) : L('onShift')) + ' · ' + esc(c.driver) : esc(c.driver) + (last ? ' · ' + dt(last) : '');
    html += `<li data-p="${esc(c.plate)}" class="${S.sel === c.plate ? 'on' : ''}${c.active === false ? ' off' : ''}"><span class="dot${alk ? ' ' + alk : on ? ' on' : ''}"${al.length ? ` title="${al.map(a => a.text).join(', ')}"` : ''}></span>` +
      `<b>${esc(c.plate)}</b><span class="km">${t.km ? km(t.km) : ''}</span><span class="sub">${sub}</span></li>`;
  });
  $('cars').innerHTML = html;
}

function renderTiles(gs) {
  const t = totals(gs), le = t.loaded + t.empty;
  const tile = (label, val, sub, color) => `<div class="tile"><span>${color ? `<i style="background:${color}"></i>` : ''}${label}</span><b>${val}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  $('tiles').innerHTML =
    tile(L('tMileage'), km(t.km), `${L('shiftsN', { n: t.shifts })} · ${hrs(t.ms)}`) +
    tile(L('tLoaded'), km(t.loaded), le ? L('pctOfLE', { p: pct(t.loaded, le) }) : '', 'var(--s-loaded)') +
    tile(L('tEmpty'), km(t.empty), le ? pct(t.empty, le) + '%' : '', 'var(--s-empty)') +
    tile(L('tLU'), `${t.loads} / ${t.unloads}`, '') +
    tile(L('tDiesel'), lit(t.diesel), L('fuelsN', { n: t.fuels })) +
    tile('AdBlue', lit(t.adblue), '') +
    tile(L('tCons'), t.km > 300 && t.diesel ? nf(t.diesel / t.km * 100, 1) + ' ' + L('u_l100') : '—', L('consSub'));
}

/* ---------- универсальная таблица: сортировка + CSV ---------- */
function table(id, cols, rows, opt = {}) {
  const st = S.sort[id] || opt.sort || null;
  if (st) {
    const c = cols.find(c => c.k === st.k);
    if (c) rows = rows.slice().sort((a, b) => { const x = c.s(a), y = c.s(b); return (x < y ? -1 : x > y ? 1 : 0) * (st.asc ? 1 : -1); });
  }
  if (!rows.length) return `<div class="tw"><div class="none">${opt.empty || L('noRecords')}</div></div>`;
  TABLES[id] = { cols, rows, name: opt.name || id };
  const th = cols.map(c => `<th data-tb="${id}" data-k="${c.k}" class="${c.num ? 'num' : ''}${st && st.k === c.k ? ' sorted' + (st.asc ? ' asc' : '') : ''}"${c.s ? '' : ' style="cursor:default"'}>${c.h}</th>`).join('');
  const tb = rows.map((r, i) => `<tr${opt.click ? ` class="click" data-tb="${id}" data-i="${i}"` : ''}>` +
    cols.map(c => `<td class="${c.num ? 'num' : ''}${c.nw ? ' nw' : ''}">${c.html(r)}</td>`).join('') + '</tr>').join('');
  const tf = opt.foot ? `<tfoot><tr>${opt.foot.map((x, i) => `<td class="${cols[i] && cols[i].num ? 'num' : ''}">${x}</td>`).join('')}</tr></tfoot>` : '';
  TABLES[id].click = opt.click; TABLES[id].shown = rows;
  return `<div class="tw"><table><thead><tr>${th}</tr></thead><tbody>${tb}</tbody>${tf}</table></div>`;
}
const TABLES = {};
function csv(id) {
  const t = TABLES[id]; if (!t) return;
  const q = v => { v = v == null ? '' : String(v); return /[;"\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const lines = [t.cols.map(c => q(c.h.replace(/<[^>]+>/g, ''))).join(';')].concat(t.shown.map(r => t.cols.map(c => q(c.csv ? c.csv(r) : c.html(r).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())).join(';')));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `${t.name} ${S.sel === ALL ? L('csvAll') : S.sel} ${dkey(S.from)}_${dkey(addDays(S.to, -1))}.csv`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const csvBtn = id => `<button class="btn" data-csv="${id}">⭳ CSV (Excel)</button>`;
const carCol = () => S.sel === ALL ? [{ k: 'car', h: L('colCar'), nw: 1, html: r => `<b>${esc(r.plate)}</b><small>${esc(r.driver)}</small>`, s: r => r.plate, csv: r => r.plate + ' (' + r.driver + ')' }] : [];
const evCell = e => e ? `<span class="ev"><i style="background:${TYPES[e.type].color}"></i>${TYPES[e.type].label}</span>` : '';
const timeCell = e => `${dt(e.ts)}${e.pressed ? ` <span class="fixed" title="${L('tachoTime', { t: dt(e.pressed) })}">✎</span>` : ''}`;
const pctBar = (a, b) => { const p = pct(a, b); return p == null ? '—' : `${p}%<span class="pct"><span style="width:${p}%"></span></span>`; };

/* ---------- Сводка ---------- */
function viewSummary(gs) {
  let html = '';
  if (S.sel === ALL) {
    const rows = S.cars.map(c => { const g = S.byPlate.get(c.plate), t = totals([g]); return { c, g, t, plate: c.plate, driver: c.driver, on: isOnShift(c) }; });
    const T = totals(gs);
    html += `<div class="bar"><h2>${L('carsFor', { p: periodText() })}</h2>${csvBtn('cars')}</div>` + table('cars', [
      { k: 'plate', h: L('colCarDriver'), nw: 1, html: r => `<b>${esc(r.plate)}</b><small>${esc(r.driver)}</small>`, s: r => r.plate, csv: r => r.plate + ' (' + r.driver + ')' },
      { k: 'st', h: L('colStatus'), nw: 1, html: r => r.on ? `<span class="pill on">● ${L('onShift')}</span>` : `<span class="muted">${L(r.c.active === false ? 'carOff' : 'notOnShift')}</span>`, s: r => r.on ? 0 : 1, csv: r => L(r.on ? 'onShift' : 'notOnShift') },
      { k: 'last', h: L('colLast'), nw: 1, html: r => r.g.lastEv ? `${dt(r.g.lastEv.ts)}<small>${TYPES[r.g.lastEv.type].label}${r.g.lastEv.place ? ' · ' + esc(r.g.lastEv.place) : ''}</small>` : '—', s: r => r.g.lastEv ? +r.g.lastEv.ts : 0 },
      { k: 'odo', h: L('colOdo'), num: 1, html: r => nf(r.g.lastOdo), s: r => r.g.lastOdo || 0 },
      { k: 'km', h: L('tMileage'), num: 1, html: r => km(r.t.km), s: r => r.t.km, csv: r => Math.round(r.t.km) },
      { k: 'ld', h: L('tLoaded'), num: 1, html: r => km(r.t.loaded), s: r => r.t.loaded, csv: r => Math.round(r.t.loaded) },
      { k: 'em', h: L('tEmpty'), num: 1, html: r => km(r.t.empty), s: r => r.t.empty, csv: r => Math.round(r.t.empty) },
      { k: 'pc', h: L('colPctLoaded'), num: 1, html: r => pctBar(r.t.loaded, r.t.loaded + r.t.empty), s: r => pct(r.t.loaded, r.t.loaded + r.t.empty) ?? -1, csv: r => pct(r.t.loaded, r.t.loaded + r.t.empty) ?? '' },
      { k: 'sh', h: L('colShifts'), num: 1, html: r => r.t.shifts, s: r => r.t.shifts },
      { k: 'hr', h: L('colOnShift'), num: 1, html: r => hrs(r.t.ms), s: r => r.t.ms, csv: r => nf(r.t.ms / 3600e3, 1) },
      { k: 'ds', h: L('tDiesel'), num: 1, html: r => lit(r.t.diesel), s: r => r.t.diesel, csv: r => r.t.diesel },
      { k: 'ab', h: 'AdBlue', num: 1, html: r => lit(r.t.adblue), s: r => r.t.adblue, csv: r => r.t.adblue },
      { k: 'l100', h: L('u_l100'), num: 1, html: r => r.t.km > 300 && r.t.diesel ? nf(r.t.diesel / r.t.km * 100, 1) : '—', s: r => r.t.km ? r.t.diesel / r.t.km : 0 },
    ], rows, { name: L('tblCars'), click: r => selectCar(r.plate), sort: { k: 'km', asc: false },
      foot: [L('total'), '', '', '', km(T.km), km(T.loaded), km(T.empty), pctBar(T.loaded, T.loaded + T.empty), T.shifts, hrs(T.ms), lit(T.diesel), lit(T.adblue), T.km > 300 && T.diesel ? nf(T.diesel / T.km * 100, 1) : '—'] });
    html += `<p class="note">${L('noteSummary')}</p><div style="height:18px"></div>`;
  }
  const bs = buckets(gs, S.gran);
  html += `<div class="bar"><h2>${L(S.gran === 'day' ? 'byDay' : S.gran === 'week' ? 'byWeek' : 'byMonth')}${S.sel === ALL ? L('wholeFleet') : ''}</h2>` +
    `<div class="seg" id="gran"><button data-g="day" class="${S.gran === 'day' ? 'on' : ''}">${L('gDay')}</button><button data-g="week" class="${S.gran === 'week' ? 'on' : ''}">${L('gWeek')}</button><button data-g="month" class="${S.gran === 'month' ? 'on' : ''}">${L('gMonth')}</button></div>${csvBtn('periods')}</div>`;
  html += `<div class="chart" id="chart"><div class="legend"><span><i style="background:var(--s-loaded)"></i>${L('tLoaded')}</span><span><i style="background:var(--s-empty)"></i>${L('tEmpty')}</span><span><i style="background:var(--s-other)"></i>${L('legendOther')}</span></div><svg id="chartSvg"></svg><div class="tip" id="tip" hidden></div></div>`;
  const B = bs.reduce((t, b) => { ['km', 'loaded', 'empty', 'other', 'shifts', 'ms', 'diesel', 'adblue'].forEach(k => t[k] += b[k]); return t; }, { km: 0, loaded: 0, empty: 0, other: 0, shifts: 0, ms: 0, diesel: 0, adblue: 0 });
  html += table('periods', [
    { k: 'd', h: L(S.gran === 'day' ? 'gDay' : S.gran === 'week' ? 'weekMS' : 'gMonth'), nw: 1, html: r => bucketLabel(r.d, S.gran, true), s: r => +r.d },
    { k: 'km', h: L('tMileage'), num: 1, html: r => r.km ? km(r.km) : '—', s: r => r.km, csv: r => Math.round(r.km) },
    { k: 'ld', h: L('tLoaded'), num: 1, html: r => r.loaded ? km(r.loaded) : '—', s: r => r.loaded, csv: r => Math.round(r.loaded) },
    { k: 'em', h: L('tEmpty'), num: 1, html: r => r.empty ? km(r.empty) : '—', s: r => r.empty, csv: r => Math.round(r.empty) },
    { k: 'ot', h: L('colOther'), num: 1, html: r => r.other ? km(r.other) : '—', s: r => r.other, csv: r => Math.round(r.other) },
    { k: 'pc', h: L('colPctLoaded'), num: 1, html: r => pctBar(r.loaded, r.loaded + r.empty), s: r => pct(r.loaded, r.loaded + r.empty) ?? -1, csv: r => pct(r.loaded, r.loaded + r.empty) ?? '' },
    { k: 'sh', h: L('colShifts'), num: 1, html: r => r.shifts || '—', s: r => r.shifts },
    { k: 'hr', h: L('colOnShift'), num: 1, html: r => r.ms ? hrs(r.ms) : '—', s: r => r.ms, csv: r => nf(r.ms / 3600e3, 1) },
    { k: 'ds', h: L('tDiesel'), num: 1, html: r => lit(r.diesel), s: r => r.diesel, csv: r => r.diesel },
    { k: 'ab', h: 'AdBlue', num: 1, html: r => lit(r.adblue), s: r => r.adblue, csv: r => r.adblue },
  ], bs.slice().reverse(), { name: L('tblPeriods'),
    foot: [L('total'), km(B.km), km(B.loaded), km(B.empty), km(B.other), pctBar(B.loaded, B.loaded + B.empty), B.shifts, hrs(B.ms), lit(B.diesel), lit(B.adblue)] });
  html += `<p class="note">${L('notePeriods')}</p>`;
  $('view').innerHTML = html;
  drawChart(bs);
}

/* ---------- график: составные столбцы гружёный/пустой/прочий ---------- */
function drawChart(bs) {
  const box = $('chart'), svg = $('chartSvg'); if (!svg) return;
  const W = box.clientWidth - 24, H = 220, LP = 48, Rr = 8, T = 8, Bm = 24, pw = W - LP - Rr, ph = H - T - Bm;
  const max = Math.max(1, ...bs.map(b => b.km));
  const step = niceStep(max / 4), top = Math.ceil(max / step) * step;
  const y = v => T + ph - v / top * ph, n = bs.length, slot = pw / Math.max(n, 1), bw = Math.max(3, Math.min(40, slot * 0.62));
  let g = '';
  for (let v = 0; v <= top + 1e-6; v += step) g += `<line x1="${LP}" x2="${W - Rr}" y1="${y(v)}" y2="${y(v)}" stroke="#334155" stroke-width="1"${v ? ' stroke-dasharray="2 4"' : ''}/><text x="${LP - 6}" y="${y(v) + 4}" text-anchor="end">${nf(v)}</text>`;
  const every = Math.ceil(n / Math.max(1, Math.floor(pw / 46)));
  bs.forEach((b, i) => {
    const x = LP + i * slot + (slot - bw) / 2;
    const segs = [['loaded', 'var(--s-loaded)'], ['empty', 'var(--s-empty)'], ['other', 'var(--s-other)']].filter(([k]) => b[k] > 0.5);
    let base = 0;
    segs.forEach(([k, col], j) => {
      const y1 = y(base), y2 = y(base + b[k]), gap = j ? 2 : 0, h = Math.max(0, y1 - y2 - gap);
      if (h > 0) g += j === segs.length - 1 ? `<path d="${roundTop(x, y2, bw, h, Math.min(4, bw / 2, h))}" fill="${col}"/>` : `<rect x="${x}" y="${y2 + 0}" width="${bw}" height="${h}" fill="${col}"/>`;
      base += b[k];
    });
    if (i % every === 0) g += `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${bucketLabel(b.d, S.gran === 'month' ? 'monthShort' : S.gran)}</text>`;
    g += `<rect class="hit" data-i="${i}" x="${LP + i * slot}" y="${T}" width="${slot}" height="${ph}" fill="transparent"/>`;
  });
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('height', H); svg.innerHTML = g;
  const tip = $('tip');
  svg.onmousemove = e => {
    const r = e.target.closest('.hit'); if (!r) { tip.hidden = true; return; }
    const b = bs[+r.dataset.i];
    svg.querySelectorAll('.hit').forEach(h => h.setAttribute('fill', h === r ? 'rgb(148 163 184 / .08)' : 'transparent'));
    tip.innerHTML = `<b>${bucketLabel(b.d, S.gran, true)}</b><div><span>${L('tMileage')}</span><span>${km(b.km)}</span></div>` +
      `<div><span><i style="background:var(--s-loaded)"></i>${L('tLoaded')}</span><span>${km(b.loaded)}</span></div>` +
      `<div><span><i style="background:var(--s-empty)"></i>${L('tEmpty')}</span><span>${km(b.empty)}</span></div>` +
      (b.other ? `<div><span><i style="background:var(--s-other)"></i>${L('colOther')}</span><span>${km(b.other)}</span></div>` : '') +
      `<div><span>${L('colShifts')}</span><span>${b.shifts}</span></div>` + (b.diesel ? `<div><span>${L('tDiesel')}</span><span>${lit(b.diesel)}</span></div>` : '');
    tip.hidden = false;
    const bx = box.getBoundingClientRect(), tx = e.clientX - bx.left + 14;
    tip.style.left = Math.min(tx, bx.width - tip.offsetWidth - 8) + 'px'; tip.style.top = '30px';
  };
  svg.onmouseleave = () => { tip.hidden = true; svg.querySelectorAll('.hit').forEach(h => h.setAttribute('fill', 'transparent')); };
}
function roundTop(x, y, w, h, r) { return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`; }
function niceStep(v) { const p = 10 ** Math.floor(Math.log10(v || 1)), m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; }

/* ---------- Смены ---------- */
function viewShifts(gs) {
  const rows = pShifts(gs);
  const T = rows.reduce((t, s) => { t.km += s.km; t.loaded += s.loaded; t.empty += s.empty; t.ms += s.ms || 0; return t; }, { km: 0, loaded: 0, empty: 0, ms: 0 });
  const cols = [...carCol(),
    { k: 'st', h: L('type_start'), nw: 1, html: r => `${timeCell(r.start)}<small>${wd(r.start.ts)} · ${esc(r.start.place) || coordTxt(r.start) || ''}</small>`, s: r => +r.start.ts, csv: r => dt(r.start.ts) },
    { k: 'en', h: L('type_end'), nw: 1, html: r => r.end ? `${timeCell(r.end)}<small>${esc(r.end.place) || coordTxt(r.end)}</small>` : r.open ? `<span class="pill on">● ${L('running')}</span>` : `<span class="warn">${L('noEndMark')}</span>`, s: r => r.end ? +r.end.ts : 9e15, csv: r => r.end ? dt(r.end.ts) : L(r.open ? 'running' : 'noMark') },
    { k: 'du', h: L('colDur'), num: 1, html: r => { const d = dur(r.ms); return r.ms > 15 * 3600e3 ? `<span class="bad" title="${L('over15')}">${d}</span>` : r.ms > 13 * 3600e3 ? `<span class="warn" title="${L('over13')}">${d}</span>` : d; }, s: r => r.ms || 0 },
    { k: 'o1', h: L('colOdo1'), num: 1, html: r => nf(r.start.odo), s: r => r.start.odo },
    { k: 'o2', h: L('colOdo2'), num: 1, html: r => r.end ? nf(r.end.odo) : `<span class="muted">${nf(r.maxOdo)}</span>`, s: r => r.end ? r.end.odo : r.maxOdo },
    { k: 'km', h: L('tMileage'), num: 1, html: r => `<b>${km(r.km)}</b>`, s: r => r.km, csv: r => Math.round(r.km) },
    { k: 'ld', h: L('tLoaded'), num: 1, html: r => r.loaded ? km(r.loaded) : '—', s: r => r.loaded, csv: r => Math.round(r.loaded) },
    { k: 'em', h: L('tEmpty'), num: 1, html: r => r.empty ? km(r.empty) : '—', s: r => r.empty, csv: r => Math.round(r.empty) },
    { k: 'lu', h: L('colLU'), num: 1, html: r => `${r.loads} / ${r.unloads}`, s: r => r.loads + r.unloads },
    { k: 'ds', h: L('tDiesel'), num: 1, html: r => lit(r.diesel), s: r => r.diesel, csv: r => r.diesel },
  ];
  const foot = [...(S.sel === ALL ? [L('total')] : []), S.sel === ALL ? L('shiftsN', { n: rows.length }) : `${L('total')}: ${L('shiftsN', { n: rows.length })}`, '', hrs(T.ms), '', '', km(T.km), km(T.loaded), km(T.empty), '', ''];
  $('view').innerHTML = `<div class="bar"><h2>${L('shiftsFor', { p: periodText() })}</h2>${csvBtn('shifts')}</div>` +
    table('shifts', cols, rows, { name: L('tblShifts'), sort: { k: 'st', asc: false }, foot }) +
    `<p class="note">${L('noteShifts')}</p>`;
}

/* ---------- Гружёный / пустой пробег ---------- */
function viewLegs(gs) {
  const rows = pLegs(gs);
  const t = { loaded: 0, empty: 0, nl: 0, ne: 0 };
  rows.forEach(l => { t[l.kind] += Math.max(0, l.km); l.kind === 'loaded' ? t.nl++ : t.ne++; });
  const pt = (e, open, g) => e ? `<span class="nw">${evCell(e)} · ${timeCell(e)}</span><small>${esc(e.place) || L('placeUnknown')}</small><small>${mapLink(e)} · ${nf(e.odo)} ${L('u_km')}</small>`
    : `<span class="muted">${open ? L(g === 'loaded' ? 'enRoute' : 'waitingLoad') : ''}</span>`;
  const cols = [
    { k: 'kind', h: L('tMileage'), nw: 1, html: r => `<span class="tag ${r.kind}"><i style="background:var(--s-${r.kind})"></i>${L(r.kind === 'loaded' ? 'tLoaded' : 'tEmpty')}</span>${r.open ? `<small>${L('current')}</small>` : ''}`, s: r => r.kind, csv: r => L(r.kind === 'loaded' ? 'tLoaded' : 'tEmpty') + (r.open ? ` (${L('current')})` : '') },
    ...carCol(),
    { k: 'a', h: L('colFrom'), html: r => pt(r.a), s: r => +r.a.ts, csv: r => `${TYPES[r.a.type].label} ${dt(r.a.ts)} ${r.a.place} ${coordTxt(r.a)} ${L('odometer')} ${r.a.odo}` },
    { k: 'b', h: L('colTo'), html: r => pt(r.b, r.open, r.kind), s: r => r.b ? +r.b.ts : 9e15, csv: r => r.b ? `${TYPES[r.b.type].label} ${dt(r.b.ts)} ${r.b.place} ${coordTxt(r.b)} ${L('odometer')} ${r.b.odo}` : (r.open ? L('current') : '') },
    { k: 'km', h: L('colKmOdo'), num: 1, html: r => r.km < 0 ? `<span class="bad" title="${L('odoDecr')}">⚠ ${nf(r.km)}</span>` : `<b>${km(r.km)}</b>${r.open ? `<small>${L('asOfNow')}</small>` : ''}`, s: r => r.km, csv: r => Math.round(r.km) },
    { k: 'air', h: L('colAir'), num: 1, html: r => r.air == null ? '—' : km(r.air) + (r.air > 20 && r.km > 0 ? `<small>×${nf(r.km / r.air, 2)}</small>` : ''), s: r => r.air || 0, csv: r => r.air == null ? '' : Math.round(r.air) },
    { k: 'ms', h: L('colTime'), num: 1, html: r => r.ms == null ? '—' : dur(r.ms), s: r => r.ms || 0 },
    { k: 'ctr', h: L('colCountries'), nw: 1, html: r => countriesTxt(r.route, true), s: r => r.route ? r.route.km : 0, csv: r => countriesTxt(r.route, false) },
  ];
  rows.forEach(l => { l.route = legRoute(S.byPlate.get(l.plate), l.a, l.b); });
  $('view').innerHTML =
    `<div class="tiles"><div class="tile"><span><i style="background:var(--s-loaded)"></i>${L('loadedMileage')}</span><b>${km(t.loaded)}</b><small>${L('legsN', { n: t.nl })} · ${L('avg', { k: t.nl ? km(t.loaded / t.nl) : '—' })}</small></div>` +
    `<div class="tile"><span><i style="background:var(--s-empty)"></i>${L('emptyMileage')}</span><b>${km(t.empty)}</b><small>${L('legsN', { n: t.ne })} · ${L('avg', { k: t.ne ? km(t.empty / t.ne) : '—' })}</small></div>` +
    `<div class="tile"><span>${L('shareLoaded')}</span><b>${pct(t.loaded, t.loaded + t.empty) ?? '—'}%</b><small>${L('emptyPct', { p: pct(t.empty, t.loaded + t.empty) ?? '—' })}</small></div></div>` +
    `<div class="bar"><h2>${L('legsFor', { p: periodText() })}</h2>${csvBtn('legs')}</div>` + routesHint() +
    table('legs', cols, rows, { name: L('tblLegs'), sort: { k: 'a', asc: false } }) +
    `<p class="note">${L('noteLegs')}</p>`;
}

/* ---------- Заправки ---------- */
function viewFuel(gs) {
  const rows = pEvents(gs, ['fuel']).map(e => {
    const g = S.byPlate.get(e.plate), prev = g.events.filter(x => x.type === 'fuel' && x.ts < e.ts).pop();
    return Object.assign(Object.create(e), { e, since: prev ? e.odo - prev.odo : null });
  });
  const T = rows.reduce((t, r) => { t.d += r.e.liters; t.a += r.e.adblue; return t; }, { d: 0, a: 0 });
  const photos = e => e.photos.length ? e.photos.map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener">📷${i + 1}</a>`).join(' ') : e.photoWarn ? `<span class="warn" title="${L('photosWaitTitle')}">⚠</span>` : '—';
  const cols = [
    { k: 't', h: L('colDateTime'), nw: 1, html: r => timeCell(r.e), s: r => +r.e.ts, csv: r => dt(r.e.ts) },
    ...carCol(),
    { k: 'pl', h: L('colPlace'), html: r => esc(r.e.place) || '<span class="muted">—</span>', s: r => r.e.place },
    { k: 'gps', h: L('colCoords'), nw: 1, html: r => mapLink(r.e), s: r => r.e.lat || 0, csv: r => coordTxt(r.e) },
    { k: 'odo', h: L('colOdo'), num: 1, html: r => nf(r.e.odo), s: r => r.e.odo },
    { k: 'd', h: L('tDiesel'), num: 1, html: r => lit(r.e.liters), s: r => r.e.liters, csv: r => r.e.liters || '' },
    { k: 'a', h: 'AdBlue', num: 1, html: r => lit(r.e.adblue), s: r => r.e.adblue, csv: r => r.e.adblue || '' },
    { k: 'since', h: L('colSince'), num: 1, html: r => r.since == null ? '<span class="muted">—</span>' : km(r.since), s: r => r.since || 0, csv: r => r.since ?? '' },
    { k: 'l100', h: L('colL100approx'), num: 1, html: r => r.since > 200 && r.e.liters ? nf(r.e.liters / r.since * 100, 1) : '—', s: r => r.since > 200 ? r.e.liters / r.since : 0 },
    { k: 'ph', h: L('colReceipts'), nw: 1, html: r => photos(r.e), s: r => r.e.photos.length, csv: r => r.e.photos.join(' ') },
  ];
  // для carCol нужны plate/driver на верхнем уровне строки
  rows.forEach(r => { r.plate = r.e.plate; r.driver = r.e.driver; });
  const foot = [L('total'), ...(S.sel === ALL ? [''] : []), L('fuelsN', { n: rows.length }), '', '', lit(T.d), lit(T.a), '', '', ''];
  $('view').innerHTML = `<div class="bar"><h2>${L('fuelFor', { p: periodText() })}</h2>${csvBtn('fuel')}</div>` +
    table('fuel', cols, rows, { name: L('tblFuel'), sort: { k: 't', asc: false }, foot }) +
    `<p class="note">${L('noteFuel')}</p>`;
}

/* ---------- Себестоимость ----------
   Расходы машины приходят из листа «Расходы машин» (скрипт v25+, только для машин из лицензии):
   fix — постоянные в месяц, pay — з/п водителя за день, dp/ap — цена дизеля/AdBlue за л,
   dn — норма дизеля л/100 км, an — AdBlue в % от дизеля, cur — валюта.
   Постоянные — на календарные дни периода (в месяц × 12 / 365 за день), з/п — за дни, в которые начиналась смена,
   топливо — по норме от пробега (без нормы — по заправкам), а рядом в скобках — по фактическим заправкам за период. */
/* Переправы из заданий: задание относится к отрезку, в который попала первая отметка водителя по его точкам
   (так одно задание не считается дважды в соседних рейсах или днях). Стоимость в другой валюте, чем у машины, не складываем. */
function crossOf(g, from, to, cur) {
  const r = { sum: 0, any: false, other: 0 };
  if (!S.taskEv) return r;
  const firstTs = new Map();
  g.events.forEach(e => { const k = S.taskEv.get(e.id); if (k && k.x.p === g.car.plate && (!firstTs.has(k.x) || e.ts < firstTs.get(k.x))) firstTs.set(k.x, e.ts); });
  firstTs.forEach((ts, x) => {
    if (ts < from || ts >= to || x.st === 'cancelled') return;
    (x.x || []).forEach(c => {
      if (c.p === '' || c.p == null) return;
      if (c.cur && c.cur !== cur) { r.other++; return; }
      r.sum += Number(c.p); r.any = true;
    });
  });
  return r;
}
const crossCell = (r, cur) => r.crossR && r.crossR.other ? `${money(r.cross, cur)}<small class="warn">${L('crossOtherCur', { n: r.crossR.other })}</small>` : money(r.cross, cur);
function costOf(g, from, to) {
  const c = g.car.cost || {}, has = k => typeof c[k] === 'number';
  const sh = g.shifts.filter(s => s.start.ts >= from && s.start.ts < to);
  const fu = g.events.filter(e => e.type === 'fuel' && e.ts >= from && e.ts < to);
  const end = Math.min(+to, Date.now()), days = end > +from ? Math.ceil((end - from) / DAY - 1e-9) : 0;
  const r = { plate: g.car.plate, driver: g.car.driver, cur: c.cur || 'EUR', set: !!g.car.cost, km: 0, days, work: new Set(sh.map(s => dkey(s.start.ts))).size,
    factD: 0, factA: 0, missing: [] };
  sh.forEach(s => { r.km += s.km; });
  fu.forEach(e => { r.factD += e.liters; r.factA += e.adblue; });
  r.dNorm = has('dn'); r.dL = r.dNorm ? r.km * c.dn / 100 : r.factD;
  r.aNorm = has('an'); r.aL = r.aNorm ? r.dL * c.an / 100 : r.factA;
  r.fixed = has('fix') ? c.fix * 12 / 365 * days : null;
  r.pay = has('pay') ? c.pay * r.work : null;
  r.diesel = has('dp') ? r.dL * c.dp : null;
  r.adblue = has('ap') ? r.aL * c.ap : null;
  r.tollR = tollOf(g, from, to);
  r.toll = r.tollR.any ? r.tollR.sum : null;
  r.crossR = crossOf(g, from, to, r.cur); r.cross = r.crossR.any ? r.crossR.sum : null;
  r.factDiesel = has('dp') ? r.factD * c.dp : null;     // свой подсчёт по заправкам — показываем в скобках
  r.factAdblue = has('ap') ? r.factA * c.ap : null;
  [['fixed', 'cFix'], ['pay', 'cPay'], ['diesel', 'cDiesel'], ['adblue', 'cAdblue']].forEach(([k, n]) => { if (r[k] == null) r.missing.push(L(n)); });
  r.total = ['fixed', 'pay', 'diesel', 'adblue', 'toll', 'cross'].reduce((t, k) => t + (r[k] || 0), 0);
  r.perKm = r.km > 0 ? r.total / r.km : null;
  return r;
}
const money = (n, cur) => {
  if (n == null || isNaN(n)) return '—';
  try { return new Intl.NumberFormat(LOC(), { style: 'currency', currency: cur || 'EUR', maximumFractionDigits: 0 }).format(n); }
  catch { return nf(n) + ' ' + esc(cur || ''); }
};
const moneyKm = (n, cur) => n == null ? '—' : (() => { try { return new Intl.NumberFormat(LOC(), { style: 'currency', currency: cur || 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n); } catch { return nf(n, 2) + ' ' + esc(cur || ''); } })();
function sumCost(rows) {
  const curs = new Set(rows.map(r => r.cur)), t = { cur: rows[0] ? rows[0].cur : 'EUR', mixed: curs.size > 1, km: 0, total: 0 };
  ['fixed', 'pay', 'diesel', 'adblue', 'toll', 'cross', 'factDiesel', 'factAdblue'].forEach(k => { t[k] = rows.some(r => r[k] != null) ? rows.reduce((a, r) => a + (r[k] || 0), 0) : null; });
  t.dL = 0; t.factD = 0; t.dNorm = rows.some(r => r.dNorm); t.aNorm = rows.some(r => r.aNorm);
  rows.forEach(r => { t.km += r.km; t.total += r.total; t.dL += r.dL; t.factD += r.factD; });
  t.tollApprox = rows.some(r => r.tollR.approx); t.tollMissing = rows.reduce((a, r) => a + r.tollR.missing, 0);
  t.perKm = t.km > 0 ? t.total / t.km : null;
  return t;
}
function tollCell(t, cur, brief) {
  if (!t.any && !t.missing) return '<span class="muted">—</span>';
  const parts = Object.entries(t.by).filter(([, v]) => v >= 0.5).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${esc(k)} ${money(v, cur)}`);
  if (parts.length > 3) parts.splice(3, parts.length, '…');
  return `${t.any ? (t.approx ? '≈ ' : '') + money(t.sum, cur) : '—'}` +
    (parts.length && !brief ? `<small>${parts.join(' · ')}</small>` : '') +
    (t.missing ? `<small class="muted">${L('routesPending', { n: t.missing })}</small>` : '') +
    (t.unknown.size ? `<small class="warn">${L('tollNoRate', { c: [...t.unknown].join(', ') })}</small>` : '');
}
function viewCost(gs) {
  const anySet = gs.some(g => g.car.cost);
  let html = '';
  if (!anySet) html += `<div class="hintbox">${L('costNone')}</div>`;
  const one = S.sel !== ALL;
  let rows, first;
  if (one) {
    const g = gs[0]; if (!g) { $('view').innerHTML = html; return; }
    const keyOf = S.gran === 'month' ? monthStart : S.gran === 'week' ? weekStart : startOfDay;
    const next = S.gran === 'month' ? d => new Date(d.getFullYear(), d.getMonth() + 1, 1) : S.gran === 'week' ? d => addDays(d, 7) : d => addDays(d, 1);
    rows = [];
    for (let d = keyOf(S.from); d < Math.min(S.to, Date.now() + 1); d = next(d)) {
      const a = d < S.from ? S.from : d, b = next(d) > S.to ? S.to : next(d);
      rows.push(Object.assign(costOf(g, a, b), { d }));
    }
    rows.reverse();
    first = { k: 'd', h: L(S.gran === 'day' ? 'gDay' : S.gran === 'week' ? 'weekMS' : 'gMonth'), nw: 1, html: r => bucketLabel(r.d, S.gran, true), s: r => +r.d };
  } else {
    rows = gs.map(g => costOf(g, S.from, S.to));
    first = { k: 'car', h: L('colCarDriver'), nw: 1, html: r => `<b>${esc(r.plate)}</b><small>${esc(r.driver)}</small>${r.set ? '' : `<small class="warn">${L('costNotSet')}</small>`}`, s: r => r.plate, csv: r => r.plate + ' (' + r.driver + ')' };
  }
  const T = sumCost(rows), cur = r => r.cur;
  const lsub = (l, norm, fact) => `${lit(Math.round(l * 10) / 10)}<small>${L(norm ? 'byNorm' : 'byFuel')}${norm ? ` (${L('factShort')} ${lit(Math.round(fact))})` : ''}</small>`;
  const msub = (v, norm, fact, c) => `${money(v, c)}${norm && fact != null ? `<small>(${L('factShort')} ${money(fact, c)})</small>` : ''}`;
  const cols = [first,
    { k: 'km', h: L('tMileage'), num: 1, html: r => r.km ? km(r.km) : '—', s: r => r.km, csv: r => Math.round(r.km) },
    { k: 'wd', h: L('colWorkDays'), num: 1, html: r => r.work || '—', s: r => r.work },
    { k: 'fx', h: L('cFix'), num: 1, html: r => money(r.fixed, cur(r)), s: r => r.fixed || 0, csv: r => r.fixed == null ? '' : Math.round(r.fixed) },
    { k: 'pay', h: L('cPay'), num: 1, html: r => money(r.pay, cur(r)), s: r => r.pay || 0, csv: r => r.pay == null ? '' : Math.round(r.pay) },
    { k: 'dl', h: L('tDiesel') + ', ' + L('u_l'), num: 1, html: r => r.dL || r.factD ? lsub(r.dL, r.dNorm, r.factD) : '—', s: r => r.dL, csv: r => Math.round(r.dL) },
    { k: 'ds', h: L('cDiesel'), num: 1, html: r => msub(r.diesel, r.dNorm, r.factDiesel, cur(r)), s: r => r.diesel || 0, csv: r => r.diesel == null ? '' : Math.round(r.diesel) },
    { k: 'ab', h: L('cAdblue'), num: 1, html: r => msub(r.adblue, r.aNorm, r.factAdblue, cur(r)), s: r => r.adblue || 0, csv: r => r.adblue == null ? '' : Math.round(r.adblue) },
    { k: 'mt', h: L('cToll'), num: 1, html: r => tollCell(r.tollR, cur(r), !one), s: r => r.toll || 0, csv: r => r.toll == null ? '' : Math.round(r.toll) },
    { k: 'cx', h: L('cCross'), num: 1, html: r => crossCell(r, cur(r)), s: r => r.cross || 0, csv: r => r.cross == null ? '' : Math.round(r.cross) },
    { k: 'tot', h: L('cTotal'), num: 1, html: r => `<b>${money(r.total, cur(r))}</b>${r.missing.length && r.set ? `<small class="warn">${L('costMissing', { m: r.missing.join(', ') })}</small>` : ''}`, s: r => r.total, csv: r => Math.round(r.total) },
    { k: 'pk', h: L('cPerKm'), num: 1, html: r => moneyKm(r.perKm, cur(r)), s: r => r.perKm || 0, csv: r => r.perKm == null ? '' : r.perKm.toFixed(2) },
  ];
  const tm = n => T.mixed ? '—' : money(n, T.cur);
  const tmf = (n, norm, f) => T.mixed ? '—' : msub(n, norm, f, T.cur);
  const foot = [L('total'), km(T.km), '', tm(T.fixed), tm(T.pay), T.dL || T.factD ? lsub(T.dL, T.dNorm, T.factD) : '', tmf(T.diesel, T.dNorm, T.factDiesel), tmf(T.adblue, T.aNorm, T.factAdblue),
    T.toll == null ? '—' : (T.tollApprox ? '≈ ' : '') + tm(T.toll), T.cross == null ? '—' : tm(T.cross), `<b>${tm(T.total)}</b>`, T.mixed ? '—' : moneyKm(T.perKm, T.cur)];
  html += `<div class="bar"><h2>${L('costFor', { p: periodText() })}</h2>` +
    (one ? `<div class="seg" id="gran"><button data-g="day" class="${S.gran === 'day' ? 'on' : ''}">${L('gDay')}</button><button data-g="week" class="${S.gran === 'week' ? 'on' : ''}">${L('gWeek')}</button><button data-g="month" class="${S.gran === 'month' ? 'on' : ''}">${L('gMonth')}</button></div>` : '') +
    `${csvBtn('cost')}</div>` +
    table('cost', cols, rows, { name: L('tblCost'), click: one ? null : r => selectCar(r.plate), sort: one ? null : { k: 'tot', asc: false }, foot }) +
    routesHint() + `<p class="note">${L('noteCost')} ${L('noteToll', { d: TOLLS && TOLLS.updated ? TOLLS.updated.split('-').reverse().join('.') : '—' })}</p>`;
  $('view').innerHTML = html;
}

/* ---------- Рейсы и круги ----------
   Рейс — от разгрузки до следующей разгрузки той же машины (пустой подгон + гружёный путь).
   Круг — несколько рейсов подряд: вручную (диспетчер отметил рейсы, лист «Круги») или автоматически —
   круг закрывается разгрузкой в стране, заданной у машины («Круг закрывается разгрузкой в стране»). */
function tripsOf(g) {
  const un = g.events.filter(e => e.type === 'unload'), trips = [];
  for (let i = 1; i <= un.length; i++) {
    const a = un[i - 1], b = un[i] || null, end = b ? b.ts : new Date(Math.min(Date.now(), S.range ? +S.range[1] : Date.now()));
    const mid = g.events.filter(e => e.ts > a.ts && e.ts < end);
    const loads = mid.filter(e => e.type === 'load');
    const firstLoad = loads[0];
    const kmTo = (b ? b.odo : g.lastOdo) - a.odo;
    trips.push({ g, plate: g.car.plate, driver: a.driver, a, b, open: !b, loads, end,
      km: Math.max(0, kmTo), empty: firstLoad ? Math.max(0, firstLoad.odo - a.odo) : Math.max(0, kmTo), ms: end - a.ts });
  }
  return trips;
}
/** Страна точки: из маршрута, который в неё пришёл (или из неё ушёл). */
function countryAt(g, e) {
  if (!e) return '';
  return S.rEnd.get(e.id) || S.rStart.get(e.id) || '';
}
function costSpan(g, from, to, km) {
  const c = g.car.cost || {}, has = k => typeof c[k] === 'number', r = { km, cur: c.cur || 'EUR' };
  const ms = to - from;
  r.fixed = has('fix') ? c.fix * 12 / 365 * ms / DAY : null;
  // з/п: каждая смена — один день; смена, попавшая в рейс частично, делится по времени
  let days = 0;
  g.shifts.forEach(sh => { const s1 = +sh.start.ts, s2 = sh.end ? +sh.end.ts : (sh.open ? Date.now() : s1); if (s2 <= s1) return;
    const ov = Math.min(s2, +to) - Math.max(s1, +from); if (ov > 0) days += ov / (s2 - s1); });
  r.days = days;
  r.pay = has('pay') ? c.pay * days : null;
  const fu = g.events.filter(e => e.type === 'fuel' && e.ts >= from && e.ts < to);
  r.factD = fu.reduce((a, e) => a + e.liters, 0); r.factA = fu.reduce((a, e) => a + e.adblue, 0);
  r.dL = has('dn') ? km * c.dn / 100 : r.factD; r.aL = has('an') ? r.dL * c.an / 100 : r.factA;
  r.fuel = has('dp') ? r.dL * c.dp + (has('ap') ? r.aL * c.ap : 0) : null;
  r.tollR = tollOf(g, from, to); r.toll = r.tollR.any ? r.tollR.sum : null;
  r.crossR = crossOf(g, from, to, r.cur); r.cross = r.crossR.any ? r.crossR.sum : null;
  r.total = ['fixed', 'pay', 'fuel', 'toll', 'cross'].reduce((t, k) => t + (r[k] || 0), 0);
  r.perKm = km > 0 ? r.total / km : null;
  return r;
}
function tripRows(gs) {
  const rows = [];
  gs.forEach(g => {
    const trips = tripsOf(g), manual = (S.rounds || []).filter(x => x.p === g.car.plate), home = (g.car.cost || {}).home;
    let i = 0;
    while (i < trips.length) {
      const t = trips[i];
      const m = manual.find(x => x.a === t.a.id);
      let j = -1, how = '';
      if (m) { j = trips.findIndex(x => x.b && x.b.id === m.b); how = 'manual'; }
      if (j < i && home && !t.open && countryAt(g, t.b) !== home) {          // авто-круг до разгрузки в домашней стране
        for (let k = i; k < trips.length && !trips[k].open; k++) if (countryAt(g, trips[k].b) === home) { j = k; how = 'home'; break; }
      }
      const part = j > i ? trips.slice(i, j + 1) : [t];
      const first = part[0], last = part[part.length - 1];
      const row = { g, plate: g.car.plate, driver: first.driver, trips: part, a: first.a, b: last.b, open: last.open, end: last.end, how: part.length > 1 ? how : '',
        km: part.reduce((s, x) => s + x.km, 0), empty: part.reduce((s, x) => s + x.empty, 0), ms: last.end - first.a.ts, key: g.car.plate + '|' + first.a.id };
      row.cost = costSpan(g, first.a.ts, last.end, row.km);
      if (inP(last.end) || (last.open && S.to > Date.now())) rows.push(row);
      i += part.length;
    }
  });
  return rows;
}
const placeOf = e => esc(e.place) || (e.lat != null ? `${e.lat.toFixed(2)}, ${e.lon.toFixed(2)}` : L('placeUnknown'));
function tripRoute(r) {
  const pts = [`<span class="ev"><i style="background:var(--unload)"></i>${placeOf(r.a)}</span> <small class="inl">${dt(r.a.ts)}</small>`];
  r.trips.forEach(t => {
    t.loads.forEach(l => pts.push(`<span class="ev"><i style="background:var(--load)"></i>${placeOf(l)}</span>${taskTag(l)}`));
    if (t.b) pts.push(`<span class="ev"><i style="background:var(--unload)"></i>${placeOf(t.b)}</span>${taskTag(t.b)} <small class="inl">${dt(t.b.ts)}</small>`);
  });
  if (r.open) pts.push(`<span class="muted">${L('enRouteNow')}</span>`);
  const tag = r.trips.length > 1 ? `<span class="tag round">${L('roundN', { n: r.trips.length })}${r.how === 'home' ? ' · ' + L('roundAuto') : ''}</span> ` +
    (r.how === 'manual' ? `<button class="lnk" data-unround="${esc(r.key)}">${L('roundSplit')}</button>` : '') : '';
  return `${tag}<div class="route">${pts.join(' → ')}</div>`;
}
function viewTrips(gs) {
  S.tripSel = S.tripSel || new Set();
  const rows = tripRows(gs), cur = r => r.cost.cur;
  TRIPROWS = new Map(rows.map(r => [r.key, r]));
  const T = rows.reduce((t, r) => { t.km += r.km; t.empty += r.empty; ['fixed', 'pay', 'fuel', 'toll', 'cross', 'total'].forEach(k => { t[k] += r.cost[k] || 0; }); return t; },
    { km: 0, empty: 0, fixed: 0, pay: 0, fuel: 0, toll: 0, cross: 0, total: 0 });
  const cr = rows[0] ? cur(rows[0]) : 'EUR';
  const cols = [
    { k: 'sel', h: '', html: r => r.trips.length === 1 && !r.open ? `<input type="checkbox" data-trip="${esc(r.key)}"${S.tripSel.has(r.key) ? ' checked' : ''}>` : '', csv: () => '' },
    ...carCol(),
    { k: 'rt', h: L('colTrip'), html: tripRoute, s: r => +r.a.ts, csv: r => r.trips.map(t => `${t.a.place} → ${t.loads.map(l => l.place).join(' → ')} → ${t.b ? t.b.place : ''}`).join(' | ') },
    { k: 'ord', h: L('tdOrder'), html: r => esc(tripOrders(r).join(', ')) || '<span class="muted">—</span>', s: r => tripOrders(r).join(','), csv: r => tripOrders(r).join(', ') },
    { k: 'km', h: L('tMileage'), num: 1, html: r => `${km(r.km)}<small>${L('emptyKm', { k: nf(r.empty) })}</small>`, s: r => r.km, csv: r => Math.round(r.km) },
    { k: 'ms', h: L('colTime'), num: 1, html: r => dur(r.ms), s: r => r.ms, csv: r => nf(r.ms / 3600e3, 1) },
    { k: 'fx', h: L('cFix'), num: 1, html: r => money(r.cost.fixed, cur(r)), s: r => r.cost.fixed || 0, csv: r => Math.round(r.cost.fixed || 0) },
    { k: 'pay', h: L('cPay'), num: 1, html: r => `${money(r.cost.pay, cur(r))}<small>${L('daysN', { n: nf(r.cost.days, 1) })}</small>`, s: r => r.cost.pay || 0, csv: r => Math.round(r.cost.pay || 0) },
    { k: 'fu', h: L('cFuel'), num: 1, html: r => money(r.cost.fuel, cur(r)), s: r => r.cost.fuel || 0, csv: r => Math.round(r.cost.fuel || 0) },
    { k: 'mt', h: L('cToll'), num: 1, html: r => tollCell(r.cost.tollR, cur(r), S.sel === ALL), s: r => r.cost.toll || 0, csv: r => Math.round(r.cost.toll || 0) },
    { k: 'cx', h: L('cCross'), num: 1, html: r => crossCell(r.cost, cur(r)), s: r => r.cost.cross || 0, csv: r => Math.round(r.cost.cross || 0) },
    { k: 'tot', h: L('cTotal'), num: 1, html: r => `<b>${money(r.cost.total, cur(r))}</b>`, s: r => r.cost.total, csv: r => Math.round(r.cost.total) },
    { k: 'pk', h: L('cPerKm'), num: 1, html: r => moneyKm(r.cost.perKm, cur(r)), s: r => r.cost.perKm || 0, csv: r => r.cost.perKm == null ? '' : r.cost.perKm.toFixed(2) },
  ];
  const foot = ['', ...(S.sel === ALL ? [''] : []), L('tripsN', { n: rows.length }), '', km(T.km), '', money(T.fixed, cr), money(T.pay, cr), money(T.fuel, cr), money(T.toll, cr), money(T.cross, cr), `<b>${money(T.total, cr)}</b>`, moneyKm(T.km ? T.total / T.km : null, cr)];
  $('view').innerHTML = `<div class="bar"><h2>${L('tripsFor', { p: periodText() })}</h2>` +
    `<button class="btn pri" id="mergeTrips"${S.tripSel.size > 1 ? '' : ' disabled'}>${L('roundMerge')}</button>${csvBtn('trips')}</div>` + routesHint() +
    table('trips', cols, rows, { name: L('tabTrips'), sort: { k: 'rt', asc: false }, foot, empty: L('noTrips') }) +
    `<p class="note">${L('noteTrips')}</p>`;
}
let TRIPROWS = new Map();
// номера заказов рейса: по загрузкам и разгрузкам, которые водитель привязал к заданию
function tripOrders(r) {
  const out = [];
  r.trips.forEach(t => [...t.loads, t.b].forEach(e => { const k = taskOf(e); if (k && k.x.no && !out.includes(k.x.no)) out.push(k.x.no); }));
  return out;
}
async function mergeTrips() {
  const sel = [...S.tripSel].map(k => TRIPROWS.get(k)).filter(Boolean).sort((a, b) => a.a.ts - b.a.ts);
  if (sel.length < 2) return;
  const plate = sel[0].plate;
  if (sel.some(r => r.plate !== plate)) { alertNote(L('roundOneCar')); return; }
  const all = tripsOf(sel[0].g), i0 = all.findIndex(t => t.a.id === sel[0].a.id), i1 = all.findIndex(t => t.a.id === sel[sel.length - 1].a.id);
  if (i1 - i0 + 1 !== sel.length) { alertNote(L('roundConsecutive')); return; }
  S.tripSel.clear();
  await saveRound('add', plate, sel[0].a.id, sel[sel.length - 1].b.id);
}
async function saveRound(op, plate, a, b) {
  if (S.demo) {
    S.rounds = (S.rounds || []).filter(x => !(x.p === plate && x.a === a && x.b === b));
    if (op === 'add') S.rounds.push({ p: plate, a, b });
  } else {
    try { const j = await api('round', { op, plate, a, b }); S.rounds = j.rounds || []; }
    catch (e) { alertNote(e.code === 'bad_action' ? L('routesOld') : e.message); return; }
  }
  render();
}
function alertNote(msg) { S.err = msg; renderTop(); setTimeout(() => { if (S.err === msg) { S.err = ''; renderTop(); } }, 6000); }

/* ---------- Задания водителям (скрипт v27+) ----------
   Диспетчер выбирает машину и задаёт точки загрузки/разгрузки (адрес, срок «с — до»), номер заказа, примечание.
   Задание сохраняется в листе «Задания»; приложение водителя забирает его при открытии и раз в 5 минут.
   Чтобы водитель узнал сразу, ссылку на задание можно отправить в WhatsApp или Telegram.
   Отметки загрузки/разгрузки водитель привязывает к точкам задания — у рейсов появляется номер заказа. */
const TASK_V = 27, TASK_LATE_H = 1;     // «не принято» — тревога, если водитель не принял задание за час
function setTasks(list) {
  S.tasks = (list || []).slice().sort((a, b) => (b.up || b.cr || '').localeCompare(a.up || a.cr || ''));
  S.taskEv = new Map();
  S.tasks.forEach(x => x.s.forEach((s, i) => { if (s.ev) S.taskEv.set(s.ev, { x, i }); }));
}
function upsertTask(x) { setTasks([x, ...(S.tasks || []).filter(y => y.id !== x.id)]); }
const taskOf = e => e && S.taskEv && S.taskEv.get(e.id);
const taskTag = e => { const k = taskOf(e); return k ? ` <span class="tag tk" title="${esc(L('tdOrder'))}">${k.x.no ? '№ ' + esc(k.x.no) : esc(L('tdTaskShort'))}</span>` : ''; };
const taskActive = x => x.st === 'new' || x.st === 'accepted';
const toLocalInput = iso => { if (!iso) return ''; const d = new Date(iso); return `${dkey(d)}T${tstr(d)}`; };
function stopWin(s) {
  const f = s.f ? new Date(s.f) : null, u = s.u ? new Date(s.u) : null;
  if (f && u) return dt(f) + ' – ' + (dkey(f) === dkey(u) ? tstr(u) : dt(u));
  return f ? L('tdFrom', { t: dt(f) }) : u ? L('tdUntil', { t: dt(u) }) : '';
}
const taskStTag = x => `<span class="tag st-${x.st}">${L('tSt_' + x.st)}</span>`;
const CROSS = { ferry: '⛴', train: '🚆', tunnel: '🚇', bridge: '🌉' };
const hasGeo = s => s.la !== '' && s.la != null && s.lo !== '' && s.lo != null;
const stopAddr = s => [[s.c, s.z].filter(Boolean).join(' '), s.a].filter(Boolean).join(', ');
const geoUrl = s => `https://maps.google.com/?q=${s.la},${s.lo}`;
const crossLine = (x, price) => `${CROSS[x.k]} ${L('cross_' + x.k)}${x.n ? ': ' + x.n : ''}${x.t ? ' (' + dt(new Date(x.t)) + ')' : ''}` +
  (price && x.p !== '' && x.p != null ? ' — ' + money(x.p, x.cur || 'EUR') : '');
function taskRoute(x, html) {
  const st = x.s.map(s => {
    const w = stopWin(s), lbl = TYPES[s.t].label;
    if (!html) return `${lbl}: ${stopAddr(s)}${hasGeo(s) ? ' [' + s.la + ', ' + s.lo + ']' : ''}${w ? ' (' + w + ')' : ''}${s.ev ? ' ✓ ' + dt(new Date(s.et)) : ''}`;
    return `<div class="tstop${s.ev ? ' done' : ''}"><span class="ev"><i style="background:${TYPES[s.t].color}"></i>${lbl}</span> ${esc(stopAddr(s))}` +
      (hasGeo(s) ? ` <a href="${geoUrl(s)}" target="_blank" rel="noopener" title="${s.la}, ${s.lo}">📍</a>` : '') +
      (w ? ` <small class="inl">${w}</small>` : '') + (s.ev ? ` <span class="ok" title="${esc(L('tdMarked'))}">✓ ${dt(new Date(s.et))}</span>` : '') + '</div>';
  });
  const xs = (x.x || []).map(c => html ? `<div class="tstop muted">${esc(crossLine(c, true))}</div>` : crossLine(c, true));
  return [...st, ...xs].join(html ? '' : '\n');
}
function viewTasks(gs) {
  const plates = new Set(gs.map(g => g.car.plate)), old = !S.demo && (S.scriptV || 0) < TASK_V;
  S.taskFilter = S.taskFilter || 'active';
  const rows = (S.tasks || []).filter(x => plates.has(x.p) && (S.taskFilter === 'all' || taskActive(x)))
    .map(x => ({ x, plate: x.p, driver: (S.byPlate.get(x.p) || { car: {} }).car.driver || '' }));
  const cols = [
    ...carCol(),
    { k: 'no', h: L('tdNo'), nw: 1, html: r => r.x.no ? `<b>${esc(r.x.no)}</b>` : '<span class="muted">—</span>', s: r => r.x.no, csv: r => r.x.no },
    { k: 'rt', h: L('tdRoute'), html: r => taskRoute(r.x, true) + (r.x.note ? `<small>📝 ${esc(r.x.note)}</small>` : ''), s: r => (r.x.s[0] || {}).f || '', csv: r => taskRoute(r.x, false) + (r.x.note ? '\n' + r.x.note : '') },
    { k: 'st', h: L('tdStatus'), nw: 1, html: r => taskStTag(r.x) + (r.x.ack ? `<small>${L('tdAckAt', { t: dt(new Date(r.x.ack)) })}</small>` : ''), s: r => r.x.st, csv: r => L('tSt_' + r.x.st) + (r.x.ack ? ' ' + dt(new Date(r.x.ack)) : '') },
    { k: 'up', h: L('tdSentCol'), nw: 1, html: r => dt(new Date(r.x.up || r.x.cr)), s: r => r.x.up || r.x.cr, csv: r => dt(new Date(r.x.up || r.x.cr)) },
    { k: 'act', h: '', nw: 1, html: r => taskActive(r.x) ? `<button class="lnk" data-tedit="${esc(r.x.id)}">${L('tdEdit')}</button> · <button class="lnk" data-tshare="${esc(r.x.id)}">${L('tdSend')}</button> · <button class="lnk" data-tdone="${esc(r.x.id)}">${L('tdDoneBtn')}</button> · <button class="lnk" data-tcancel="${esc(r.x.id)}">${L('tdCancel')}</button>` : '', csv: () => '' },
  ];
  const one = S.sel !== ALL ? S.sel : '';
  $('view').innerHTML = (old ? `<div class="hintbox">${L('tdOld', { v: TASK_V })}</div>` : '') +
    `<div class="bar"><h2>${L('tasksTitle')}</h2>` +
    `<div class="seg" id="taskFilter"><button data-f="active" class="${S.taskFilter === 'active' ? 'on' : ''}">${L('tdActive')}</button><button data-f="all" class="${S.taskFilter === 'all' ? 'on' : ''}">${L('tdAll')}</button></div>` +
    `<button class="btn pri" data-tnew="${esc(one)}"${old ? ' disabled' : ''}>${one ? L('tdNewFor', { p: esc(one) }) : L('tdNew')}</button>${csvBtn('tasks')}</div>` +
    table('tasks', cols, rows, { name: L('tabTasks'), sort: { k: 'up', asc: false }, empty: L('tdNone') }) +
    `<p class="note">${L('noteTasks')}</p>`;
}

/* окно задания */
let TD = null;      // { id, stops: [...] } — редактируемое задание
function stopRow(s, i) {
  const opt = k => `<option value="${k}"${s.t === k ? ' selected' : ''}>${TYPES[k].label}</option>`;
  return `<div class="stoprow" data-i="${i}"><span class="ev"><i style="background:${TYPES[s.t].color}"></i></span>` +
    `<select data-k="t">${opt('load')}${opt('unload')}</select>` +
    `<input data-k="c" class="cc" maxlength="2" placeholder="${esc(L('tdCountryPh'))}" title="${esc(L('tdCountry'))}" value="${esc(s.c || '')}">` +
    `<input data-k="z" class="zip" maxlength="12" placeholder="${esc(L('tdZipPh'))}" title="${esc(L('tdZip'))}" value="${esc(s.z || '')}">` +
    `<input data-k="a" maxlength="300" placeholder="${esc(L('tdAddrPh'))}" value="${esc(s.a)}">` +
    (s.ev ? `<span class="ok" title="${esc(L('tdMarked'))}">✓</span>` : `<button type="button" class="x" data-del="${i}" title="${esc(L('tdDelStop'))}">×</button>`) +
    `<span></span><input data-k="g" class="geo" placeholder="${esc(L('tdGeoPh'))}" title="${esc(L('tdGeo'))}" value="${hasGeo(s) ? s.la + ', ' + s.lo : ''}">` +
    `<div class="win"><label>${L('tdWinFrom')} <input type="datetime-local" data-k="f" value="${toLocalInput(s.f)}"></label>` +
    `<label>${L('tdWinTo')} <input type="datetime-local" data-k="u" value="${toLocalInput(s.u)}"></label></div></div>`;
}
// координаты: «52.52, 13.40», «52.52 13.40» или ссылка Google Maps (…@52.52,13.40… / ?q=52.52,13.40)
function parseGeo(v) {
  v = String(v || '').trim(); if (!v) return { la: '', lo: '' };
  const m = v.match(/(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)/);
  if (!m) return null;
  const la = +m[1], lo = +m[2];
  return Math.abs(la) <= 90 && Math.abs(lo) <= 180 ? { la, lo } : null;
}
function readStops() {
  let bad = 0;
  document.querySelectorAll('#tdStops .stoprow').forEach(r => {
    const s = TD.stops[+r.dataset.i]; r.querySelectorAll('[data-k]').forEach(el => { s[el.dataset.k] = el.value; });
    s.f = s.f ? new Date(s.f).toISOString() : ''; s.u = s.u ? new Date(s.u).toISOString() : '';
    s.c = (s.c || '').trim().toUpperCase(); s.z = (s.z || '').trim();
    const g = parseGeo(s.g); if (g) { s.la = g.la; s.lo = g.lo; } else bad++;
  });
  document.querySelectorAll('#tdCross .crossrow').forEach(r => {
    const x = TD.cross[+r.dataset.i]; r.querySelectorAll('[data-k]').forEach(el => { x[el.dataset.k] = el.value; });
    x.t = x.t ? new Date(x.t).toISOString() : ''; x.cur = (x.cur || '').trim().toUpperCase();
  });
  return bad;
}
function crossRow(x, i) {
  const opt = k => `<option value="${k}"${x.k === k ? ' selected' : ''}>${CROSS[k]} ${L('cross_' + k)}</option>`;
  return `<div class="crossrow" data-i="${i}"><select data-k="k">${Object.keys(CROSS).map(opt).join('')}</select>` +
    `<input data-k="n" maxlength="120" placeholder="${esc(L('tdCrossPh'))}" value="${esc(x.n || '')}">` +
    `<input type="datetime-local" data-k="t" title="${esc(L('tdCrossTime'))}" value="${toLocalInput(x.t)}">` +
    `<input type="number" data-k="p" min="0" step="0.01" placeholder="${esc(L('tdCrossPrice'))}" value="${x.p ?? ''}">` +
    `<input data-k="cur" class="cc" maxlength="3" placeholder="EUR" value="${esc(x.cur || '')}">` +
    `<button type="button" class="x" data-xdel="${i}" title="${esc(L('tdDelStop'))}">×</button></div>`;
}
function drawStops() { $('tdStops').innerHTML = TD.stops.map(stopRow).join(''); $('tdCross').innerHTML = TD.cross.map(crossRow).join(''); }
function openTaskDlg(plate, x) {
  const cars = S.cars.filter(c => c.active !== false && !c.ghost);
  TD = { id: x ? x.id : '', stops: x ? x.s.map(s => ({ ...s })) : [{ t: 'load', a: '', f: '', u: '' }, { t: 'unload', a: '', f: '', u: '' }],
    cross: x ? (x.x || []).map(c => ({ ...c })) : [] };
  $('tdTitle').textContent = x ? L('tdEditTitle', { n: x.no || '' }) : L('tdNewTitle');
  $('tdCar').innerHTML = cars.map(c => `<option value="${esc(c.plate)}">${esc(c.plate)}${c.driver ? ' · ' + esc(c.driver) : ''}</option>`).join('');
  $('tdCar').value = x ? x.p : plate || (cars[0] || {}).plate || '';
  $('tdCar').disabled = !!x;
  $('tdNo').value = x ? x.no : ''; $('tdNote').value = x ? x.note : ''; $('tdErr').textContent = '';
  $('tdEdit').hidden = false; $('tdShare').hidden = true; $('tdSave').disabled = false;
  drawStops(); $('taskDlg').showModal();
  setTimeout(() => (x ? $('tdNo') : $('tdStops').querySelector('[data-k="a"]')).focus(), 30);
}
function driverLink(x) {
  const u = new URL('../driver/', location.href); u.search = '';
  u.searchParams.set('task', x.id);
  const id = ((API || '').match(/\/macros\/s\/([\w-]+)\/exec/) || [])[1];
  if (id && API !== ((window.APP_CONFIG || {}).api || '')) u.searchParams.set('s', id);
  return u.href;
}
function shareText(x, withLink) {
  return [L('tdMsgHead', { n: x.no ? '№ ' + x.no : '', p: x.p }).replace(/\s+·/, ' ·').trim(),
    ...x.s.flatMap(s => [`${s.t === 'load' ? '⬆' : '⬇'} ${taskRoute({ s: [s] }, false).replace(/ \[[^\]]*\]/, '')}`, ...(hasGeo(s) ? ['   📍 ' + geoUrl(s)] : [])]),
    ...(x.x || []).map(c => crossLine(c, false)),
    ...(x.note ? ['📝 ' + x.note] : []),
    ...(withLink ? ['', L('tdMsgLink') + ' ' + driverLink(x)] : [])].join('\n');
}
function showShare(x) {
  const text = shareText(x, true);
  $('tdEdit').hidden = true; $('tdShare').hidden = false; $('tdText').value = text;
  $('tdWa').href = 'https://wa.me/?text=' + encodeURIComponent(text);
  $('tdTg').href = 'https://t.me/share/url?url=' + encodeURIComponent(driverLink(x)) + '&text=' + encodeURIComponent(shareText(x, false));
  $('tdTitle').textContent = L('tdSavedTitle', { n: x.no ? '№ ' + x.no : '', p: x.p });
  if (!$('taskDlg').open) $('taskDlg').showModal();
}
async function taskCall(op, data) {
  if (S.demo) {
    const now = new Date().toISOString(), old = (S.tasks || []).find(y => y.id === data.id);
    const x = op === 'save'
      ? { ...(old || { id: 'T' + Math.random().toString(36).slice(2, 11).toUpperCase(), cr: now, by: 'Kabina Dispo', ack: '' }), p: data.plate, no: data.no, note: data.note, x: data.cross,
          s: data.stops.map((s, i) => ({ ...s, ev: old && old.s[i] && old.s[i].t === s.t ? old.s[i].ev : '', et: old && old.s[i] && old.s[i].t === s.t ? old.s[i].et : '' })), st: 'new', ack: '', up: now }
      : { ...old, st: op === 'cancel' ? 'cancelled' : 'done', up: now };
    upsertTask(x); return x;
  }
  const j = await api('task', { op, ...data });
  upsertTask(j.task); return j.task;
}
async function saveTaskDlg() {
  if (readStops()) { $('tdErr').textContent = L('tdBadGeo'); return; }
  const stops = TD.stops.map(s => ({ t: s.t, a: s.a.trim(), c: s.c, z: s.z, la: s.la ?? '', lo: s.lo ?? '', f: s.f, u: s.u }));
  const cross = TD.cross.map(x => ({ k: x.k, n: (x.n || '').trim(), t: x.t, p: x.p === '' || x.p == null ? '' : +x.p, cur: x.cur }));
  if (!stops.length || stops.some(s => !s.a)) { $('tdErr').textContent = L('tdNeedAddr'); return; }
  if (stops.some(s => s.c && !/^[A-Z]{2}$/.test(s.c))) { $('tdErr').textContent = L('tdBadCountry'); return; }
  if (stops.some(s => s.f && s.u && s.u < s.f)) { $('tdErr').textContent = L('tdBadWin'); return; }
  $('tdSave').disabled = true; $('tdErr').textContent = '';
  try {
    const x = await taskCall('save', { id: TD.id, plate: $('tdCar').value, no: $('tdNo').value.trim(), note: $('tdNote').value.trim(), stops, cross });
    render(); showShare(x);
  } catch (e) { $('tdErr').textContent = e.code === 'bad_action' ? L('tdOld', { v: TASK_V }) : e.message; $('tdSave').disabled = false; }
}
function bindTasks() {
  $('tdStops').addEventListener('click', e => {
    const d = e.target.closest('[data-del]'); if (!d) return;
    readStops(); TD.stops.splice(+d.dataset.del, 1); drawStops();
  });
  $('tdStops').addEventListener('change', e => { if (e.target.dataset.k === 't') { readStops(); drawStops(); } });
  $('tdAddLoad').onclick = () => { readStops(); TD.stops.push({ t: 'load', a: '', f: '', u: '' }); drawStops(); };
  $('tdAddUnload').onclick = () => { readStops(); TD.stops.push({ t: 'unload', a: '', f: '', u: '' }); drawStops(); };
  $('tdAddCross').onclick = () => { readStops(); TD.cross.push({ k: 'ferry', n: '', t: '', p: '', cur: '' }); drawStops(); };
  $('tdCross').addEventListener('click', e => { const d = e.target.closest('[data-xdel]'); if (d) { readStops(); TD.cross.splice(+d.dataset.xdel, 1); drawStops(); } });
  $('taskForm').addEventListener('submit', e => { if (e.submitter && e.submitter.value === 'save') { e.preventDefault(); saveTaskDlg(); } });
  $('tdCopy').onclick = async () => { try { await navigator.clipboard.writeText($('tdText').value); $('tdCopy').textContent = L('tdCopied'); } catch { $('tdText').select(); } setTimeout(() => { $('tdCopy').textContent = L('tdCopy'); }, 2000); };
  $('view').addEventListener('click', async e => {
    const f = e.target.closest('#taskFilter button'); if (f) { S.taskFilter = f.dataset.f; render(); return; }
    const n = e.target.closest('[data-tnew]'); if (n) { openTaskDlg(n.dataset.tnew); return; }
    const find = id => (S.tasks || []).find(x => x.id === id);
    const ed = e.target.closest('[data-tedit]'); if (ed) { const x = find(ed.dataset.tedit); if (x) openTaskDlg(x.p, x); return; }
    const sh = e.target.closest('[data-tshare]'); if (sh) { const x = find(sh.dataset.tshare); if (x) showShare(x); return; }
    const dn = e.target.closest('[data-tdone]');
    if (dn) {
      const x = find(dn.dataset.tdone); if (!x || !confirm(L('tdDoneQ', { n: x.no ? '№ ' + x.no : '', p: x.p }))) return;
      try { await taskCall('done', { id: x.id }); render(); } catch (err) { alertNote(err.message); }
      return;
    }
    const c = e.target.closest('[data-tcancel]');
    if (c) {
      const x = find(c.dataset.tcancel); if (!x || !confirm(L('tdCancelQ', { n: x.no ? '№ ' + x.no : '', p: x.p }))) return;
      try { await taskCall('cancel', { id: x.id }); render(); } catch (err) { alertNote(err.message); }
    }
  });
  $('taskNew').onclick = () => openTaskDlg(S.sel !== ALL ? S.sel : '');
}

/* ---------- Журнал: все записи ---------- */
function viewLog(gs) {
  const q = S.logQuery.toLowerCase();
  const rows = pEvents(gs).filter(e => S.logTypes.has(e.type) &&
    (!q || `${e.plate} ${e.driver} ${e.place} ${TYPES[e.type].label}`.toLowerCase().includes(q)));
  const cols = [
    { k: 't', h: L('colDateTime'), nw: 1, html: r => timeCell(r), s: r => +r.ts, csv: r => dt(r.ts) },
    { k: 'ty', h: L('colEvent'), nw: 1, html: r => evCell(r), s: r => r.type, csv: r => TYPES[r.type].label },
    ...carCol(),
    { k: 'odo', h: L('colOdo'), num: 1, html: r => nf(r.odo), s: r => r.odo },
    { k: 'pl', h: L('colPlace'), html: r => (esc(r.place) || '<span class="muted">—</span>') + taskTag(r), s: r => r.place, csv: r => r.place + (taskOf(r) ? ' · ' + (taskOf(r).x.no || '') : '') },
    { k: 'gps', h: L('colCoords'), nw: 1, html: r => mapLink(r) + (r.acc != null ? `<small>± ${nf(r.acc)} ${L('u_m')}</small>` : ''), s: r => r.lat || 0, csv: r => coordTxt(r) },
    { k: 'f', h: L('colDieselAd'), num: 1, html: r => r.type === 'fuel' ? `${lit(r.liters)}${r.adblue ? `<small>AdBlue ${lit(r.adblue)}</small>` : ''}` : '', s: r => r.liters, csv: r => r.type === 'fuel' ? `${r.liters || ''} / ${r.adblue || ''}` : '' },
    { k: 'ph', h: L('colPhoto'), nw: 1, html: r => r.photos.length ? r.photos.map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener">📷${i + 1}</a>`).join(' ') : r.photoWarn ? `<span class="warn" title="${L('photosWaitShort')}">⚠</span>` : '', s: r => r.photos.length, csv: r => r.photos.join(' ') },
  ];
  const chips = Object.entries(TYPES).map(([k, v]) => `<label><input type="checkbox" data-ty="${k}"${S.logTypes.has(k) ? ' checked' : ''}><i style="background:${v.color}"></i>${v.label}</label>`).join('');
  $('view').innerHTML = `<div class="bar"><h2>${L('logFor', { p: periodText(), n: rows.length })}</h2>` +
    `<input class="search" id="logQ" style="width:220px;margin:0;display:block" placeholder="${L('logSearch')}" value="${esc(S.logQuery)}">${csvBtn('log')}</div>` +
    `<div class="bar"><div class="chips" id="logTypes">${chips}</div></div>` +
    table('log', cols, rows, { name: L('tblLog'), sort: { k: 't', asc: false } });
  const inp = $('logQ'); if (inp && document.activeElement !== inp && S._logFocus) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
}

/* ---------- действия ---------- */
function selectCar(p) { S.sel = p; savePrefs(); render(); window.scrollTo({ top: 0 }); }
function savePrefs() { try { localStorage.setItem('dispatcher-prefs', JSON.stringify({ sel: S.sel, tab: S.tab, gran: S.gran, preset: S.preset, quietH: S.quietH })); } catch {} }

function bind() {
  $('presets').onclick = e => { const b = e.target.closest('button'); if (!b) return; setPreset(b.dataset.p); savePrefs(); load(); };
  const custom = () => {
    const f = $('dFrom').value, t = $('dTo').value; if (!f || !t) return;
    let a = new Date(f + 'T00:00'), b = addDays(new Date(t + 'T00:00'), 1);
    if (b <= a) b = addDays(a, 1);
    S.preset = 'custom'; S.from = a; S.to = b; load();
  };
  $('dFrom').onchange = custom; $('dTo').onchange = custom;
  $('refresh').onclick = () => load(true);
  $('lang').value = DLANG;
  $('lang').onchange = e => { DLANG = e.target.value; try { localStorage.setItem('dispatcher-lang', DLANG); } catch {} applyStatic(); if (S.demo) { demoData = null; load(true); } else if (S.updated) render(); };
  $('carSearch').oninput = renderCars;
  $('alerts').addEventListener('click', e => {
    const b = e.target.closest('button.al'); if (b) return selectCar(b.dataset.p);
    if (e.target.id === 'notifyOn') Notification.requestPermission().then(render);
  });
  $('alerts').addEventListener('change', e => { if (e.target.id === 'quietH') { S.quietH = +e.target.value; savePrefs(); render(); } });
  $('cars').onclick = e => { const li = e.target.closest('li'); if (li) selectCar(li.dataset.p); };
  $('tabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.tab = b.dataset.t; savePrefs(); render(); };
  $('view').addEventListener('click', e => {
    const th = e.target.closest('th[data-tb]');
    if (th) {
      const id = th.dataset.tb, k = th.dataset.k, t = TABLES[id], c = t && t.cols.find(c => c.k === k);
      if (!c || !c.s) return;
      const cur = S.sort[id] || {};
      S.sort[id] = { k, asc: cur.k === k ? !cur.asc : false }; render(); return;
    }
    const g = e.target.closest('#gran button'); if (g) { S.gran = g.dataset.g; savePrefs(); render(); return; }
    const c = e.target.closest('[data-csv]'); if (c) { csv(c.dataset.csv); return; }
    if (e.target.id === 'mergeTrips') { mergeTrips(); return; }
    const un = e.target.closest('[data-unround]');
    if (un) { const r = TRIPROWS.get(un.dataset.unround); if (r) saveRound('del', r.plate, r.a.id, r.b.id); return; }
    const cb = e.target.closest('input[data-trip]');
    if (cb) { cb.checked ? S.tripSel.add(cb.dataset.trip) : S.tripSel.delete(cb.dataset.trip); const m = $('mergeTrips'); if (m) m.disabled = S.tripSel.size < 2; return; }
    const tr = e.target.closest('tr.click'); if (tr && !e.target.closest('a')) { const t = TABLES[tr.dataset.tb]; t.click(t.shown[+tr.dataset.i]); }
  });
  $('view').addEventListener('change', e => {
    const ty = e.target.dataset && e.target.dataset.ty;
    if (ty) { e.target.checked ? S.logTypes.add(ty) : S.logTypes.delete(ty); render(); }
  });
  $('view').addEventListener('input', e => {
    if (e.target.id === 'logQ') { S.logQuery = e.target.value; S._logFocus = true; render(); }
  });
  $('view').addEventListener('focusout', e => { if (e.target.id === 'logQ') S._logFocus = false; });
  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (S.tab === 'summary') render(); }, 150); });
  // автообновление раз в 2 минуты, пока вкладка открыта
  // в фоне — раз в 5 минут, если включены уведомления (чтобы тревога пришла и при свёрнутой вкладке)
  setInterval(() => {
    if (S.loading || !S.key || S.demo) return;
    const bg = 'Notification' in window && Notification.permission === 'granted';
    if (!document.hidden || (bg && Date.now() - S.updated > 290000)) load(true);
  }, 120000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.updated && Date.now() - S.updated > 120000 && !S.demo) load(true); });
  bindTasks();
  $('demoExit').onclick = () => { S.demo = false; history.replaceState(null, '', location.pathname); showLogin(''); };
}

function showLogin(msg) {
  $('app').hidden = true; $('login').hidden = false; $('loginErr').textContent = msg || '';
  $('keyBtn').onclick = () => { const k = $('keyInput').value.trim().replace(/^.*[?&]key=/, ''); if (!k) return; start(k, false); };
  $('keyInput').onkeydown = e => { if (e.key === 'Enter') $('keyBtn').click(); };
  $('demoBtn').onclick = () => start(null, true);
}

let bound = false;
function start(key, demo) {
  S.key = key; S.demo = demo; S.range = null; S.err = '';
  if (key) localStorage.setItem(KEY_LS, key);
  $('login').hidden = true; $('app').hidden = false;
  if (!bound) { bind(); bound = true; }
  load(true);
}

(function init() {
  applyStatic();
  try { const p = JSON.parse(localStorage.getItem('dispatcher-prefs') || '{}'); if (p.sel) S.sel = p.sel; if (p.tab) S.tab = p.tab; if (p.gran) S.gran = p.gran; if (p.preset && p.preset !== 'custom') S.preset = p.preset; if (p.quietH != null) S.quietH = +p.quietH; } catch {}
  setPreset(S.preset);
  const u = new URL(location.href), k = u.searchParams.get('key');
  if (k || u.searchParams.has('s')) {
    if (k) localStorage.setItem(KEY_LS, k);
    u.searchParams.delete('key'); u.searchParams.delete('s'); history.replaceState(null, '', u.pathname + u.search);
  }
  if (u.searchParams.has('demo')) return start(null, true);
  const saved = k || localStorage.getItem(KEY_LS);
  if (saved) start(saved, false); else showLogin('');
})();
