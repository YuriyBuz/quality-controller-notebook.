// =========================================================================
//  ВХІДНИЙ КОНТРОЛЬ: ПРИЙМАННЯ ЗА НАКЛАДНОЮ З КІЛЬКОМА ПОЗИЦІЯМИ
//
//  Потік сторінки (бекенд 3.2.0+):
//   1. recognizeInvoice   — фото накладної → дані накладної (Invoice.gs).
//   2. matchInvoiceLines  — рядки накладної → товари нашого довідника (ШІ).
//   3. checkPosition      — фото маркування і документа якості позиції →
//                           Drive + ШІ: що на фото, партія, дати, вердикт.
//   4. запис type=incoming з positions[] — рядок на позицію в «Вхідний
//      контроль» і ОДИН лист на все приймання.
//  Якщо на пристрої ШІ не встиг (офлайн, збій), рядки лягають з «⏳», черга
//  (Verify.gs) довершує звірку, і тоді ж іде той самий один лист.
// =========================================================================
const FILE_VERSION_INCOMING = '3.3.2';   // версія цього файлу; /exec і selfTest() звіряють усі файли з CODE_VERSION

const INCOMING_SHEET = 'Вхідний контроль';
const ACCEPT_MAIL_MAX_WAIT_MIN = 90;              // довше лист не чекає черги ШІ
const ACCEPT_MAIL_GIVE_UP_MIN = 24 * 60;          // лист, що не йде добу (квота, адреси), — «❌ не надіслано»
const MAIL_RETRY_MARK = '⏳ повтор листа: не надіслано';
const MAIL_ATTACH_LIMIT = 20 * 1024 * 1024;       // Gmail приймає 25 МБ, лишаємо запас
const CATEGORY_LABELS = { raw: 'Сировина', packaging: 'Тара', label: 'Етикетка' };

function str2_(v) { return v === null || v === undefined ? '' : String(v).trim(); }
function arr_(v) { return Array.isArray(v) ? v.filter(function (x) { return x !== null && x !== undefined && x !== ''; }) : []; }

// ---------- довідник товарів для зіставлення ----------
function incomingCatalog_() {
  const book = dataSpreadsheet_();
  const out = {};
  ['raw', 'packaging', 'label'].forEach(function (k) {
    try { out[k] = readCatalogList_(book, CATALOG_CONFIG[k]) || []; } catch (e) { out[k] = []; }
  });
  return out;
}

function findCatalogItem_(catalog, text, cat) {
  const norm = function (s) { return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim(); };
  const t = norm(text);
  if (!t) return null;
  const order = cat ? [cat].concat(['raw', 'packaging', 'label'].filter(function (k) { return k !== cat; })) : ['raw', 'packaging', 'label'];
  for (let i = 0; i < order.length; i++) {
    const list = catalog[order[i]] || [];
    for (let j = 0; j < list.length; j++) if (norm(list[j]) === t) return { cat: order[i], item: list[j] };
  }
  return null;
}

/** Рядки накладної → { matches: [{ line, category, product, confidence }], model }. */
function matchLinesToCatalog_(lines) {
  if (!lines || !lines.length) return { matches: [], model: '' };
  const catalog = incomingCatalog_();
  const ai = aiAsk_([{ text: promptMatchCatalog_(lines, catalog) }], { json: true });
  const got = (ai.data && ai.data['позиції']) || [];
  const matches = lines.map(function (l, i) {
    const g = got.filter(function (x) { return parseInt(x && x['рядок'], 10) === i + 1; })[0] || {};
    let cat = ['raw', 'packaging', 'label'].indexOf(g['категорія']) !== -1 ? g['категорія'] : null;
    let product = null;
    // товар має бути дослівно з довідника — інакше ШІ щось вигадав
    const found = g['товар'] ? findCatalogItem_(catalog, g['товар'], cat) : null;
    if (found) { product = found.item; cat = found.cat; }
    return { line: i + 1, category: cat, product: product, confidence: product ? String(g['впевненість'] || '') : '' };
  });
  return { matches: matches, model: ai.model };
}

function handleMatchInvoiceLines_(data) {
  requireIncoming_();
  const inv = loadInvoice_(data.invoiceId);
  if (!inv) throw fail_('NO_INVOICE', 'Накладну не знайдено: ' + (data.invoiceId || '(порожньо)'));
  const res = matchLinesToCatalog_(inv['рядки']);
  return { result: 'success', version: CODE_VERSION, invoiceId: inv.id, matches: res.matches, model: res.model };
}

/** Наступний внутрішній номер партії сировини: найбільший серед останніх записів + 1. */
function suggestRawBatch_() {
  try {
    const sheet = dataSpreadsheet_().getSheetByName(INCOMING_SHEET);
    if (!sheet || sheet.getLastRow() < 2) return null;
    const last = sheet.getLastRow(), first = Math.max(2, last - 399);
    const vals = sheet.getRange(first, 7, last - first + 1, 2).getValues();   // G Категорія, H Партія
    let max = 0;
    vals.forEach(function (r) {
      const b = String(r[1] === null || r[1] === undefined ? '' : r[1]).trim();
      if (String(r[0]).trim() === 'raw' && /^\d{3,7}$/.test(b)) max = Math.max(max, parseInt(b, 10));
    });
    return max ? max + 1 : null;
  } catch (e) { return null; }
}

