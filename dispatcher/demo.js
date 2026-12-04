/* Демо-данные для приложения диспетчера: 6 машин, ~7 недель работы по Центральной Европе.
   Включается, если ключа нет (кнопка «Демо») или по ссылке ?demo. Ничего не отправляет на сервер. */
(function () {
  const CITIES = [
    ['Варшава, Польша', 52.2297, 21.0122], ['Лодзь, Польша', 51.7592, 19.4560], ['Краков, Польша', 50.0647, 19.9450],
    ['Вроцлав, Польша', 51.1079, 17.0385], ['Познань, Польша', 52.4064, 16.9252], ['Гданьск, Польша', 54.3520, 18.6466],
    ['Катовице, Польша', 50.2649, 19.0238], ['Жешув, Польша', 50.0412, 21.9991], ['Щецин, Польша', 53.4285, 14.5528],
    ['Берлин, Германия', 52.5200, 13.4050], ['Гамбург, Германия', 53.5511, 9.9937], ['Мюнхен, Германия', 48.1351, 11.5820],
    ['Франкфурт-на-Майне, Германия', 50.1109, 8.6821], ['Кёльн, Германия', 50.9375, 6.9603], ['Лейпциг, Германия', 51.3397, 12.3731],
    ['Нюрнберг, Германия', 49.4521, 11.0767], ['Дрезден, Германия', 51.0504, 13.7373], ['Ганновер, Германия', 52.3759, 9.7320],
    ['Прага, Чехия', 50.0755, 14.4378], ['Брно, Чехия', 49.1951, 16.6068], ['Острава, Чехия', 49.8209, 18.2625],
    ['Братислава, Словакия', 48.1486, 17.1077], ['Кошице, Словакия', 48.7164, 21.2611], ['Жилина, Словакия', 49.2231, 18.7394],
    ['Вена, Австрия', 48.2082, 16.3738], ['Линц, Австрия', 48.3069, 14.2858], ['Будапешт, Венгрия', 47.4979, 19.0402],
    ['Дьёр, Венгрия', 47.6875, 17.6504], ['Роттердам, Нидерланды', 51.9244, 4.4777], ['Антверпен, Бельгия', 51.2194, 4.4025],
  ];
  const CARS = [
    ['WGM 4821K', 'Иван Петренко'], ['PO 7310R', 'Олег Коваль'], ['KR 5562T', 'Сергей Мельник'],
    ['DW 9174M', 'Андрей Лысенко'], ['BA 318KX', 'Николай Данилюк'], ['ZS 6045P', 'Виктор Савчук'],
  ];
  const SPEED = 67;   // средняя скорость, км/ч

  function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const R = 6371, rad = x => x * Math.PI / 180;
  const hav = (a, b) => { const dl = rad(b[1] - a[1]), dn = rad(b[2] - a[2]);
    const h = Math.sin(dl / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };

  function build(now) {
    now = now || new Date();
    const cars = [], events = [];
    CARS.forEach(([plate, driver], ci) => {
      const r = rng(1000 + ci * 7919), pick = a => a[Math.floor(r() * a.length)];
      let pos = pick(CITIES).slice(), odo = Math.round(250000 + r() * 600000), kmFuel = r() * 800;
      let phase = 'toLoad', target = null, legFrom = pos, legKm = 0, left = 0, id = 0;
      const newTarget = () => {
        const want = phase === 'toLoad' ? [30, 260] : [280, 950];
        const c = CITIES.filter(x => { const d = hav(pos, x); return d >= want[0] && d <= want[1]; });
        target = pick(c.length ? c : CITIES); legFrom = pos.slice(); legKm = Math.max(8, Math.round(hav(pos, target) * (1.18 + r() * 0.12))); left = legKm;
      };
      newTarget();
      const ev = (type, t, extra) => {
        if (t > now) return false;
        const jit = () => (r() - 0.5) * 0.01;
        events.push(Object.assign({ i: plate.replace(/\s/g, '') + '-' + (++id), t: new Date(t).toISOString(), e: type, o: Math.round(odo), p: plate, d: driver,
          la: +(pos[1] + jit()).toFixed(5), lo: +(pos[2] + jit()).toFixed(5), a: Math.round(4 + r() * 18) }, extra || {}));
        return true;
      };
      const nearest = () => CITIES.reduce((b, c) => hav(pos, c) < hav(pos, b) ? c : b)[0];
      const day0 = new Date(now); day0.setHours(0, 0, 0, 0); day0.setDate(day0.getDate() - 50);
      for (let d = new Date(day0); d <= now; d.setDate(d.getDate() + 1)) {
        const dow = d.getDay();
        if ((dow === 0 && r() < 0.75) || (dow === 6 && r() < 0.35) || r() < 0.06) continue;     // выходные и дни отдыха
        let t = d.getTime() + (5.2 + r() * 2.8) * 3600e3; const t0 = t;
        const st = { };
        if (r() < 0.06) st.pr = new Date(t + (15 + r() * 40) * 60e3).toISOString();              // время по тахографу
        if (!ev('start', t, st)) break;
        let driveH = 0, maxH = 8 + r() * 2;
        while (driveH < maxH && t - t0 < 12.5 * 3600e3) {
          const can = (maxH - driveH) * SPEED;
          const km = Math.min(left, can, Math.max(60, 1050 - kmFuel));
          driveH += km / SPEED; t += km / SPEED * 3600e3; odo += km; left -= km; kmFuel += km;
          if (driveH > 4.5 && !st.brk) { t += 0.75 * 3600e3; st.brk = 1; }
          const f = 1 - left / legKm; pos = [pos[0], legFrom[1] + (target[1] - legFrom[1]) * f, legFrom[2] + (target[2] - legFrom[2]) * f];
          if (kmFuel >= 1000) {
            const lit = Math.round(kmFuel * (0.27 + r() * 0.06)), ad = r() < 0.35 ? Math.round(20 + r() * 30) : 0;
            t += 0.4 * 3600e3;
            const x = { c: nearest(), l: lit }; if (ad) x.b = ad;
            if (!ev('fuel', t, x)) return finish();
            kmFuel = 0;
          }
          if (left <= 0.01) {
            pos = target.slice();
            t += (0.3 + r() * 1.5) * 3600e3;                                                       // ожидание / погрузка
            const type = phase === 'toLoad' ? 'load' : 'unload';
            if (!ev(type, t, { c: target[0], ...(type === 'unload' && r() < 0.9 ? { f: ['demo-cmr.svg'] } : {}) })) return finish();
            t += 0.3 * 3600e3;
            // иногда догруз в соседнем городе или вторая точка разгрузки
            if (r() < 0.12) { /* фаза та же — ещё одна загрузка/разгрузка */ } else phase = phase === 'toLoad' ? 'toUnload' : 'toLoad';
            newTarget();
          }
        }
        t += (0.2 + r() * 0.5) * 3600e3;
        if (!ev('end', t)) break;
      }
      finish();
      function finish() {
        const mine = events.filter(e => e.p === plate);
        const marks = mine.filter(e => e.e === 'start' || e.e === 'end'), last = marks[marks.length - 1], lastEv = mine[mine.length - 1];
        cars.push({ plate, driver, active: true, lastOdo: lastEv ? lastEv.o : null, lastTs: lastEv ? lastEv.t : null,
          shift: last && last.e === 'start' ? { ts: last.t, odometer: last.o } : null,
          // расходы машины, как из листа «Расходы машин»: у одной норма расхода не задана — дизель по заправкам
          cost: Object.assign({ fix: 3200 + ci * 150, pay: 110, dp: 1.55, ap: 0.6, dn: 29 + ci % 3, an: 5, ax: 5, wt: 40, eu: '6', co2: 1, cur: 'EUR', home: ci % 2 ? 'PL' : undefined }, ci === 2 ? { dn: undefined } : {}) });
      }
    });
    // для языков кроме русского и украинского — латинские названия городов и имена
    const lang = typeof DLANG === 'string' ? DLANG : 'ru';
    if (lang !== 'ru' && lang !== 'uk') {
      const tr = x => LATIN[x] || x;
      cars.forEach(c => { c.driver = tr(c.driver); });
      events.forEach(e => { e.d = tr(e.d); if (e.c) e.c = tr(e.c); });
    }
    return { cars, events };
  }
  const LATIN = {"Варшава, Польша": "Warszawa, Poland", "Лодзь, Польша": "Łódź, Poland", "Краков, Польша": "Kraków, Poland", "Вроцлав, Польша": "Wrocław, Poland", "Познань, Польша": "Poznań, Poland", "Гданьск, Польша": "Gdańsk, Poland", "Катовице, Польша": "Katowice, Poland", "Жешув, Польша": "Rzeszów, Poland", "Щецин, Польша": "Szczecin, Poland", "Берлин, Германия": "Berlin, Germany", "Гамбург, Германия": "Hamburg, Germany", "Мюнхен, Германия": "München, Germany", "Франкфурт-на-Майне, Германия": "Frankfurt am Main, Germany", "Кёльн, Германия": "Köln, Germany", "Лейпциг, Германия": "Leipzig, Germany", "Нюрнберг, Германия": "Nürnberg, Germany", "Дрезден, Германия": "Dresden, Germany", "Ганновер, Германия": "Hannover, Germany", "Прага, Чехия": "Praha, Czechia", "Брно, Чехия": "Brno, Czechia", "Острава, Чехия": "Ostrava, Czechia", "Братислава, Словакия": "Bratislava, Slovakia", "Кошице, Словакия": "Košice, Slovakia", "Жилина, Словакия": "Žilina, Slovakia", "Вена, Австрия": "Wien, Austria", "Линц, Австрия": "Linz, Austria", "Будапешт, Венгрия": "Budapest, Hungary", "Дьёр, Венгрия": "Győr, Hungary", "Роттердам, Нидерланды": "Rotterdam, Netherlands", "Антверпен, Бельгия": "Antwerpen, Belgium", "Иван Петренко": "Ivan Petrenko", "Олег Коваль": "Oleh Koval", "Сергей Мельник": "Serhii Melnyk", "Андрей Лысенко": "Andrii Lysenko", "Николай Данилюк": "Mykola Danyliuk", "Виктор Савчук": "Viktor Savchuk"};
  // демо-маршруты, как из листа «Маршруты»: страна — по ближайшему городу вдоль прямой, платные ≈ 85 %
  const ISO = { 'Польша': 'PL', 'Германия': 'DE', 'Чехия': 'CZ', 'Словакия': 'SK', 'Австрия': 'AT', 'Венгрия': 'HU', 'Нидерланды': 'NL', 'Бельгия': 'BE' };
  function routes(events) {
    const by = {}, out = [];
    events.filter(e => e.la != null).forEach(e => { (by[e.p] = by[e.p] || []).push(e); });
    Object.values(by).forEach(list => {
      list.sort((a, b) => a.t < b.t ? -1 : 1);
      for (let i = 1; i < list.length; i++) {
        const a = list[i - 1], b = list[i];
        if (Math.abs(a.la - b.la) < 1e-4 && Math.abs(a.lo - b.lo) < 1e-4) continue;
        const air = hav(['', a.la, a.lo], ['', b.la, b.lo]), total = b.o - a.o > air ? b.o - a.o : air * 1.2, c = {};
        for (let k = 0; k < 10; k++) {
          const f = (k + 0.5) / 10, p = ['', a.la + (b.la - a.la) * f, a.lo + (b.lo - a.lo) * f];
          const iso = ISO[CITIES.reduce((x, y) => hav(p, y) < hav(p, x) ? y : x)[0].split(', ')[1]] || '?';
          const o = c[iso] = c[iso] || { k: 0, t: 0, m: 0, f: 0 };
          o.k += total / 10; o.t += total / 10 * 0.85; o.m += total / 10 * 0.95;
        }
        Object.values(c).forEach(o => { o.k = Math.round(o.k); o.t = Math.round(o.t); o.m = Math.round(o.m); });
        const at = (la, lo) => ISO[CITIES.reduce((x, y) => hav(['', la, lo], y) < hav(['', la, lo], x) ? y : x)[0].split(', ')[1]] || '';
        out.push({ a: a.i, b: b.i, km: Math.round(total), c, s: at(a.la, a.lo), e: at(b.la, b.lo) });
      }
    });
    return out;
  }
  window.DEMO = { build, routes };
})();
