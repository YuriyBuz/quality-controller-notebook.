// =========================================================================
//  НАКЛАДНІ: розпізнавання фото ШІ, аркуш «Накладні ШІ», звірка запису
//
//  Потік: контролер фотографує накладну → recognizeInvoice (цей файл) зберігає
//  фото в Drive, розпізнає через Gemini, пише рядки в «Накладні ШІ», шле лист
//  і повертає ID. Далі форма перед відправкою викликає checkAgainstInvoice:
//  постачальник, № документа, товар (рядок підбирає ШІ) і кількість.
//  Якщо на пристрої не вийшло (офлайн, збій), те саме зробить черга Verify.gs.
// =========================================================================

const INVOICE_SHEET = 'Накладні ШІ';
const INVOICE_HEADERS = ['ID накладної', 'Дата розпізнавання', 'Контролер', 'Тип документа', '№ документа', 'Дата документа',
  'Постачальник', 'ЄДРПОУ', 'Покупець', '№ рядка', 'Товар', 'Код/артикул', 'Од. виміру', 'Кількість', 'Ціна без ПДВ',
  'Сума без ПДВ', 'Ставка ПДВ', 'Сума ПДВ', 'Сума з ПДВ', 'Разом без ПДВ', 'ПДВ разом', 'Разом з ПДВ', 'Фото', 'Модель ШІ',
  '№ ТТН', 'Авто / водій'];
const INVOICE_CACHE_SEC = 21600;    // 6 год — максимум CacheService; далі читаємо з аркуша
const INVOICE_SCAN_ROWS = 6000;

function invoiceId_() {
  return 'INV-' + Utilities.formatDate(new Date(), TIMEZONE, 'yyyyMMdd') + '-' + Utilities.getUuid().slice(0, 8).toUpperCase();
}

// ---------- дія recognizeInvoice ----------
function handleRecognizeInvoice_(data, session) {
  requireIncoming_();
  const photo = data.photo;
  if (!photo || !/^data:image\//.test(String(photo.data || ''))) {
    throw fail_('BAD_REQUEST', 'Немає фото накладної');
  }
  const id = invoiceId_();
  const blobs = createBlobs_([photo], fileBaseName_('Invoice', id));
  if (!blobs.length) throw fail_('BAD_PHOTO', 'Фото накладної не читається');
  const link = saveBlobs_(blobs, FOLDERS.INCOMING);
  const inv = recognizeInvoiceBlob_(blobs[0], { id: id, link: link, who: session.journalName, device: data.deviceId });
  return { result: 'success', invoiceId: id, invoice: invoicePublic_(inv), photoLink: link, model: inv.model };
}

function requireIncoming_() {
  if (SECTIONS.indexOf('incoming') === -1) {
    throw fail_('WRONG_DEPLOYMENT', 'Накладні обслуговує розгортання з розділом «incoming». Це відповідає за: ' + SECTIONS.join(', ') + '.');
  }
}

/** Спільне для дії та черги: ШІ → нормалізація → аркуш → кеш → лист. */
function recognizeInvoiceBlob_(blob, meta) {
  const ai = aiAsk_([{ text: promptInvoice_() }, aiImagePartFromBlob_(blob)], { json: true });
  if (ai.data && ai.data['помилка']) {
    throw fail_('AI_UNREADABLE', 'Накладну не розпізнано: ' + ai.data['помилка']);
  }
  const inv = normalizeInvoice_(ai.data, meta, ai.model);
  writeInvoiceRows_(inv);
  cacheInvoice_(inv);
  mailInvoice_(inv, blob);
  logEvent_('info', 'invoice.ok', {
    actor: meta.who, device: meta.device, section: 'incoming',
    details: inv.id + ' № ' + (inv['номер'] || '?') + ', ' + (inv['постачальник'] || '?') + ', рядків: ' + inv['рядки'].length + ', модель ' + ai.model
  });
  return inv;
}

function str_(v) { return v === null || v === undefined ? null : String(v).trim() || null; }
function num_(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  const q = parseQty_(v);
  return q ? q.value : null;
}

