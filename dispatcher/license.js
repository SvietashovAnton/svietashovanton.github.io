'use strict';
/* Kabina: ключ лицензии.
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

/* С версии 24 скрипт таблицы сам проверяет ключ (время — серверов Google) и присылает уже урезанные данные:
   правка кода в браузере ничего не открывает. Здесь — только перевод его ответа для баннера. */
function scriptLicense(lim) {
  const d = v => v ? new Date(v) : undefined;
  return { ...lim, until: d(lim.until), graceEnd: d(lim.graceEnd), fromScript: true };
}
