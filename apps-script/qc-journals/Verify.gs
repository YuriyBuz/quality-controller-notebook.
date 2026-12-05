// =========================================================================
//  ЧЕРГА ЗВІРКИ ДОКУМЕНТІВ ШІ — тригер за часом, кожні 5 хв
//
//  Контролер не чекає: запис лягає з «⏳ в черзі» у колонці «Звірка
//  документів ШІ», а цей прохід читає фото документа якості й маркування,
//  звіряє їх між собою, з рядком накладної і з тим, що ввів контролер.
//  Той самий прохід закриває хвости форми: розпізнає накладну, яку не вдалося
//  розпізнати на пристрої (офлайн), і виконує «⏳ перевірку з накладною».
//
//  Установка: один раз запустити installTriggers() з редактора Apps Script
//  (під тим акаунтом, що розгортає). Повторний запуск не плодить тригерів.
// =========================================================================

const VERIFY_EVERY_MIN = 5;
const VERIFY_MAX_ROWS = 5;            // записів за прохід — щоб укластися в ліміт часу
const VERIFY_BUDGET_MS = 240000;      // 4 хв із 6 дозволених
const VERIFY_MAX_ATTEMPTS = 3;
const VERIFY_LOOKBACK_ROWS = 400;     // дивимось лише хвіст аркуша
const SCANNER_ERRORS_SHEET = 'Помилки сканера';
const SCANNER_ERRORS_HEADERS = ['Час', 'Джерело', 'Варник', '№ Завдання', 'Сторона', 'Повідомлення'];

const COL = {   // назви колонок аркуша «Вхідний контроль», якими користується черга
  controller: 'Контролер', supplier: 'Постачальник', docNum: '№ Документа', product: 'Товар', batch: 'Партія',
  quantity: 'Кількість', prodDate: 'Вироблено', expDate: 'Придатний до', checkDocs: 'Документи', recordId: 'recordId',
  invoicePhoto: 'Фото накладної', docsPhoto: 'Фото документа якості', markingPhoto: 'Фото маркування',
  invoiceId: 'ID накладної', invoiceCheck: 'Перевірка з накладною', verify: 'Звірка документів ШІ',
  aiBatch: 'Партія виробника (ШІ)', aiProd: 'Дата виробництва (ШІ)', aiExp: 'Придатний до (ШІ)'
};

function installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'processIncomingQueue') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('processIncomingQueue').timeBased().everyMinutes(VERIFY_EVERY_MIN).create();
  Logger.log('Тригер processIncomingQueue кожні %s хв встановлено', VERIFY_EVERY_MIN);
  logEvent_('info', 'verify.triggerInstalled', { details: 'кожні ' + VERIFY_EVERY_MIN + ' хв' });
}