function normalizeInvoice_(raw, meta, model) {
  raw = raw || {};
  const lines = Array.isArray(raw['рядки']) ? raw['рядки'] : [];
  return {
    id: meta.id, recognizedAt: now_(), controller: meta.who || '', photoLink: meta.link || '', model: model || '',
    'тип_документа': str_(raw['тип_документа']), 'номер': str_(raw['номер']), 'дата': str_(raw['дата']),
    'постачальник': str_(raw['постачальник']), 'єдрпоу_постачальника': str_(raw['єдрпоу_постачальника']),
    'покупець': str_(raw['покупець']), 'номер_ттн': str_(raw['номер_ттн']), 'авто_водій': str_(raw['авто_водій']),
    'рядки': lines.filter(function (l) { return l && (l['назва'] || l['кількість']); }).map(function (l, i) {
      return {
        'номер_рядка': num_(l['номер_рядка']) || (i + 1), 'назва': str_(l['назва']) || '', 'код_артикул': str_(l['код_артикул']),
        'од_виміру': str_(l['од_виміру']), 'кількість': num_(l['кількість']), 'ціна_без_пдв': num_(l['ціна_без_пдв']),
        'сума_без_пдв': num_(l['сума_без_пдв']), 'ставка_пдв': str_(l['ставка_пдв']), 'сума_пдв': num_(l['сума_пдв']), 'сума_з_пдв': num_(l['сума_з_пдв'])
      };
    }),
    'разом_без_пдв': num_(raw['разом_без_пдв']), 'пдв': num_(raw['пдв']), 'разом_з_пдв': num_(raw['разом_з_пдв'])
  };
}

/** Що бачить фронтенд: без службового. */
function invoicePublic_(inv) {
  const out = {};
  Object.keys(inv).forEach(function (k) { out[k] = inv[k]; });
  return out;
}

function cell_(v) { return v === null || v === undefined ? '' : v; }

function writeInvoiceRows_(inv) {
  const sheet = ensureSheet_(dataSpreadsheet_(), INVOICE_SHEET, INVOICE_HEADERS);
  const head = [inv.id, inv.recognizedAt, inv.controller, cell_(inv['тип_документа']), cell_(inv['номер']), cell_(inv['дата']),
    cell_(inv['постачальник']), cell_(inv['єдрпоу_постачальника']), cell_(inv['покупець'])];
  const tail = [cell_(inv['разом_без_пдв']), cell_(inv['пдв']), cell_(inv['разом_з_пдв']), inv.photoLink, inv.model, cell_(inv['номер_ттн']), cell_(inv['авто_водій'])];
  const lines = inv['рядки'].length ? inv['рядки'] : [{}];
  lines.forEach(function (l) {
    sheet.appendRow(head.concat([cell_(l['номер_рядка']), cell_(l['назва']), cell_(l['код_артикул']), cell_(l['од_виміру']), cell_(l['кількість']),
      cell_(l['ціна_без_пдв']), cell_(l['сума_без_пдв']), cell_(l['ставка_пдв']), cell_(l['сума_пдв']), cell_(l['сума_з_пдв'])], tail).map(sheetText_));
  });
}

function cacheInvoice_(inv) {
  try { CacheService.getScriptCache().put('inv_' + inv.id, JSON.stringify(inv), INVOICE_CACHE_SEC); } catch (e) { /* аркуш лишається */ }
}