// ---------- фото: посилання лишаємо, нові зберігаємо ----------
function savePhotoList_(list, prefix, objectName) {
  const links = [];
  arr_(list).forEach(function (p) {
    if (p && p.link && /^https?:\/\//.test(p.link)) { links.push(String(p.link)); return; }
    if (typeof p === 'string' && /^https?:\/\//.test(p)) { links.push(p); return; }
    if (p && p.data) {
      const blobs = createBlobs_([p], fileBaseName_(prefix, objectName));
      const link = saveBlobs_(blobs, FOLDERS.INCOMING);
      if (/^https?:\/\//.test(link)) links.push(link);
      else logEvent_('error', 'photo.saveFailed', { section: 'incoming', details: prefix + ': ' + link });
    }
  });
  return links;
}

// ---------- дія checkPosition ----------
function lineForAi_(line) {
  return line ? { назва: line['назва'], код: line['код_артикул'], кількість: line['кількість'], од: line['од_виміру'] } : null;
}

function handleCheckPosition_(data, session) {
  requireIncoming_();
  const inv = data.invoiceId ? loadInvoice_(data.invoiceId) : null;
  const lineIndex = parseInt(data.lineIndex, 10) || 0;
  const line = inv && lineIndex ? (inv['рядки'][lineIndex - 1] || null) : null;
  const name = str2_(data.product) || (line && line['назва']) || 'позиція';
  const docsAbsent = !!data.docsAbsent;
  const marking = savePhotoList_(data.marking, 'Incoming_Marking', name);
  const docs = docsAbsent ? [] : savePhotoList_(data.docs, 'Incoming_Docs', name);
  if (!marking.length) throw fail_('BAD_REQUEST', 'Немає фото маркування');

  // Фото вже на Drive. Якщо далі щось впаде (ШІ, старий файл проєкту) — посилання все одно
  // повертаємо: сторінка шле їх далі, а не вантажить ті самі знімки вдруге
  // (на тесті 3.3.0 зі старим Ai.gs так набралось 120 зайвих файлів)
  let ai, docBlobs, markBlobs;
  try {
    // Спільний документ на кілька товарів буває довшим — до 6 сторінок
    docBlobs = docs.slice(0, 6).map(driveBlob_).filter(Boolean);
    markBlobs = marking.slice(0, 3).map(driveBlob_).filter(Boolean);
    const parts = [{ text: promptPositionDocs_({ docPages: docBlobs.length, markingPhotos: markBlobs.length, product: name, invoiceLine: lineForAi_(line), commonDoc: !!data.commonDoc }) }]
      .concat(docBlobs.map(aiImagePartFromBlob_)).concat(markBlobs.map(aiImagePartFromBlob_));
    ai = aiAsk_(parts, { json: true });
  } catch (e) {
    const msg = String((e && e.message) || e);
    logEvent_('error', 'position.checkFailed', { actor: session.name, device: data.deviceId, section: 'incoming',
      details: (data.invoiceId || '-') + ' рядок ' + (lineIndex || '-') + ': ' + msg });
    return { result: 'success', version: CODE_VERSION, marking: marking, docs: docs, aiError: msg };
  }
  const ctx = { line: line, product: name, entered: { prodDate: data.prodDate, expDate: data.expDate },
                docPages: docBlobs.length, markingPhotos: markBlobs.length, docsAbsent: docsAbsent };
  const r = evaluateDocsCheck_(ai.data, ctx);
  logEvent_('info', 'position.check', { actor: session.name, device: data.deviceId, section: 'incoming',
    details: (data.invoiceId || '-') + ' рядок ' + (lineIndex || '-') + ': ' + docsCheckText_(r, docsAbsent) + ' · ' + ai.model });
  return {
    result: 'success', version: CODE_VERSION, marking: marking, docs: docs, extraction: ai.data, model: ai.model,
    check: { status: r.status, text: docsCheckText_(r, docsAbsent), mismatches: r.mismatches },
    suggest: { batch: r.batch || '', prodDate: r.prodIso || '', expDate: r.expIso || '', expComputed: !!r.expComputed, expNote: r.expNote || '' }
  };
}

// ---------- запис приймання ----------
/** Нова сторінка шле positions[]; стара (до 3.2) — один товар полями верхнього рівня. */
function normalizeIncoming_(d) {
  const id = str2_(d.acceptanceId || d.recordId) || Utilities.getUuid();
  const header = { time: str2_(d.time), supplier: str2_(d.supplier), docNum: str2_(d.docNum) };
  const common = {
    id: id, header: header, files: normalizeFiles_(d), invoiceId: str2_(d.invoiceId),
    invoicePhotoLink: str2_(d.invoicePhotoLink), invoicePhoto: d.invoicePhoto && d.invoicePhoto.data ? d.invoicePhoto : null
  };
  if (Array.isArray(d.positions)) {
    const tr = d.transport || {};
    // Один документ якості на всі позиції (3.3.0): приходить раз, зберігається раз
    const commonDocs = arr_(d.commonDocs);
    const positions = d.positions.filter(function (p) { return p && !p.excluded; }).map(function (p, i) {
      const cp = p.cpPhotos || {};
      const docs = arr_(p.docs);
      const docsCommon = !!p.docsCommon && !docs.length && commonDocs.length > 0;
      return {
        n: i + 1, lineIndex: parseInt(p.lineIndex, 10) || 0,
        product: str2_(p.product), category: str2_(p.category), batch: str2_(p.batch), quantity: str2_(p.quantity),
        prodDate: str2_(p.prodDate), expDate: str2_(p.expDate),
        checkPackage: str2_(p.checkPackage), checkMarking: str2_(p.checkMarking), checkDocs: str2_(p.checkDocs), checkOrganoleptic: str2_(p.checkOrganoleptic),
        comment: str2_(p.comment), docsAbsent: !!p.docsAbsent || (str2_(p.checkDocs).indexOf('❌') !== -1 && !docs.length && !docsCommon),
        marking: arr_(p.marking), docs: docs, docsCommon: docsCommon, cp: { package: arr_(cp.package), organoleptic: arr_(cp.organoleptic) },
        extraction: p.extraction && typeof p.extraction === 'object' ? p.extraction : null, edits: arr_(p.edits)
      };
    });
    return Object.assign(common, {
      legacy: false, rowIds: positions.map(function (p, i) { return id + '/' + (i + 1); }),
      transport: { check: str2_(tr.check || d.checkTransport), photos: arr_(tr.photos) },
      positions: positions, comment: str2_(d.comment), headerEdits: arr_(d.headerEdits), excluded: arr_(d.excludedLines),
      commonDocs: positions.some(function (p) { return p.docsCommon && !p.docsAbsent; }) ? commonDocs : []
    });
  }
  const cp = d.cpPhotos || {};
  const docs = arr_(cp.docs);
  return Object.assign(common, {
    legacy: true, rowIds: [id], transport: { check: str2_(d.checkTransport), photos: arr_(cp.transport) },
    positions: [{
      n: 1, lineIndex: (d.invoiceCheck && parseInt(d.invoiceCheck.lineIndex, 10)) || 0,
      product: str2_(d.product), category: str2_(d.category), batch: str2_(d.batch), quantity: str2_(d.quantity),
      prodDate: str2_(d.prodDate), expDate: str2_(d.expDate),
      checkPackage: str2_(d.checkPackage), checkMarking: str2_(d.checkMarking), checkDocs: str2_(d.checkDocs), checkOrganoleptic: str2_(d.checkOrganoleptic),
      comment: str2_(d.comment), docsAbsent: str2_(d.checkDocs).indexOf('❌') !== -1 && !docs.length,
      marking: arr_(cp.marking), docs: docs, cp: { package: arr_(cp.package), organoleptic: arr_(cp.organoleptic) },
      extraction: null, edits: [], legacyInvoiceCheck: d.invoiceCheck || null
    }],
    comment: '', headerEdits: [], excluded: []
  });
}

function formatEdits_(list, prefix) {
  return arr_(list).filter(function (e) { return e && e.field; }).map(function (e) {
    const ai = str2_(e.ai), now = str2_(e.now);
    return (prefix || '') + e.field + ': ШІ «' + (ai || '—') + '» → «' + (now || '—') + '»';
  }).join('; ');
}

/** «Перевірка з накладною» для позиції — без ШІ, рядок уже відомий. */
function positionInvoiceCheck_(acc, p, inv, line) {
  if (p.legacyInvoiceCheck) return formatInvoiceCheck_(p.legacyInvoiceCheck);
  if (!inv) return acc.invoiceId ? '⏳ не виконана (накладну ' + acc.invoiceId + ' не знайдено)' : '⏳ не виконана (накладну не розпізнано)';
  if (!p.lineIndex || !line) return '⚠️ позиції немає в накладній (додано вручну)';
  const mm = [];
  if (acc.header.supplier && inv['постачальник'] && !sameSupplier_(acc.header.supplier, inv['постачальник'])) {
    mm.push({ field: 'Постачальник', entered: acc.header.supplier, invoice: inv['постачальник'] });
  }
  if (acc.header.docNum && (inv['номер'] || inv['номер_ттн']) && !(sameDocNum_(acc.header.docNum, inv['номер']) || sameDocNum_(acc.header.docNum, inv['номер_ттн']))) {
    mm.push({ field: '№ Документа', entered: acc.header.docNum, invoice: inv['номер'] || inv['номер_ттн'] });
  }
  const lineText = (line['назва'] || '') + ' ' + (line['код_артикул'] || '');
  if (p.product && !sameArticle_(p.product, lineText)) {
    mm.push({ field: 'Артикул товару', entered: articleCodes_(p.product).join(', '), invoice: articleCodes_(lineText).join(', ') });
  }
  if (p.quantity && line['кількість'] !== null && line['кількість'] !== undefined && !sameQty_(p.quantity, line['кількість'], line['од_виміру'])) {
    mm.push({ field: 'Кількість', entered: p.quantity, invoice: fmtNum_(line['кількість']) + (line['од_виміру'] ? ' ' + line['од_виміру'] : '') });
  }
  return formatInvoiceCheck_({ status: mm.length ? 'mismatch' : 'ok', lineIndex: p.lineIndex, mismatches: mm });
}

/** «Звірка документів ШІ» і колонки AB–AD для позиції. */
function positionDocsCheck_(p, line, docs, marking) {
  if (p.extraction && marking.length) {
    const r = evaluateDocsCheck_(p.extraction, { line: line, product: p.product, entered: { prodDate: p.prodDate, expDate: p.expDate },
      docPages: docs.length, markingPhotos: marking.length, docsAbsent: p.docsAbsent });
    return { text: docsCheckText_(r, p.docsAbsent), batch: r.batch || '', prod: r.prodDate || '', exp: r.expDate || '' };
  }
  if (!marking.length && !docs.length) {
    return { text: p.docsAbsent || p.checkDocs.indexOf('❌') !== -1 ? '❌ документ якості відсутній' : '⚠️ немає фото документа якості', batch: '', prod: '', exp: '' };
  }
  return { text: p.docsAbsent && !marking.length ? '❌ документ якості відсутній' : '⏳ в черзі', batch: '', prod: '', exp: '' };
}

/** Рядок ще чекає ШІ (черга його довершить). */
function rowPending_(aa, z, hasInvoiceSource) {
  aa = String(aa || ''); z = String(z || '');
  const aaPending = aa.indexOf('⏳') === 0 || (aa.indexOf('⚠️ помилка ШІ') === 0 && !isFinal_(aa));
  const zPending = z.indexOf('⏳') === 0 && hasInvoiceSource && attemptOf_(z) < VERIFY_MAX_ATTEMPTS;
  return aaPending || zPending;
}

function headerIndex_(sheet) {
  const h = {};
  sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].forEach(function (name, i) {
    const k = String(name).trim(); if (k && h[k] === undefined) h[k] = i;
  });
  return h;
}

function writeIncoming_(data, session) {
  const acc = normalizeIncoming_(data);
  if (!acc.positions.length) throw fail_('BAD_REQUEST', 'У прийманні немає жодної позиції');
  const config = journals_().incoming;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw fail_('BUSY', 'Сервер зайнятий іншим записом. Спробуйте ще раз.');

  let view = null, pending = false, rows = [], meta = null, sheet = null, mailCol = 0;
  const rowNums = [];
  try {
    const book = dataSpreadsheet_();
    sheet = ensureSheet_(book, config.sheet, config.headers);
    const colRecordId = ensureColumn_(sheet, 'recordId');
    const colEmpId = ensureColumn_(sheet, 'emp_id');
    const cols = {};
    config.extra.forEach(function (name) { cols[name] = ensureColumn_(sheet, name); });

    if (alreadyWritten_(sheet, acc.rowIds[0], colRecordId)) {
      logEvent_('info', 'write.duplicate', { actor: session.name, section: 'incoming', details: 'recordId ' + acc.rowIds[0] });
      return { result: 'success', duplicate: true };
    }

    const who = session.journalName;
    const inv = acc.invoiceId ? loadInvoice_(acc.invoiceId) : null;
    const objectName = acc.header.supplier || 'приймання';
    const invoiceLink = acc.invoicePhotoLink || (acc.invoicePhoto ? savePhotoList_([acc.invoicePhoto], 'Incoming_Invoice', objectName)[0] || '' : '');
    const gallery = saveBlobs_(createBlobs_(acc.files, fileBaseName_(config.filePrefix, objectName)), config.folder);
    const transportLinks = savePhotoList_(acc.transport.photos, 'Incoming_CP_transport', objectName);
    const commonDocLinks = acc.commonDocs && acc.commonDocs.length ? savePhotoList_(acc.commonDocs, 'Incoming_Docs', objectName) : [];
    const headerEdits = formatEdits_(acc.headerEdits, 'Шапка · ');
    const aiOn = aiEnabled_();
    const width = Math.max(colRecordId, colEmpId, Math.max.apply(null, config.extra.map(function (n) { return cols[n]; })));

    rows = acc.positions.map(function (p, i) {
      const line = inv && p.lineIndex ? (inv['рядки'][p.lineIndex - 1] || null) : null;
      const docs = p.docsCommon ? (p.docsAbsent ? [] : commonDocLinks) : savePhotoList_(p.docs, 'Incoming_Docs', p.product);
      const marking = savePhotoList_(p.marking, 'Incoming_Marking', p.product);
      const cpPackage = savePhotoList_(p.cp.package, 'Incoming_CP_package', p.product);
      const cpOrgano = savePhotoList_(p.cp.organoleptic, 'Incoming_CP_organoleptic', p.product);
      const cpText = [['Транспорт', transportLinks], ['Пакування', cpPackage], ['Органолептика', cpOrgano]]
        .filter(function (x) { return x[1].length; }).map(function (x) { return x[0] + ': ' + x[1].join('; '); }).join('\n');
      const docsRes = positionDocsCheck_(p, line, docs, marking);
      const z = positionInvoiceCheck_(acc, p, inv, line);
      const comment = [p.comment, acc.comment ? 'загальний: ' + acc.comment : ''].filter(Boolean).join(' · ');
      const edits = [headerEdits, formatEdits_(p.edits)].filter(Boolean).join('; ');
      const base = config.row({
        time: acc.header.time, supplier: acc.header.supplier, docNum: acc.header.docNum, product: p.product, category: p.category,
        batch: p.batch, quantity: p.quantity, prodDate: p.prodDate, expDate: p.expDate, checkTransport: acc.transport.check,
        checkPackage: p.checkPackage, checkMarking: p.checkMarking, checkDocs: p.checkDocs, checkOrganoleptic: p.checkOrganoleptic, comment: comment
      }, who, gallery);
      const row = base.slice();
      while (row.length < width) row.push('');
      row[colRecordId - 1] = acc.rowIds[i];
      row[colEmpId - 1] = session.id;
      const put = function (name, value) { if (cols[name]) row[cols[name] - 1] = value; };
      put('Фото накладної', invoiceLink); put('Фото документа якості', docs.join('; ')); put('Фото маркування', marking.join('; '));
      put('Фото контрольних точок', cpText); put('ID накладної', inv ? inv.id : acc.invoiceId);
      put('Перевірка з накладною', z); put('Звірка документів ШІ', docsRes.text);
      put('Партія виробника (ШІ)', docsRes.batch); put('Дата виробництва (ШІ)', docsRes.prod); put('Придатний до (ШІ)', docsRes.exp);
      put('ID приймання', acc.id); put('Правки контролера', edits);
      if (aiOn && rowPending_(docsRes.text, z, !!(inv || acc.invoiceId || invoiceLink))) pending = true;
      return row;
    });
    const mailCell = pending ? '⏳ після звірки ШІ' : '✅ надіслано ' + now_();
    mailCol = cols['Лист'] || 0;
    rows.forEach(function (row) {
      if (mailCol) row[mailCol - 1] = mailCell;
      sheet.appendRow(row.map(sheetText_));
      rowNums.push(sheet.getLastRow());
    });
    markWritten_(acc.rowIds[0]);

    meta = { id: acc.id, at: Date.now(), excluded: acc.excluded.map(function (e) { return { line: e.lineIndex || e.line, name: str2_(e.name), reason: str2_(e.reason) }; }).slice(0, 30) };
    if (pending) {
      try { PropertiesService.getScriptProperties().setProperty('acc_' + acc.id, JSON.stringify(meta).slice(0, 8500)); } catch (e) { /* лист піде без списку виключених рядків */ }
    } else {
      view = acceptanceViewFromRows_(rows, headerIndex_(sheet), meta);
    }
    logEvent_('info', 'write.ok', { actor: session.name, device: data.deviceId, section: 'incoming',
      details: 'позицій: ' + rows.length + ', лист: ' + (pending ? 'після звірки ШІ' : 'надіслано') + ', ID ' + acc.id });
  } finally {
    lock.releaseLock();
  }
  // Лист — поза блокуванням: читання фото з Drive і відправка займають секунди
  let mail = pending ? 'deferred' : 'sent';
  if (view) {
    let sent = false;
    try { sent = sendAcceptanceMail_(view); } catch (e) { logEvent_('error', 'mail.acceptanceFailed', { section: 'incoming', details: 'ID ' + acc.id + ': ' + e }); }
    if (!sent) {
      // Записи вже в таблиці; лист не пішов (квота, адреси, збій) — колонка «Лист» не бреше, а черга повторить
      mail = 'retry';
      try { PropertiesService.getScriptProperties().setProperty('acc_' + acc.id, JSON.stringify(meta).slice(0, 8500)); } catch (e) { /* без списку виключених */ }
      if (mailCol) rowNums.forEach(function (r) { sheet.getRange(r, mailCol).setValue(sheetText_(MAIL_RETRY_MARK)); });
    }
  }
  return { result: 'success', section: 'incoming', employee: session.journalName, rows: rows.length, mail: mail };
}

// ---------- один лист на приймання ----------
function cellStr_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') {
    v = sheetDate_(v);
    const hasTime = Utilities.formatDate(v, TIMEZONE, 'HH:mm:ss') !== '00:00:00';
    return Utilities.formatDate(v, TIMEZONE, hasTime ? 'dd.MM.yyyy HH:mm' : 'dd.MM.yyyy');
  }
  return v === null || v === undefined ? '' : String(v);
}
function humanDate_(v) {
  const s = cellStr_(v);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? m[3] + '.' + m[2] + '.' + m[1] : s;
}

