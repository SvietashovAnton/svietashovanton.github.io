'use strict';
/* Kabina: проверка ключа лицензии в Kabina Dispo.
   Ключ = base64url(JSON {c: компания, s: ID таблицы, n: машин, e: 'ГГГГ-ММ-ДД' последний день, i: дата выпуска})
          + '.' + base64url(подпись ECDSA P-256 / SHA-256 первой части).
   Подписывает владелец Kabina на странице license-tool.html своим закрытым ключом; здесь — только открытый.
   Без ключа — бесплатный режим: в Kabina Dispo видны 2 машины. Приложения водителей не ограничиваются никогда. */

// Открытый ключ подписи (JWK). null — лицензии пока не проверяются, ограничений нет.
const LIC_PUBKEY = { kty: "EC", crv: "P-256", x: "VDLlBzdJOYGTCJzkTOva6vSNhL2WPvkukWG87o0fJ3Y", y: "q7bvnnt59ouy1SSjxJlH-7sfAo1cU0FwSOzsCXoO7ic" }; // ключ Антона от 04.12.2026
const LIC_FREE_CARS = 2, LIC_GRACE_DAYS = 14;

const b64uDecode = s => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), c => c.charCodeAt(0)); };
const b64uEncode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function parseLicense(lic) {
  const parts = String(lic || '').trim().split('.');
  if (parts.length !== 2) return null;
  try { return { head: parts[0], payload: JSON.parse(new TextDecoder().decode(b64uDecode(parts[0]))), sig: b64uDecode(parts[1]) }; }
  catch { return null; }
}

async function verifyLicenseSig(p, jwk) {
  try {
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, p.sig, new TextEncoder().encode(p.head));
  } catch { return false; }
}

/* Состояние лицензии: mode
   off      — проверка выключена (нет открытого ключа, старый скрипт или демо) — без ограничений
   paid     — ключ действует: max машин, until — последний день
   grace    — срок вышел меньше 14 дней назад: ограничений ещё нет, предупреждаем
   free     — ключа нет: 2 машины
   expired  — срок вышел больше 14 дней назад: 2 машины
   invalid  — подпись не сошлась или ключ от другой таблицы: 2 машины */
async function checkLicense(lic, sid, now = new Date()) {
  if (!LIC_PUBKEY || !sid) return { mode: 'off', max: Infinity };
  if (!lic) return { mode: 'free', max: LIC_FREE_CARS };
  const p = parseLicense(lic);
  if (!p || !(await verifyLicenseSig(p, LIC_PUBKEY))) return { mode: 'invalid', max: LIC_FREE_CARS };
  const d = p.payload;
  if (d.s !== sid) return { mode: 'invalid', max: LIC_FREE_CARS, other: true };
  const until = new Date(d.e + 'T23:59:59');
  const base = { max: Math.max(LIC_FREE_CARS, Number(d.n) || 0), until, company: d.c || '' };
  if (isNaN(until)) return { mode: 'invalid', max: LIC_FREE_CARS };
  if (now <= until) return { mode: 'paid', ...base, soon: until - now < LIC_GRACE_DAYS * 864e5 };
  if (now - until <= LIC_GRACE_DAYS * 864e5) return { mode: 'grace', ...base, graceEnd: new Date(until.getTime() + LIC_GRACE_DAYS * 864e5) };
  return { mode: 'expired', max: LIC_FREE_CARS, until };
}