/** Накладна за ID: кеш, інакше рядки аркуша «Накладні ШІ». null — не знайдено. */
function loadInvoice_(id) {
  id = String(id || '').trim();
  if (!id) return null;
  try {
    const hit = CacheService.getScriptCache().get('inv_' + id);
    if (hit) return JSON.parse(hit);
  } catch (e) { /* читаємо аркуш */ }
  const sheet = dataSpreadsheet_().getSheetByName(INVOICE_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return null;
  const last = sheet.getLastRow();
  const first = Math.max(2, last - INVOICE_SCAN_ROWS + 1);
  const rows = sheet.getRange(first, 1, last - first + 1, INVOICE_HEADERS.length).getValues()
    .filter(function (r) { return String(r[0]) === id; });
  if (!rows.length) return null;
  const h = rows[0];
  const inv = {
    id: id, recognizedAt: String(h[1]), controller: String(h[2]), photoLink: String(h[22] || ''), model: String(h[23] || ''),
    'тип_документа': str_(h[3]), 'номер': str_(h[4]), 'дата': str_(h[5]), 'постачальник': str_(h[6]), 'єдрпоу_постачальника': str_(h[7]),
    'покупець': str_(h[8]), 'номер_ттн': str_(h[24]), 'авто_водій': str_(h[25]),
    'рядки': rows.filter(function (r) { return String(r[10] || '').trim(); }).map(function (r, i) {
      return { 'номер_рядка': num_(r[9]) || (i + 1), 'назва': String(r[10]), 'код_артикул': str_(r[11]), 'од_виміру': str_(r[12]), 'кількість': num_(r[13]),
        'ціна_без_пдв': num_(r[14]), 'сума_без_пдв': num_(r[15]), 'ставка_пдв': str_(r[16]), 'сума_пдв': num_(r[17]), 'сума_з_пдв': num_(r[18]) };
    }),
    'разом_без_пдв': num_(h[19]), 'пдв': num_(h[20]), 'разом_з_пдв': num_(h[21])
  };
  cacheInvoice_(inv);
  return inv;
}

// ---------- лист на накладну ----------
function fmtNum_(v) { return v === null || v === undefined || v === '' ? '—' : String(v); }
function esc_(s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

function invoiceSubject_(inv) {
  return 'Накладна № ' + (inv['номер'] || '?') + ' від ' + (inv['дата'] || '?') + ', ' + (inv['постачальник'] || 'постачальник не розпізнаний');
}

function mailInvoice_(inv, blob) {
  const headRows = [['Тип документа', inv['тип_документа']], ['№ документа', inv['номер']], ['Дата', inv['дата']],
    ['Постачальник', inv['постачальник']], ['ЄДРПОУ', inv['єдрпоу_постачальника']], ['Покупець', inv['покупець']],
    ['№ ТТН', inv['номер_ттн']], ['Авто / водій', inv['авто_водій']], ['Розпізнав', inv.controller + ', ' + inv.recognizedAt], ['Модель ШІ', inv.model]];
  const cols = ['№', 'Товар', 'Код', 'Од.', 'К-сть', 'Ціна без ПДВ', 'Сума без ПДВ', 'ПДВ', 'Сума ПДВ', 'Сума з ПДВ'];
  const lineCells = function (l) {
    return [l['номер_рядка'], l['назва'], l['код_артикул'], l['од_виміру'], l['кількість'], l['ціна_без_пдв'], l['сума_без_пдв'], l['ставка_пдв'], l['сума_пдв'], l['сума_з_пдв']].map(fmtNum_);
  };
  let text = 'Розпізнані дані накладної (ШІ, перевірте за фото у вкладенні)\n\n';
  headRows.forEach(function (r) { text += r[0] + ': ' + fmtNum_(r[1]) + '\n'; });
  text += '\nРядки:\n';
  inv['рядки'].forEach(function (l) { text += '  ' + lineCells(l).join(' | ') + '\n'; });
  if (!inv['рядки'].length) text += '  (рядків не розпізнано)\n';
  text += '\nРазом без ПДВ: ' + fmtNum_(inv['разом_без_пдв']) + '\nПДВ: ' + fmtNum_(inv['пдв']) + '\nРазом з ПДВ: ' + fmtNum_(inv['разом_з_пдв']) + '\n';
  if (inv.photoLink) text += '\nФото в Drive: ' + inv.photoLink + '\nID: ' + inv.id + '\n';

  let html = '<div style="font-family:Arial,sans-serif;font-size:14px"><p>Розпізнані дані накладної (ШІ, перевірте за фото у вкладенні)</p><table cellpadding="4" style="border-collapse:collapse">';
  headRows.forEach(function (r) { html += '<tr><td style="color:#64748b">' + esc_(r[0]) + '</td><td><b>' + esc_(fmtNum_(r[1])) + '</b></td></tr>'; });
  html += '</table><br><table cellpadding="4" border="1" style="border-collapse:collapse;border-color:#cbd5e1"><tr>' +
    cols.map(function (c) { return '<th style="background:#e0f2f1">' + esc_(c) + '</th>'; }).join('') + '</tr>';
  inv['рядки'].forEach(function (l) { html += '<tr>' + lineCells(l).map(function (c) { return '<td>' + esc_(c) + '</td>'; }).join('') + '</tr>'; });
  if (!inv['рядки'].length) html += '<tr><td colspan="10">(рядків не розпізнано)</td></tr>';
  html += '</table><p>Разом без ПДВ: <b>' + esc_(fmtNum_(inv['разом_без_пдв'])) + '</b> · ПДВ: <b>' + esc_(fmtNum_(inv['пдв'])) + '</b> · Разом з ПДВ: <b>' + esc_(fmtNum_(inv['разом_з_пдв'])) + '</b></p>' +
    (inv.photoLink ? '<p><a href="' + esc_(inv.photoLink) + '">Фото в Drive</a> · ID ' + esc_(inv.id) + '</p>' : '') + '</div>';

  sendMail_(invoiceSubject_(inv), text, blob ? [blob] : [], 'incoming', '', 'Накладні', html);
}

// ---------- дія checkAgainstInvoice ----------
function handleCheckAgainstInvoice_(data) {
  requireIncoming_();
  const inv = loadInvoice_(data.invoiceId);
  if (!inv) throw fail_('NO_INVOICE', 'Накладну не знайдено: ' + (data.invoiceId || '(порожньо)'));
  const res = checkRecordAgainstInvoice_(inv, data);
  res.result = 'success';
  return res;
}

/**
 * Звірка запису з накладною. Повертає { ok, mismatches:[{field, entered, invoice}],
 * lineIndex, line, model }. Рядок товару підбирає ШІ — назви в нас і в
 * постачальника різні. Збій ШІ піднімається нагору: тоді перевірка «не виконана».
 */
function checkRecordAgainstInvoice_(inv, rec) {
  const mismatches = [];
  const supplier = String(rec.supplier || '').trim();
  const docNum = String(rec.docNum || '').trim();
  const product = String(rec.product || '').trim();
  const quantity = String(rec.quantity || '').trim();

  if (supplier && !sameSupplier_(supplier, inv['постачальник'])) {
    mismatches.push({ field: 'Постачальник', entered: supplier, invoice: inv['постачальник'] || '—' });
  }
  if (docNum && !(sameDocNum_(docNum, inv['номер']) || sameDocNum_(docNum, inv['номер_ттн']))) {
    mismatches.push({ field: '№ Документа', entered: docNum, invoice: inv['номер'] || inv['номер_ттн'] || '—' });
  }

  let lineIndex = 0, line = null, model = '';
  const lines = inv['рядки'] || [];
  if (product) {
    if (!lines.length) {
      mismatches.push({ field: 'Товар', entered: product, invoice: 'рядків у накладній не розпізнано' });
    } else {
      const m = matchInvoiceLine_(inv, product, quantity);
      model = m.model;
      if (m.index) { lineIndex = m.index; line = lines[m.index - 1]; }
      else mismatches.push({ field: 'Товар', entered: product, invoice: 'такого рядка в накладній немає' + (m.note ? ' (' + m.note + ')' : '') });
    }
  }
  if (line && quantity) {
    if (line['кількість'] === null || line['кількість'] === undefined) {
      // кількість у рядку не розпізнана — порівнювати нема з чим
    } else if (!sameQty_(quantity, line['кількість'], line['од_виміру'])) {
      mismatches.push({ field: 'Кількість', entered: quantity, invoice: fmtNum_(line['кількість']) + (line['од_виміру'] ? ' ' + line['од_виміру'] : '') });
    }
  }
  return { ok: mismatches.length === 0, mismatches: mismatches, lineIndex: lineIndex, line: line, model: model };
}

/** Рядок накладної для товару: ШІ повертає індекс (1-based) або null. */
function matchInvoiceLine_(inv, product, quantity) {
  const lines = inv['рядки'] || [];
  if (lines.length === 1) return { index: 1, model: '', note: '' };   // єдиний рядок — зіставляти нема що
  const ai = aiAsk_([{ text: promptMatchLine_(product, quantity, lines) }], { json: true });
  const idx = parseInt(ai.data && ai.data['індекс'], 10);
  if (idx >= 1 && idx <= lines.length) return { index: idx, model: ai.model, note: ai.data['впевненість'] || '' };
  return { index: 0, model: ai.model, note: ai.data && ai.data['пояснення'] ? trimText_(ai.data['пояснення'], 120) : '' };
}

/** Текст для колонки «Перевірка з накладною» і для листа. */
function formatInvoiceCheck_(check) {
  check = check || {};
  const status = String(check.status || 'pending');
  const lineNote = check.lineIndex ? ' (рядок ' + check.lineIndex + ')' : '';
  if (status === 'ok') return '✅' + lineNote;
  if (status === 'mismatch') {
    const list = (check.mismatches || []).map(function (m) { return m.field + ' — введено «' + m.entered + '», у накладній «' + m.invoice + '»'; }).join('; ');
    return '⚠️ розбіжності' + lineNote + ': ' + list + (check.comment ? ' · коментар контролера: ' + check.comment : '');
  }
  return '⏳ не виконана' + (check.reason ? ' (' + check.reason + ')' : '');
}