function acceptanceViewFromRows_(rows, h, meta) {
  const g = function (r, name) { const i = h[name]; return i === undefined ? '' : cellStr_(r[i]).trim(); };
  const first = rows[0];
  const invId = g(first, 'ID накладної');
  let inv = null;
  try { inv = invId ? loadInvoice_(invId) : null; } catch (e) { inv = null; }
  return {
    id: g(first, 'ID приймання') || g(first, 'recordId'), time: g(first, 'Час'), controller: g(first, 'Контролер'),
    supplier: g(first, 'Постачальник'), docNum: g(first, '№ Документа'), transport: g(first, 'Транспорт'),
    invoice: inv, invoiceLink: g(first, 'Фото накладної'), galleryLinks: splitLinks_(g(first, 'Фото')), meta: meta || {},
    positions: rows.map(function (r, i) {
      return {
        n: i + 1, product: g(r, 'Товар'), category: g(r, 'Категорія'), batch: g(r, 'Партія'), quantity: g(r, 'Кількість'),
        prodDate: humanDate_(r[h['Вироблено']]), expDate: humanDate_(r[h['Придатний до']]),
        package: g(r, 'Пакування'), marking: g(r, 'Маркування'), docs: g(r, 'Документи'), organoleptic: g(r, 'Органолептика'),
        comment: g(r, 'Коментар'), invoiceCheck: g(r, 'Перевірка з накладною'), verify: g(r, 'Звірка документів ШІ'),
        mBatch: g(r, 'Партія виробника (ШІ)'), mProd: g(r, 'Дата виробництва (ШІ)'), mExp: g(r, 'Придатний до (ШІ)'),
        edits: g(r, 'Правки контролера'), docsLinks: splitLinks_(g(r, 'Фото документа якості')),
        markingLinks: splitLinks_(g(r, 'Фото маркування')), cpLinks: g(r, 'Фото контрольних точок').match(/https?:\/\/[^\s;,]+/g) || []
      };
    })
  };
}