function splitLinks_(value) {
  return String(value || '').split(/[;,\n]+/).map(function (s) { return s.trim(); }).filter(function (s) { return /^https?:\/\//.test(s); });
}
function attemptOf_(text) {
  const m = String(text || '').match(/(\d)\/3/);
  return m ? parseInt(m[1], 10) : 0;
}
function isFinal_(text) { return /\(3\/3\)|не вдалося|не читається|немає фото/.test(String(text || '')); }

/** Що треба зробити з рядком. null — нічого. */
function rowNeeds_(row, c) {
  const inv = String(row[c.invoiceId] || '').trim();
  const z = String(row[c.invoiceCheck] || '').trim();
  const aa = String(row[c.verify] || '').trim();
  const needs = { invoice: false, check: false, docs: false };
  if (!inv && splitLinks_(row[c.invoicePhoto]).length && z.indexOf('⏳') === 0 && attemptOf_(z) < VERIFY_MAX_ATTEMPTS) needs.invoice = true;
  if (z.indexOf('⏳') === 0 && attemptOf_(z) < VERIFY_MAX_ATTEMPTS && (inv || needs.invoice)) needs.check = true;
  if ((aa.indexOf('⏳') === 0 || (aa.indexOf('⚠️ помилка ШІ') === 0 && !isFinal_(aa))) && attemptOf_(aa) < VERIFY_MAX_ATTEMPTS) needs.docs = true;
  return (needs.invoice || needs.check || needs.docs) ? needs : null;
}

function processIncomingQueue() {
  if (SECTIONS.indexOf('incoming') === -1) return;
  // Без ключа ШІ не чіпаємо черги взагалі: інакше кожен запис за 15 хв
  // вичерпав би 3 спроби і лишився «не перевірено». Записи чекають з «⏳».
  if (!aiEnabled_()) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;                  // попередній прохід ще працює
  const started = Date.now();
  try {
    const sheet = dataSpreadsheet_().getSheetByName('Вхідний контроль');
    if (!sheet || sheet.getLastRow() < 2) return;
    const lastCol = sheet.getLastColumn();
    const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
    const c = {};
    Object.keys(COL).forEach(function (k) { c[k] = headers.indexOf(COL[k]); });
    if (c.verify === -1 || c.invoiceCheck === -1) return;   // старих записів без нових колонок не чіпаємо

    const last = sheet.getLastRow();
    const first = Math.max(2, last - VERIFY_LOOKBACK_ROWS + 1);
    const values = sheet.getRange(first, 1, last - first + 1, lastCol).getValues();
    let done = 0;
    for (let i = values.length - 1; i >= 0 && done < VERIFY_MAX_ROWS; i--) {
      if (Date.now() - started > VERIFY_BUDGET_MS) break;
      const needs = rowNeeds_(values[i], c);
      if (!needs) continue;
      processIncomingRow_(sheet, first + i, values[i], c, needs);
      done++;
    }
  } finally {
    lock.releaseLock();
  }
}

function setCell_(sheet, rowIndex, colIdx, value) {
  if (colIdx >= 0) sheet.getRange(rowIndex, colIdx + 1).setValue(sheetText_(value));
}

function scannerError_(who, ref, stage, message) {
  try {
    const sheet = ensureSheet_(dataSpreadsheet_(), SCANNER_ERRORS_SHEET, SCANNER_ERRORS_HEADERS);
    sheet.appendRow([now_(), 'Вхідний контроль', trimText_(who, 80), trimText_(ref, 80), trimText_(stage, 40), trimText_(message, 400)]);
  } catch (e) { console.error('scannerError_: ' + e); }
}

function processIncomingRow_(sheet, rowIndex, row, c, needs) {
  const who = String(row[c.controller] || '');
  const ref = String(row[c.docNum] || '') + ' / ' + String(row[c.recordId] || '');
  const rec = { supplier: row[c.supplier], docNum: row[c.docNum], product: row[c.product], quantity: row[c.quantity],
                prodDate: row[c.prodDate], expDate: row[c.expDate], batch: row[c.batch], controller: who, written: row[0] };
  let invoiceId = String(row[c.invoiceId] || '').trim();
  let z = String(row[c.invoiceCheck] || '').trim();

  // 1. Накладну не розпізнали на пристрої — розпізнаємо з фото в Drive
  if (needs.invoice) {
    try {
      const blob = driveBlob_(splitLinks_(row[c.invoicePhoto])[0]);
      const id = invoiceId_();
      const inv = recognizeInvoiceBlob_(blob, { id: id, link: splitLinks_(row[c.invoicePhoto])[0], who: who });
      invoiceId = inv.id;
      setCell_(sheet, rowIndex, c.invoiceId, invoiceId);
    } catch (e) {
      const n = attemptOf_(z) + 1;
      z = n >= VERIFY_MAX_ATTEMPTS ? '⚠️ не перевірено (3/3): накладну не розпізнано: ' + e.message
                                   : '⏳ не виконана (спроба ' + n + '/3: ' + e.message + ')';
      setCell_(sheet, rowIndex, c.invoiceCheck, z);
      scannerError_(who, ref, 'накладна', e.message);
      logEvent_('error', 'verify.invoiceFailed', { actor: who, section: 'incoming', details: ref + ': ' + e.message });
      return;
    }
  }

  // 2. Перевірка з накладною, яку форма не встигла зробити
  let lineIndex = parseInt((z.match(/рядок (\d+)/) || [])[1], 10) || 0;
  if (needs.check && invoiceId) {
    try {
      const inv = loadInvoice_(invoiceId);
      if (!inv) throw new Error('накладну ' + invoiceId + ' не знайдено в аркуші');
      const res = checkRecordAgainstInvoice_(inv, rec);
      lineIndex = res.lineIndex;
      const text = formatInvoiceCheck_({ status: res.ok ? 'ok' : 'mismatch', mismatches: res.mismatches, lineIndex: res.lineIndex });
      setCell_(sheet, rowIndex, c.invoiceCheck, text + ' · сервер');
      if (!res.ok) mailInvoiceMismatch_(rec, inv, res, splitLinks_(row[c.invoicePhoto]));
    } catch (e) {
      const n = attemptOf_(z) + 1;
      z = n >= VERIFY_MAX_ATTEMPTS ? '⚠️ не перевірено (3/3): ' + e.message : '⏳ не виконана (спроба ' + n + '/3: ' + e.message + ')';
      setCell_(sheet, rowIndex, c.invoiceCheck, z);
      scannerError_(who, ref, 'звірка з накладною', e.message);
      logEvent_('error', 'verify.checkFailed', { actor: who, section: 'incoming', details: ref + ': ' + e.message });
    }
  }

  // 3. Документ якості ↔ маркування ↔ накладна ↔ поля контролера
  if (!needs.docs) return;
  const aa = String(row[c.verify] || '');
  const docLinks = splitLinks_(row[c.docsPhoto]);
  const markLinks = splitLinks_(row[c.markingPhoto]);
  if (!docLinks.length) {
    setCell_(sheet, rowIndex, c.verify, String(row[c.checkDocs] || '').indexOf('❌') !== -1 ? '❌ документ якості відсутній' : '⚠️ немає фото документа якості');
    return;
  }
  if (!markLinks.length) { setCell_(sheet, rowIndex, c.verify, '⚠️ немає фото маркування'); return; }
  try {
    const inv = invoiceId ? loadInvoice_(invoiceId) : null;
    let line = null;
    if (inv && inv['рядки'].length) {
      if (!lineIndex) { const m = matchInvoiceLine_(inv, String(rec.product || ''), String(rec.quantity || '')); lineIndex = m.index; }
      line = lineIndex ? inv['рядки'][lineIndex - 1] : null;
    }
    const docBlobs = docLinks.slice(0, 3).map(driveBlob_);
    const markBlobs = markLinks.slice(0, 3).map(driveBlob_);
    const parts = [{ text: promptDocsCheck_({ docPages: docBlobs.length, markingPhotos: markBlobs.length, product: String(rec.product || ''), invoiceLine: line }) }]
      .concat(docBlobs.map(aiImagePartFromBlob_)).concat(markBlobs.map(aiImagePartFromBlob_));
    const ai = aiAsk_(parts, { json: true });
    const r = evaluateDocsCheck_(ai.data, { line: line, entered: rec });
    if (r.unreadable) {
      setCell_(sheet, rowIndex, c.verify, '⚠️ помилка ШІ: не вдалося прочитати фото (' + r.unreadable + ')');
      scannerError_(who, ref, 'звірка документів', 'фото не читається: ' + r.unreadable);
      return;
    }
    setCell_(sheet, rowIndex, c.verify, r.ok ? '✅ Збігається' : '❌ ' + r.mismatches.map(fmtMismatch_).join('; '));
    setCell_(sheet, rowIndex, c.aiBatch, r.batch || '');
    setCell_(sheet, rowIndex, c.aiProd, r.prodDate || '');
    setCell_(sheet, rowIndex, c.aiExp, r.expDate || '');
    logEvent_('info', r.ok ? 'verify.ok' : 'verify.mismatch', { actor: who, section: 'incoming', details: ref + (r.ok ? '' : ': ' + r.mismatches.map(fmtMismatch_).join('; ')) + ' · ' + ai.model });
    if (!r.ok) {
      const invBlobs = splitLinks_(row[c.invoicePhoto]).slice(0, 1).map(driveBlob_);
      mailDocsMismatch_(rec, r, invBlobs.concat(docBlobs).concat(markBlobs));
    }
  } catch (e) {
    const n = attemptOf_(aa) + 1;
    setCell_(sheet, rowIndex, c.verify, n >= VERIFY_MAX_ATTEMPTS ? '⚠️ помилка ШІ: не вдалося (3/3): ' + e.message : '⚠️ помилка ШІ ' + n + '/3: ' + e.message);
    scannerError_(who, ref, 'звірка документів', e.message);
    logEvent_('error', 'verify.docsFailed', { actor: who, section: 'incoming', details: ref + ': спроба ' + n + ': ' + e.message });
  }
}

function fmtMismatch_(m) {
  return m['що'] + ': ' + m['докА'] + ' — ' + m['значА'] + ' / ' + m['докБ'] + ' — ' + m['значБ'];
}

/**
 * Висновок з відповіді ШІ — чиста функція, її ганяють тести.
 * Правила: партія виробника документ ↔ маркування; дати виробництва і
 * придатності документ ↔ маркування ↔ поля контролера; кількість у документі
 * менша за накладну — розбіжність; назви — за висновком ШІ.
 * «Партія» в таблиці — наш внутрішній номер, її тут не порівнюємо.
 */
function evaluateDocsCheck_(data, ctx) {
  data = data || {};
  const doc = data['документ_якості'] || {};
  const mark = data['маркування'] || {};
  const names = data['назви_узгоджені'] || {};
  const line = ctx.line || null;
  const ent = ctx.entered || {};
  const out = { ok: true, mismatches: [], batch: doc['партія_виробника'] || mark['партія_виробника'] || '',
                prodDate: doc['дата_виробництва'] || mark['дата_виробництва'] || '', expDate: doc['придатний_до'] || mark['придатний_до'] || '', unreadable: '' };
  const add = function (what, a, va, b, vb) { out.mismatches.push({ 'що': what, 'докА': a, 'значА': va || '—', 'докБ': b, 'значБ': vb || '—' }); };

  if (String(data['читабельність'] || '') === 'не читається') { out.unreadable = names['пояснення'] || 'не читається'; return out; }

  if (line && names['накладна_документ'] === false) add('назва товару', 'накладна', line['назва'], 'документ якості', doc['назва_товару']);
  if (names['документ_маркування'] === false) add('назва товару', 'документ якості', doc['назва_товару'], 'маркування', mark['назва_товару']);

  if (doc['партія_виробника'] && mark['партія_виробника'] && normBatch_(doc['партія_виробника']) !== normBatch_(mark['партія_виробника'])) {
    add('партія виробника', 'документ якості', doc['партія_виробника'], 'маркування', mark['партія_виробника']);
  }
  const datePairs = [
    ['дата виробництва', 'документ якості', doc['дата_виробництва'], 'маркування', mark['дата_виробництва']],
    ['дата виробництва', 'документ якості', doc['дата_виробництва'], 'поле «Вироблено»', ent.prodDate],
    ['дата виробництва', 'маркування', mark['дата_виробництва'], 'поле «Вироблено»', ent.prodDate],
    ['придатний до', 'документ якості', doc['придатний_до'], 'маркування', mark['придатний_до']],
    ['придатний до', 'документ якості', doc['придатний_до'], 'поле «Придатний до»', ent.expDate],
    ['придатний до', 'маркування', mark['придатний_до'], 'поле «Придатний до»', ent.expDate]
  ];
  datePairs.forEach(function (p) {
    if (p[2] && p[4] && !sameDate_(p[2], p[4])) add(p[0], p[1], normDateHuman_(p[2]), p[3], normDateHuman_(p[4]));
  });
  if (line && doc['кількість'] && line['кількість'] !== null && line['кількість'] !== undefined) {
    const q = qtyBase_(parseQty_(doc['кількість']));
    const l = qtyBase_(parseQty_(String(line['кількість']) + (line['од_виміру'] ? ' ' + line['од_виміру'] : '')));
    if (q && l && (!q.unit || !l.unit || q.unit === l.unit) && q.value < l.value - 0.0005) {
      add('кількість', 'документ якості', doc['кількість'], 'накладна', fmtNum_(line['кількість']) + (line['од_виміру'] ? ' ' + line['од_виміру'] : ''));
    }
  }
  out.ok = out.mismatches.length === 0;
  return out;
}
function normDateHuman_(v) {
  const n = normDate_(v);
  if (!n) return String(v);
  const p = n.split('-');
  return p.length === 3 ? p[2] + '.' + p[1] + '.' + p[0] : p[1] + '.' + p[0];
}

// ---------- листи черги ----------
function recordLines_(rec) {
  return 'Запис: ' + (rec.written || '') + ', контролер ' + (rec.controller || '') + ', № документа ' + (rec.docNum || '—') +
    ', товар ' + (rec.product || '—') + ', партія ' + (rec.batch || '—') + ', кількість ' + (rec.quantity || '—') + '\n';
}

function mailDocsMismatch_(rec, r, blobs) {
  const subject = '❌ Невідповідність документів: ' + (rec.supplier || '—') + ', ' + (rec.product || '—') + ', партія ' + (rec.batch || '—');
  let text = 'Звірка документа якості, маркування і накладної знайшла розбіжності:\n\n';
  r.mismatches.forEach(function (m) { text += '  • ' + fmtMismatch_(m) + '\n'; });
  text += '\n' + recordLines_(rec) + 'Партія виробника (ШІ): ' + (r.batch || '—') + ', вироблено ' + (r.prodDate || '—') + ', придатний до ' + (r.expDate || '—') + '\n\nФото у вкладенні: накладна, документ якості, маркування.\n';
  let html = '<div style="font-family:Arial,sans-serif;font-size:14px"><p>Звірка документа якості, маркування і накладної знайшла розбіжності:</p>' +
    '<table cellpadding="4" border="1" style="border-collapse:collapse;border-color:#cbd5e1"><tr><th style="background:#fee2e2">Що</th><th style="background:#fee2e2">Документ А</th><th style="background:#fee2e2">Документ Б</th></tr>';
  r.mismatches.forEach(function (m) { html += '<tr><td>' + esc_(m['що']) + '</td><td>' + esc_(m['докА']) + ': <b>' + esc_(m['значА']) + '</b></td><td>' + esc_(m['докБ']) + ': <b>' + esc_(m['значБ']) + '</b></td></tr>'; });
  html += '</table><p>' + esc_(recordLines_(rec)) + '</p></div>';
  sendMail_(subject, text, blobs.filter(Boolean), 'incoming', '', 'Вхідний контроль', html);
}

function mailInvoiceMismatch_(rec, inv, res, invoiceLinks) {
  const subject = '⚠️ Розбіжність з накладною: ' + (rec.supplier || '—') + ', ' + (rec.product || '—');
  let text = 'Запис вхідного контролю не збігається з накладною № ' + (inv['номер'] || '?') + ' (перевірка виконана сервером, контролер її не бачив):\n\n';
  res.mismatches.forEach(function (m) { text += '  • ' + m.field + ': введено «' + m.entered + '», у накладній «' + m.invoice + '»\n'; });
  text += '\n' + recordLines_(rec);
  const blobs = (invoiceLinks || []).slice(0, 1).map(function (l) { try { return driveBlob_(l); } catch (e) { return null; } }).filter(Boolean);
  sendMail_(subject, text, blobs, 'incoming', '', 'Вхідний контроль');
}
