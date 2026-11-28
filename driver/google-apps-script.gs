/**
 * База для приложения «Смена водителя» в Google Таблице.
 * 1. Создайте Google Таблицу → Расширения → Apps Script.
 * 2. Вставьте этот код, сохраните.
 * 3. Развертывание → Новое развертывание → тип «Веб-приложение»,
 *    «Выполнять от имени»: Я, «Доступ»: Все. Скопируйте URL (…/exec).
 * 4. В приложении: ⚙ → «Адрес базы» → вставьте URL.
 */
const SHEET = 'Записи';
const HEAD = ['ID', 'Дата', 'Время', 'Событие', 'Одометр, км', 'Широта', 'Долгота',
              'Точность, м', 'Карта', 'Водитель', 'Авто', 'Записано (UTC)'];
const LABELS = { start: 'Начало смены', end: 'Конец смены', load: 'Загрузка', unload: 'Разгрузка' };

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sh = ss.getSheetByName(SHEET);
    if (!sh) { sh = ss.insertSheet(SHEET); sh.appendRow(HEAD); sh.setFrozenRows(1); }
    const events = JSON.parse(e.postData.contents).events || [];
    const last = sh.getLastRow();
    const have = new Set(last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues().map(r => r[0]) : []);
    const rows = events.filter(ev => !have.has(ev.id)).map(ev => [
      ev.id, ev.date, ev.time, LABELS[ev.type] || ev.type, ev.odometer,
      ev.lat ?? '', ev.lon ?? '', ev.accuracy ?? '',
      ev.lat != null ? `https://maps.google.com/?q=${ev.lat},${ev.lon}` : '',
      ev.driver || '', ev.vehicle || '', ev.recordedAt || '',
    ]);
    if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, HEAD.length).setValues(rows);
    return out({ ok: true, added: rows.length });
  } catch (err) {
    return out({ ok: false, error: String(err) });
  } finally { lock.releaseLock(); }
}
function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