function acceptanceAttention_(v) {
  if (/❌/.test(v.transport)) return true;
  return v.positions.some(function (p) {
    return /❌/.test(p.package + p.marking + p.docs + p.organoleptic) || /^(❌|⚠️)/.test(p.verify) || /^⚠️/.test(p.invoiceCheck);
  });
}

/** Кілька позицій із тими самими фото документа якості — документ один на всі. */
function acceptanceCommonDoc_(v) {
  const first = v.positions[0] && v.positions[0].docsLinks.join(' ');
  return v.positions.length > 1 && !!first && v.positions.every(function (p) { return p.docsLinks.join(' ') === first; });
}

function sendAcceptanceMail_(v) {
  const inv = v.invoice;
  const docDate = inv && inv['дата'] ? ' від ' + inv['дата'] : '';
  const attention = acceptanceAttention_(v);
  const commonDoc = acceptanceCommonDoc_(v);
  const subject = (attention ? '⚠️ УВАГА! ' : '') + 'QC Приймання: ' + (v.supplier || '—') + ', № ' + (v.docNum || '—') + docDate +
    ' · ' + v.positions.length + ' ' + (v.positions.length === 1 ? 'позиція' : (v.positions.length < 5 ? 'позиції' : 'позицій'));

  // --- текст ---
  let text = 'ПРИЙМАННЯ: вхідний контроль\n';
  text += 'Дата приймання: ' + (v.time || '—') + ' · Контролер: ' + (v.controller || '—') + '\n';
  text += 'Постачальник: ' + (v.supplier || '—') + (inv && inv['постачальник'] ? ' (у накладній: ' + inv['постачальник'] + (inv['єдрпоу_постачальника'] ? ', ЄДРПОУ ' + inv['єдрпоу_постачальника'] : '') + ')' : '') + '\n';
  text += 'Документ: № ' + (v.docNum || '—') + docDate + (inv && inv['тип_документа'] ? ' (' + inv['тип_документа'] + ')' : '') + '\n';
  text += 'Транспорт: ' + (v.transport || '—') + '\n';
  if (commonDoc) text += 'Документ якості: один на всі позиції\n';
  text += 'Позицій: ' + v.positions.length + '\n\n';
  v.positions.forEach(function (p) {
    text += p.n + '. ' + (p.product || '—') + '\n';
    text += '   ' + (CATEGORY_LABELS[p.category] || p.category || '') + ' · Партія: ' + (p.batch || '—') + ' · Кількість: ' + (p.quantity || '—') + '\n';
    text += '   Вироблено: ' + (p.prodDate || '—') + ' · Придатний до: ' + (p.expDate || '—') + ' · Партія виробника: ' + (p.mBatch || '—') + '\n';
    text += '   Пакування: ' + (p.package || '—') + ' · Маркування: ' + (p.marking || '—') + ' · Документи: ' + (p.docs || '—') + ' · Органолептика: ' + (p.organoleptic || '—') + '\n';
    text += '   Звірка документів ШІ: ' + (p.verify || '—') + '\n';
    text += '   Перевірка з накладною: ' + (p.invoiceCheck || '—') + '\n';
    if (p.edits) text += '   Правки контролера: ' + p.edits + '\n';
    if (p.comment) text += '   Коментар: ' + p.comment + '\n';
    text += '\n';
  });
  const excluded = (v.meta && v.meta.excluded) || [];
  if (excluded.length) {
    text += 'Не включено в приймання:\n';
    excluded.forEach(function (e) { text += '  рядок ' + (e.line || '?') + ': ' + (e.name || '') + (e.reason ? ' — ' + e.reason : '') + '\n'; });
    text += '\n';
  }

  // --- вкладення: накладна, документи, маркування, точки, фото звіту — поки влазить ---
  const order = [], seen = {};
  const push = function (link) { if (link && !seen[link]) { seen[link] = 1; order.push(link); } };
  push(v.invoiceLink);
  v.positions.forEach(function (p) { p.docsLinks.forEach(push); p.markingLinks.forEach(push); });
  v.positions.forEach(function (p) { p.cpLinks.forEach(push); });
  v.galleryLinks.forEach(push);
  const blobs = [], overflow = [];
  let total = 0;
  order.forEach(function (link) {
    let blob = null;
    try { blob = driveBlob_(link); } catch (e) { blob = null; }
    const size = blob ? blob.getBytes().length : 0;
    if (blob && total + size <= MAIL_ATTACH_LIMIT) { blobs.push(blob); total += size; }
    else overflow.push(link);
  });
  if (overflow.length) text += 'Фото, що не вмістилися в лист (Drive):\n' + overflow.join('\n') + '\n';
  text += '\nID приймання: ' + (v.id || '—') + (inv ? ' · ID накладної: ' + inv.id : '') + '\n';

  // --- HTML ---
  const td = function (s, extra) { return '<td style="border:1px solid #cbd5e1;padding:5px 7px;vertical-align:top' + (extra || '') + '">' + esc_(s || '—') + '</td>'; };
  const th = function (s) { return '<th style="border:1px solid #cbd5e1;padding:5px 7px;background:#e0f2f1;text-align:left">' + esc_(s) + '</th>'; };
  const mark = function (s) { return /❌/.test(s) ? ';color:#b91c1c;font-weight:bold' : (/⚠️|⏳/.test(s) ? ';color:#b45309' : ''); };
  let html = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#0f172a">';
  html += '<h3 style="margin:0 0 8px">Приймання: вхідний контроль</h3><table cellpadding="3" style="border-collapse:collapse;margin-bottom:12px">';
  [['Дата приймання', v.time], ['Контролер', v.controller],
   ['Постачальник', (v.supplier || '—') + (inv && inv['постачальник'] ? ' (у накладній: ' + inv['постачальник'] + ')' : '')],
   ['Документ', '№ ' + (v.docNum || '—') + docDate + (inv && inv['тип_документа'] ? ' · ' + inv['тип_документа'] : '')],
   ['ЄДРПОУ постачальника', inv && inv['єдрпоу_постачальника']], ['Транспорт', v.transport]].concat(commonDoc ? [['Документ якості', 'один на всі позиції']] : []).concat([['Позицій', String(v.positions.length)]])
    .forEach(function (r) { html += '<tr><td style="color:#64748b;padding-right:12px">' + esc_(r[0]) + '</td><td style="' + mark(r[1] || '').slice(1) + '"><b>' + esc_(r[1] || '—') + '</b></td></tr>'; });
  html += '</table><table style="border-collapse:collapse;font-size:13px"><tr>' +
    ['№', 'Товар', 'Партія', 'Кількість', 'Вироблено / придатний до', 'Партія виробника', 'Контрольні точки', 'Звірка документів ШІ', 'Перевірка з накладною', 'Правки контролера', 'Коментар'].map(th).join('') + '</tr>';
  v.positions.forEach(function (p) {
    const cps = 'Пакування: ' + (p.package || '—') + '\nМаркування: ' + (p.marking || '—') + '\nДокументи: ' + (p.docs || '—') + '\nОрганолептика: ' + (p.organoleptic || '—');
    html += '<tr>' + td(String(p.n)) + td(p.product) + td(p.batch) + td(p.quantity) + td((p.prodDate || '—') + ' / ' + (p.expDate || '—')) + td(p.mBatch) +
      td(cps, mark(cps) + ';white-space:pre-line') + td(p.verify, mark(p.verify)) + td(p.invoiceCheck, mark(p.invoiceCheck)) + td(p.edits, p.edits ? ';color:#1d4ed8' : '') + td(p.comment) + '</tr>';
  });
  html += '</table>';
  if (excluded.length) {
    html += '<p><b>Не включено в приймання:</b><br>' + excluded.map(function (e) { return 'рядок ' + esc_(e.line || '?') + ': ' + esc_(e.name || '') + (e.reason ? ' — ' + esc_(e.reason) : ''); }).join('<br>') + '</p>';
  }
  if (inv && inv['рядки'] && inv['рядки'].length) {
    html += '<p style="margin:14px 0 4px"><b>Накладна (розпізнано ШІ)</b>: разом без ПДВ ' + esc_(fmtNum_(inv['разом_без_пдв'])) + ', ПДВ ' + esc_(fmtNum_(inv['пдв'])) + ', з ПДВ ' + esc_(fmtNum_(inv['разом_з_пдв'])) + '</p>';
  }
  if (overflow.length) html += '<p><b>Фото, що не вмістилися в лист:</b><br>' + overflow.map(function (l) { return '<a href="' + esc_(l) + '">' + esc_(l) + '</a>'; }).join('<br>') + '</p>';
  html += '<p style="color:#64748b;font-size:12px">ID приймання ' + esc_(v.id || '—') + (inv ? ' · ID накладної ' + esc_(inv.id) : '') + '</p></div>';

  return sendMail_(subject, text, blobs, 'incoming', '', 'Вхідний контроль', html);
}

// =========================================================================
//  ПРИБИРАННЯ: фото перевірок (checkPosition), що не потрапили в жоден запис
//  Сторінка вантажить фото маркування і документа одразу після знімка. Якщо
//  контролер переробив фото чи кинув приймання — файл лишається без запису.
//  Запускати з редактора: спершу cleanupIncomingPreview() (лише рахує), потім
//  cleanupIncomingTrash(). Файли йдуть у КОШИК Drive (30 днів можна відновити).
//  Не чіпає: фото, на які посилається будь-яка клітинка останніх 2000 рядків
//  «Вхідний контроль»; свіжіші за 13 год (чернетка приймання живе 12 год);
//  старіші за 7 днів; усе, крім Incoming_Docs_* та Incoming_Marking_*.
// =========================================================================
const ORPHAN_MIN_AGE_H = 13;
const ORPHAN_LOOKBACK_DAYS = 7;

function cleanupIncomingPreview() { return cleanupIncomingOrphans_(false); }
function cleanupIncomingTrash() { return cleanupIncomingOrphans_(true); }

function cleanupIncomingOrphans_(trash) {
  const used = {};
  const sheet = dataSpreadsheet_().getSheetByName(INCOMING_SHEET);
  if (sheet && sheet.getLastRow() > 1) {
    const last = sheet.getLastRow(), first = Math.max(2, last - 2000 + 1);
    sheet.getRange(first, 1, last - first + 1, sheet.getLastColumn()).getDisplayValues().forEach(function (r) {
      r.forEach(function (cell) {
        (String(cell).match(/\/d\/[\w-]{10,}/g) || []).forEach(function (m) { used[m.slice(3)] = true; });
      });
    });
  }
  const now = Date.now();
  const from = now - ORPHAN_LOOKBACK_DAYS * 86400000, upTo = now - ORPHAN_MIN_AGE_H * 3600000;
  const since = Utilities.formatDate(new Date(from), 'UTC', "yyyy-MM-dd'T'HH:mm:ss");
  const it = DriveApp.getFolderById(FOLDERS.INCOMING).searchFiles("modifiedDate > '" + since + "' and title contains 'Incoming_' and trashed = false");
  let found = 0, kept = 0, fresh = 0, bytes = 0;
  while (it.hasNext()) {
    const f = it.next();
    if (!/^Incoming_(Docs|Marking)_/.test(f.getName())) continue;
    if (used[f.getId()]) { kept++; continue; }
    const created = f.getDateCreated().getTime();
    if (created < from) continue;
    if (created > upTo) { fresh++; continue; }
    found++; bytes += f.getSize();
    if (trash) f.setTrashed(true);
  }
  const mb = (bytes / 1048576).toFixed(1);
  const msg = (trash ? 'У кошик перенесено: ' : 'Знайдено зайвих (запустіть cleanupIncomingTrash): ') + found + ' фото, ' + mb + ' МБ' +
    ' · у записах: ' + kept + ' · свіжіших за ' + ORPHAN_MIN_AGE_H + ' год (не чіпаємо): ' + fresh;
  Logger.log(msg);
  if (trash && found) logEvent_('info', 'cleanup.incoming', { section: 'incoming', details: msg });
  return { found: found, trashed: trash ? found : 0, kept: kept, fresh: fresh, mb: mb };
}
