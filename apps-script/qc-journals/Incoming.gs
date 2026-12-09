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
const FILE_VERSION_INCOMING = '3.7.1';   // версія цього файлу; /exec і selfTest() звіряють усі файли з CODE_VERSION

const INCOMING_SHEET = 'Вхідний контроль';
const INCOMING_TEST_SHEET = 'Вхідний контроль ТЕСТ';  // тестові приймання — окремо від журналу (3.4.0)
const DECISIONS = { accepted: '✅ Прийнято', conditional: '⚠️ Прийнято умовно', returned: '❌ Повернення' };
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

// =========================================================================
//  ВНУТРІШНІЙ НОМЕР ПАРТІЇ (3.7.0) — одна нумерація для сировини, тари й етикетки
//  Чотири цифри; щороку з 01.01 нумерація починається з 0000. 2026 рік — продовження
//  з 7000 (до 3.7.0 сировина мала 63xx–66xx, тара — дату приймання, етикетка — партію
//  виробника). Номер видає лише сервер, під блокуванням: під час збереження незавершеного
//  приймання (резерв, 3.6.0) або, якщо резерву не було, під час запису в журнал. Кожен
//  виданий номер — рядок в аркуші «Резерв партій» з роком нумерації; цей аркуш і є
//  лічильником: наступний номер = найбільший цього року + 1. Журнал для лічильника не
//  читається — там старі номери й партії виробника, що збили б нумерацію (так у 3.4.1
//  з'явились 9825602, 9825603). Пропуски (скасований резерв) не заповнюються: номер, що вже
//  побував у листі складу, не дістається іншому товару.
//  Партія виробника тепер окремо — колонка «Партія виробника» (див. writeIncoming_).
// =========================================================================
const BATCH_CATEGORIES = ['raw', 'packaging', 'label'];
const BATCH_YEAR_START = { 2026: 7000 };     // перший номер року; решта років — з 0000
const RESERVE_NUM_RE = /^\d{1,5}$/;

function batchCategory_(cat) { return BATCH_CATEGORIES.indexOf(String(cat || '')) !== -1; }
function batchYear_() { return Number(Utilities.formatDate(new Date(), TIMEZONE, 'yyyy')); }
function batchStart_(year) { return BATCH_YEAR_START[year] !== undefined ? BATCH_YEAR_START[year] : 0; }
/** 42 → «0042»; п'ятизначний (якщо рік колись перевалить за 9999) — як є. */
function batchText_(n) { const s = String(n); return s.length < 4 ? ('0000' + s).slice(-4) : s; }
/** Текст, схожий на число чи дату, — у клітинку як текст: «0042» не стане 42, «28.06.2026» — датою. */
function textCell_(v) { const s = str2_(v); return s && /^[\d\s.,:\/\-]+$/.test(s) ? "'" + s : s; }

/** Наступний номер нумерації року year — за аркушем резерву (рядки без «Рік» — номери до 3.7.0). */
function batchNext_(sheet, year) {
  let max = -1;
  reserveRows_(sheet).forEach(function (r) {
    if (Number(r.year) !== year || !RESERVE_NUM_RE.test(r.batch)) return;
    const n = parseInt(r.batch, 10);
    if (n > max) max = n;
  });
  return Math.max(batchStart_(year), max + 1);
}

/** Наступний номер — лише для показу (selfTest, підказки); нічого не бронює. */
function suggestBatch_() {
  try {
    const year = batchYear_();
    return batchText_(batchNext_(dataSpreadsheet_().getSheetByName(RESERVE_SHEET), year));
  } catch (e) { return null; }
}

/**
 * Видати номер (під блокуванням): рядок в аркуші резерву. ctx = { sheet, year, next, stamp, who }.
 * status — «резерв» (незавершене приймання) або «використано» (номер видано під час запису).
 */
function issueBatch_(ctx, accId, p, status) {
  const batch = batchText_(ctx.next++);
  appendByHeader_(ctx.sheet, {
    'ID приймання': accId, 'Ключ позиції': str2_(p.key), 'Товар': str2_(p.product), 'Партія': textCell_(batch),
    'Зарезервовано': ctx.stamp, 'Хто': ctx.who, 'Статус': status, 'Оновлено': ctx.stamp, 'Рік': ctx.year, 'Категорія': str2_(p.category)
  });
  return batch;
}
function appendByHeader_(sheet, values) {
  const h = headerIndex_(sheet);
  const row = [];
  while (row.length < sheet.getLastColumn()) row.push('');
  Object.keys(values).forEach(function (name) { if (h[name] !== undefined) row[h[name]] = sheetText_(values[name]); });
  sheet.appendRow(row);
}
function batchCtx_(sheet, who) {
  const year = batchYear_();
  return { sheet: sheet, year: year, next: batchNext_(sheet, year), stamp: now_(), who: who || '' };
}

/**
 * Остаточні номери позицій під час запису в журнал (викликати під блокуванням).
 * Заброньований номер (3.6.0) — остаточний: склад його вже знає. Решта отримує наступний
 * номер нумерації. Номер, який прислала сторінка, сервер не бере: з 3.7.0 його не вводять
 * руками, а стара сторінка присилала лише пропозицію чи дату. Повертає
 * [{ n, product, batch, from }] — from, якщо сторінка показувала інший номер.
 */
function assignBatches_(acc, who) {
  const list = acc.positions.filter(function (p) { return batchCategory_(p.category); });
  if (!list.length) return [];
  const book = dataSpreadsheet_();
  // тестове приймання номер лише показує: у нумерації він не займається
  const sheet = acc.test ? book.getSheetByName(RESERVE_SHEET) : reserveSheet_();
  const res = acc.test ? {} : reservationsOf_(sheet, acc.id);
  const ctx = batchCtx_(sheet, who);
  const taken = {};
  list.forEach(function (p) {
    p.batchSent = p.batch;
    const r = p.key && res[p.key];
    if (r && r.batch && !taken[r.batch]) p.batch = r.batch;
    else p.batch = acc.test ? batchText_(ctx.next++) : issueBatch_(ctx, acc.id, p, RESERVE_USED);
    taken[p.batch] = true;
  });
  return list.map(function (p) {
    const changed = p.batchSent && p.batchSent !== p.batch;
    return { n: p.n, lineIndex: p.lineIndex, product: p.product, batch: p.batch, from: changed ? p.batchSent : '' };
  });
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
// ---------- резерв партій сировини (3.6.0) ----------
// Склад отримує внутрішній номер партії задовго до запису в журнал (лист «📦 Партії на
// склад» і сторінка «Приймання»), тому номер бронюється на сервері, щойно позиція стала
// «сировина + товар», — під час збереження незавершеного приймання, за кілька секунд
// після того, як ШІ розпізнав накладну й підібрав товари. Заброньований номер зайнятий
// для решти приймань; під час запису в журнал позиція отримує саме його. Скасований
// резерв (позицію виключили, категорію змінили, приймання видалили) номер не повертає:
// пропуск у нумерації безпечніший за один номер на двох товарах.
const RESERVE_SHEET = 'Резерв партій';
const RESERVE_COLS = ['ID приймання', 'Ключ позиції', 'Товар', 'Партія', 'Зарезервовано', 'Хто', 'Статус', 'Оновлено', 'Рік', 'Категорія'];   // «Рік», «Категорія» — 3.7.0
const RESERVE_ACTIVE = 'резерв', RESERVE_USED = 'використано', RESERVE_CANCELLED = 'скасовано';
const RESERVE_RETURNED = 'повернено';        // 3.7.1: партію повернули постачальнику після приймання
const RESERVE_SCAN_ROWS = 3000;

function reserveSheet_() {
  const sheet = ensureSheet_(dataSpreadsheet_(), RESERVE_SHEET, RESERVE_COLS);
  ensureColumn_(sheet, 'Рік'); ensureColumn_(sheet, 'Категорія');      // аркуш 3.6.x — без цих колонок
  return sheet;
}
/** Рядки резерву (останні RESERVE_SCAN_ROWS): { row, id, key, product, batch, status, h }. */
function reserveRows_(sheet) {
  if (!sheet || sheet.getLastRow() < 2) return [];
  const h = headerIndex_(sheet);
  const last = sheet.getLastRow(), first = Math.max(2, last - RESERVE_SCAN_ROWS + 1);
  return sheet.getRange(first, 1, last - first + 1, sheet.getLastColumn()).getValues().map(function (v, i) {
    const g = function (n) { return h[n] === undefined ? '' : cellStr_(v[h[n]]).trim(); };
    return { row: first + i, id: g('ID приймання'), key: g('Ключ позиції'), product: g('Товар'), batch: g('Партія'), status: g('Статус'),
             year: g('Рік'), category: g('Категорія'), h: h };
  });
}
/** Чинні резерви одного приймання: ключ позиції → рядок резерву. */
function reservationsOf_(sheet, accId) {
  const out = {};
  if (!accId) return out;
  reserveRows_(sheet).forEach(function (r) { if (r.id === accId && r.status === RESERVE_ACTIVE && r.key) out[r.key] = r; });
  return out;
}
function setReserveStatus_(sheet, r, status) {
  if (r.h['Статус'] !== undefined) sheet.getRange(r.row, r.h['Статус'] + 1).setValue(status);
  if (r.h['Оновлено'] !== undefined) sheet.getRange(r.row, r.h['Оновлено'] + 1).setValue(now_());
}
/**
 * Під блокуванням, зі стану незавершеного приймання: позиції з категорією (сировина, тара,
 * етикетка) і товаром — номер із нумерації; виключеним і без товару чи категорії резерв
 * скасовується. Записує номери в позиції стану (batch, batchReserved) і повертає
 * { ключ позиції: номер } — сторінка показує їх як остаточні.
 */
function reserveBatches_(accId, st, who) {
  const sheet = reserveSheet_();
  const mine = reservationsOf_(sheet, accId);
  const out = {};
  const live = function (p) { return !!(p && !p.excluded && batchCategory_(p.category) && str2_(p.product)); };
  Object.keys(mine).forEach(function (key) {
    const p = st.positions.filter(function (x) { return x && x.key === key; })[0];
    if (live(p)) {
      out[key] = mine[key].batch;
      if (str2_(p.product) !== mine[key].product && mine[key].h['Товар'] !== undefined) sheet.getRange(mine[key].row, mine[key].h['Товар'] + 1).setValue(sheetText_(str2_(p.product)));
      if (str2_(p.category) !== mine[key].category && mine[key].h['Категорія'] !== undefined) sheet.getRange(mine[key].row, mine[key].h['Категорія'] + 1).setValue(str2_(p.category));
    } else {
      setReserveStatus_(sheet, mine[key], RESERVE_CANCELLED);
    }
  });
  const need = st.positions.filter(function (p) { return live(p) && str2_(p.key) && !out[p.key]; });
  if (need.length) {
    const ctx = batchCtx_(sheet, who);
    need.forEach(function (p) { out[p.key] = issueBatch_(ctx, accId, p, RESERVE_ACTIVE); });
  }
  st.positions.forEach(function (p) {
    if (!p) return;
    if (p.key && out[p.key]) { p.batch = out[p.key]; p.batchReserved = true; }
    else if (p.batchReserved) { p.batchReserved = false; p.batch = ''; }
  });
  return out;
}
/** Після запису в журнал: резерви цього приймання — «використано» (що записали) або «скасовано». */
function finishReservations_(accId, positions) {
  const sheet = dataSpreadsheet_().getSheetByName(RESERVE_SHEET);
  if (!sheet) return;
  const mine = reservationsOf_(sheet, accId);
  Object.keys(mine).forEach(function (key) {
    const p = positions.filter(function (x) { return x.key === key && batchCategory_(x.category); })[0];
    setReserveStatus_(sheet, mine[key], p && String(p.batch) === mine[key].batch ? RESERVE_USED : RESERVE_CANCELLED);
  });
}
function cancelReservations_(accId) {
  const sheet = dataSpreadsheet_().getSheetByName(RESERVE_SHEET);
  if (!sheet) return 0;
  const mine = reservationsOf_(sheet, accId);
  Object.keys(mine).forEach(function (key) { setReserveStatus_(sheet, mine[key], RESERVE_CANCELLED); });
  return Object.keys(mine).length;
}

// 3.7.0: тара й етикетка — без органолептики; у журнал іде «—»
const NO_ORGANOLEPTIC = { packaging: true, label: true };
const ORGANOLEPTIC_NA = '—';

function normalizeIncoming_(d) {
  const id = str2_(d.acceptanceId || d.recordId) || Utilities.getUuid();
  const header = { time: str2_(d.time), supplier: str2_(d.supplier), docNum: str2_(d.docNum) };
  const common = {
    id: id, header: header, files: normalizeFiles_(d), invoiceId: str2_(d.invoiceId), test: d.test === true,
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
        n: i + 1, lineIndex: parseInt(p.lineIndex, 10) || 0, key: str2_(p.key),
        product: str2_(p.product), category: str2_(p.category), batch: str2_(p.batch), batchAuto: p.batchAuto === true, quantity: str2_(p.quantity),
        mBatch: str2_(p.mBatch),                // партія виробника, як її підтвердив контролер (3.7.0)
        prodDate: str2_(p.prodDate), expDate: str2_(p.expDate),
        checkPackage: str2_(p.checkPackage), checkMarking: str2_(p.checkMarking), checkDocs: str2_(p.checkDocs),
        checkOrganoleptic: NO_ORGANOLEPTIC[str2_(p.category)] ? ORGANOLEPTIC_NA : str2_(p.checkOrganoleptic),
        comment: str2_(p.comment), docsAbsent: !!p.docsAbsent || (str2_(p.checkDocs).indexOf('❌') !== -1 && !docs.length && !docsCommon),
        marking: arr_(p.marking), docs: docs, docsCommon: docsCommon, cp: { package: arr_(cp.package), organoleptic: NO_ORGANOLEPTIC[str2_(p.category)] ? [] : arr_(cp.organoleptic) },
        extraction: p.extraction && typeof p.extraction === 'object' ? p.extraction : null, edits: arr_(p.edits),
        decision: DECISIONS[str2_(p.decision)] ? str2_(p.decision) : '', condition: str2_(p.condition), conditionDue: str2_(p.conditionDue),
        otherDocs: arr_(p.otherDocs)            // інші супровідні документи (3.5.0): ТТН, ветсвідоцтво, декларація…
      };
    });
    return Object.assign(common, {
      legacy: false, rowIds: positions.map(function (p, i) { return id + '/' + (i + 1); }),
      transport: { check: str2_(tr.check || d.checkTransport), photos: arr_(tr.photos) },
      positions: positions, comment: str2_(d.comment), headerEdits: arr_(d.headerEdits), excluded: arr_(d.excludedLines),
      commonDocs: positions.some(function (p) { return p.docsCommon && !p.docsAbsent; }) ? commonDocs : [],
      commonOtherDocs: arr_(d.commonOtherDocs)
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
      checkPackage: str2_(d.checkPackage), checkMarking: str2_(d.checkMarking), checkDocs: str2_(d.checkDocs),
      checkOrganoleptic: NO_ORGANOLEPTIC[str2_(d.category)] ? ORGANOLEPTIC_NA : str2_(d.checkOrganoleptic),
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
  // Постачальника і № документа не звіряємо: їх заповнює ШІ з тієї самої накладної, тож звірка ходила б по колу,
  // а зміни контролера й так пише «Правки контролера». Важить фактична кількість і чи той це товар (артикул).
  const mm = [];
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

  let view = null, pending = false, rows = [], meta = null, sheet = null, mailCol = 0, colRid = 0, batches = [], warehouseJob = null;
  const rowNums = [];
  try {
    const book = dataSpreadsheet_();
    sheet = ensureSheet_(book, acc.test ? INCOMING_TEST_SHEET : config.sheet, config.headers);
    const colRecordId = ensureColumn_(sheet, 'recordId');
    colRid = colRecordId;
    const colEmpId = ensureColumn_(sheet, 'emp_id');
    const cols = {};
    config.extra.forEach(function (name) { cols[name] = ensureColumn_(sheet, name); });

    if (alreadyWritten_(sheet, acc.rowIds[0], colRecordId)) {
      logEvent_('info', 'write.duplicate', { actor: session.name, section: 'incoming', details: 'recordId ' + acc.rowIds[0] });
      return { result: 'success', duplicate: true };
    }

    const who = session.journalName;
    batches = assignBatches_(acc, who);
    const moved = batches.filter(function (b) { return b.from; });
    if (moved.length) {
      logEvent_('warn', 'batch.reassigned', { actor: session.name, device: data.deviceId, section: 'incoming',
        details: 'ID ' + acc.id + ': ' + moved.map(function (b) { return b.product + ' ' + b.from + ' → ' + b.batch; }).join('; ') });
    }
    const inv = acc.invoiceId ? loadInvoice_(acc.invoiceId) : null;
    const objectName = acc.header.supplier || 'приймання';
    const invoiceLink = acc.invoicePhotoLink || (acc.invoicePhoto ? savePhotoList_([acc.invoicePhoto], 'Incoming_Invoice', objectName)[0] || '' : '');
    // фото звіту: нові — з даними; із незавершеного приймання (3.5.0) — уже посилання на Drive
    const galleryOld = acc.files.filter(function (f) { return f && !f.data && f.link; }).map(function (f) { return String(f.link); });
    const galleryNew = saveBlobs_(createBlobs_(acc.files.filter(function (f) { return f && f.data; }), fileBaseName_(config.filePrefix, objectName)), config.folder);
    const gallery = galleryOld.concat(galleryNew ? [galleryNew] : []).join(',\n');
    const commonOtherLinks = acc.commonOtherDocs && acc.commonOtherDocs.length ? savePhotoList_(acc.commonOtherDocs, 'Incoming_OtherDocs', objectName) : [];
    const transportLinks = savePhotoList_(acc.transport.photos, 'Incoming_CP_transport', objectName);
    const commonDocLinks = acc.commonDocs && acc.commonDocs.length ? savePhotoList_(acc.commonDocs, 'Incoming_Docs', objectName) : [];
    const headerEdits = formatEdits_(acc.headerEdits, 'Шапка · ');
    const aiOn = aiEnabled_();
    // 3.6.0: якщо складу вже пішов лист «📦 Партії на склад» — позначка переходить у журнал
    let warehouseMark = '';
    if (!acc.test) {
      try {
        const ds = book.getSheetByName(DRAFTS_SHEET), df = ds ? findDraft_(ds, acc.id) : null;
        if (df && df.sum.warehouseAt) warehouseMark = df.sum.warehouseAt + (df.sum.warehouseBy ? ' · ' + df.sum.warehouseBy : '');
      } catch (e) { /* без позначки */ }
    }
    // 3.6.2: «📦 Партії на склад» не натискали — лист складу піде автоматично одразу після запису
    const warehouseAuto = !acc.test && !warehouseMark;
    if (warehouseAuto) warehouseMark = WAREHOUSE_AUTO_PENDING;
    const warehouseInv = inv;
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
        batch: textCell_(p.batch), quantity: p.quantity, prodDate: p.prodDate, expDate: p.expDate, checkTransport: acc.transport.check,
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
      put('Партія виробника (ШІ)', textCell_(docsRes.batch)); put('Дата виробництва (ШІ)', docsRes.prod); put('Придатний до (ШІ)', docsRes.exp);
      // 3.7.0: партія виробника для простежуваності — як підтвердив контролер, інакше як прочитав ШІ
      put('Партія виробника', textCell_(p.mBatch || docsRes.batch));
      put('ID приймання', acc.id); put('Правки контролера', edits);
      put('Рішення', p.decision ? DECISIONS[p.decision] : '');
      put('Умова', p.decision === 'conditional' ? (p.condition || 'очікується документ якості') : '');
      put('Термін умови', p.decision === 'conditional' && p.conditionDue ? humanDate_(p.conditionDue) : '');
      put('Залишок терміну', shelfLeft_(p.prodDate, p.expDate, acc.header.time));
      put('Інші документи', savePhotoList_(p.otherDocs, 'Incoming_OtherDocs', p.product).concat(commonOtherLinks).join('; '));
      put('Склад повідомлено', warehouseMark);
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
    if (!acc.test) { try { finishReservations_(acc.id, acc.positions); } catch (e) { logEvent_('error', 'reserve.finishFailed', { section: 'incoming', details: acc.id + ': ' + e }); } }
    receivingBump_();
    // відправлене приймання — більше не незавершене (на будь-якому пристрої)
    try { removeDraft_(acc.id); } catch (e) { logEvent_('error', 'draft.removeFailed', { section: 'incoming', details: acc.id + ': ' + e }); }

    meta = { id: acc.id, at: Date.now(), excluded: acc.excluded.map(function (e) { return { line: e.lineIndex || e.line, name: str2_(e.name), reason: str2_(e.reason) }; }).slice(0, 30),
             moved: batches.filter(function (b) { return b.from; }).map(function (b) { return { n: b.n, from: b.from, to: b.batch }; }) };
    if (pending) {
      try { PropertiesService.getScriptProperties().setProperty('acc_' + acc.id, JSON.stringify(meta).slice(0, 8500)); } catch (e) { /* лист піде без списку виключених рядків */ }
    } else {
      view = acceptanceViewFromRows_(rows, headerIndex_(sheet), meta, acc.test);
    }
    if (warehouseAuto) warehouseJob = { inv: warehouseInv, whCol: cols['Склад повідомлено'] || 0 };
    logEvent_('info', 'write.ok', { actor: session.name, device: data.deviceId, section: 'incoming',
      details: (acc.test ? 'ТЕСТ · ' : '') + 'позицій: ' + rows.length + ', лист: ' + (pending ? 'після звірки ШІ' : 'надіслано') + ', ID ' + acc.id });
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
      if (mailCol) rowNums.forEach(function (r, k) {
        const row = rowByValue_(sheet, colRid, acc.rowIds[k], r);           // аркуш могли зсунути, поки йшов лист
        if (row) sheet.getRange(row, mailCol).setValue(sheetText_(MAIL_RETRY_MARK));
      });
    }
  }
  let warehouse = acc.test ? 'test' : 'already';
  if (warehouseJob) {
    warehouse = sendWarehouseOnWrite_(acc, session, warehouseJob.inv);
    if (warehouseJob.whCol) {
      const mark = warehouse.mark;
      rowNums.forEach(function (r, k) {
        const row = rowByValue_(sheet, colRid, acc.rowIds[k], r);
        if (row) sheet.getRange(row, warehouseJob.whCol).setValue(sheetText_(mark));
      });
    }
    warehouse = warehouse.status;
    receivingBump_();
  }
  return { result: 'success', section: 'incoming', employee: session.journalName, rows: rows.length, mail: mail, batches: batches, warehouse: warehouse };
}

const WAREHOUSE_AUTO_PENDING = '⏳ лист складу — під час запису';
/** Лист складу після запису, якщо кнопку «📦» не натискали. { status: sent|noRecipients|failed, mark } */
function sendWarehouseOnWrite_(acc, session, inv) {
  let list = [];
  try { list = warehouseRecipients_(); } catch (e) { list = []; }
  if (!list.length) {
    logEvent_('warn', 'warehouse.noRecipients', { actor: session.name, section: 'incoming', details: acc.id + ': аркуш «' + WAREHOUSE_EMAIL_SHEET + '» порожній — лист складу не надіслано' });
    return { status: 'noRecipients', mark: '— адрес складу немає' };
  }
  const positions = acc.positions.map(function (p) {
    return { n: p.n, product: p.product, quantity: p.quantity, batch: p.batch, mBatch: p.mBatch, category: p.category, categoryLabel: CATEGORY_LABELS[p.category] || '',
             decision: p.decision, decisionText: DECISIONS[p.decision] || '', condition: p.decision === 'conditional' ? (p.condition || 'очікується документ якості') : '',
             conditionDue: p.decision === 'conditional' && p.conditionDue ? humanDate_(p.conditionDue) : '' };
  });
  const info = inv || {};
  const mail = warehouseMail_({ final: true, id: acc.id, controller: session.journalName, time: humanDateTime_(acc.header.time) || acc.header.time,
    supplier: acc.header.supplier || str2_(info['постачальник']), docNum: acc.header.docNum || str2_(info['номер']), docDate: str2_(info['дата']),
    positions: positions, link: boardUrl_() + '#' + encodeURIComponent(acc.id) });
  let ok = false;
  try { ok = sendMailTo_(list, mail.subject, mail.text, [], 'incoming', 'Вхідний контроль', mail.html); }
  catch (e) { logEvent_('error', 'warehouse.autoFailed', { section: 'incoming', details: acc.id + ': ' + e }); }
  if (!ok) return { status: 'failed', mark: '❌ лист складу не пішов (квота чи збій) — див. «Журнал_подій»' };
  logEvent_('info', 'warehouse.notified', { actor: session.name, section: 'incoming',
    details: acc.id + ': ' + (acc.header.supplier || '—') + ', № ' + (acc.header.docNum || '—') + ', позицій ' + positions.length + ', адрес ' + list.length + ' (автоматично під час запису)' });
  return { status: 'sent', mark: now_() + ' · ' + session.journalName + ' · автоматично під час запису' };
}

// ---------- один лист на приймання ----------
function cellStr_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') {
    v = sheetDate_(v);
    const hasTime = Utilities.formatDate(v, TIMEZONE, 'HH:mm:ss') !== '00:00:00';
    return Utilities.formatDate(v, TIMEZONE, hasTime ? 'dd.MM.yyyy HH:mm' : 'dd.MM.yyyy');
  }
  if (typeof v === 'string' && v.charAt(0) === "'") return v.slice(1);     // «'0042» з рядка, що ще не побував у таблиці
  return v === null || v === undefined ? '' : String(v);
}
function humanDate_(v) {
  const s = cellStr_(v);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? m[3] + '.' + m[2] + '.' + m[1] : s;
}

function acceptanceViewFromRows_(rows, h, meta, test) {
  const g = function (r, name) { const i = h[name]; return i === undefined ? '' : cellStr_(r[i]).trim(); };
  const first = rows[0];
  const invId = g(first, 'ID накладної');
  let inv = null;
  try { inv = invId ? loadInvoice_(invId) : null; } catch (e) { inv = null; }
  return {
    id: g(first, 'ID приймання') || g(first, 'recordId'), time: g(first, 'Час'), controller: g(first, 'Контролер'),
    supplier: g(first, 'Постачальник'), docNum: g(first, '№ Документа'), transport: g(first, 'Транспорт'),
    invoice: inv, invoiceLink: g(first, 'Фото накладної'), galleryLinks: splitLinks_(g(first, 'Фото')), meta: meta || {}, test: !!test,
    positions: rows.map(function (r, i) {
      return {
        n: i + 1, product: g(r, 'Товар'), category: g(r, 'Категорія'), batch: g(r, 'Партія'), quantity: g(r, 'Кількість'),
        prodDate: humanDate_(r[h['Вироблено']]), expDate: humanDate_(r[h['Придатний до']]),
        package: g(r, 'Пакування'), marking: g(r, 'Маркування'), docs: g(r, 'Документи'), organoleptic: g(r, 'Органолептика'),
        comment: g(r, 'Коментар'), invoiceCheck: g(r, 'Перевірка з накладною'), verify: g(r, 'Звірка документів ШІ'),
        mBatch: g(r, 'Партія виробника') || g(r, 'Партія виробника (ШІ)'), mProd: g(r, 'Дата виробництва (ШІ)'), mExp: g(r, 'Придатний до (ШІ)'),
        edits: g(r, 'Правки контролера'), docsLinks: splitLinks_(g(r, 'Фото документа якості')),
        markingLinks: splitLinks_(g(r, 'Фото маркування')), cp: cpLinksByKind_(g(r, 'Фото контрольних точок')),
        decision: g(r, 'Рішення'), condition: g(r, 'Умова'), conditionDue: g(r, 'Термін умови'), shelf: g(r, 'Залишок терміну'),
        otherDocsLinks: splitLinks_(g(r, 'Інші документи'))
      };
    })
  };
}

/** «Транспорт: …\nПакування: …\nОрганолептика: …» → посилання за видом. */
function cpLinksByKind_(text) {
  const kinds = { 'Транспорт': 'transport', 'Пакування': 'package', 'Органолептика': 'organoleptic' };
  const out = { transport: [], package: [], organoleptic: [] };
  String(text || '').split('\n').forEach(function (line) {
    const m = line.match(/^\s*(Транспорт|Пакування|Органолептика):\s*(.*)$/);
    if (m) out[kinds[m[1]]] = m[2].match(/https?:\/\/[^\s;,]+/g) || [];
  });
  return out;
}

/** Позиція з ❌ (точки, звірка ШІ, рішення, термін) — її фото йдуть у лист вкладеннями. */
function positionHasRed_(p) {
  return /❌/.test(p.package + p.marking + p.docs + p.organoleptic) || /^❌/.test(p.verify || '') ||
    /^❌/.test(p.decision || '') || /^❌/.test(p.shelf || '');
}

function acceptanceAttention_(v) {
  if (/❌/.test(v.transport)) return true;
  return v.positions.some(function (p) {
    return /❌/.test(p.package + p.marking + p.docs + p.organoleptic) || /^(❌|⚠️)/.test(p.verify) || /^⚠️/.test(p.invoiceCheck) ||
      /^(❌|⚠️)/.test(p.decision || '') || /^(❌|⚠️)/.test(p.shelf || '');
  });
}

/** Кілька позицій із тими самими фото документа якості — документ один на всі. */
function acceptanceCommonDoc_(v) {
  const first = v.positions[0] && v.positions[0].docsLinks.join(' ');
  return v.positions.length > 1 && !!first && v.positions.every(function (p) { return p.docsLinks.join(' ') === first; });
}

function movedBatch_(v, p) {
  const list = (v.meta && v.meta.moved) || [];
  for (let i = 0; i < list.length; i++) if (list[i].n === p.n) return list[i];
  return null;
}

function sendAcceptanceMail_(v) {
  const inv = v.invoice;
  const docDate = inv && inv['дата'] ? ' від ' + inv['дата'] : '';
  const attention = acceptanceAttention_(v);
  const commonDoc = acceptanceCommonDoc_(v);
  const subject = (v.test ? '[ТЕСТ] ' : '') + (attention ? '⚠️ УВАГА! ' : '') + 'QC Приймання: ' + (v.supplier || '—') + ', № ' + (v.docNum || '—') + docDate +
    ' · ' + v.positions.length + ' ' + (v.positions.length === 1 ? 'позиція' : (v.positions.length < 5 ? 'позиції' : 'позицій'));

  // --- текст ---
  let text = (v.test ? 'ТЕСТОВЕ ПРИЙМАННЯ — записано в аркуш «' + INCOMING_TEST_SHEET + '», не в журнал\n\n' : '') + 'ПРИЙМАННЯ: вхідний контроль\n';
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
    if (p.shelf) text += '   Залишок терміну придатності: ' + p.shelf + '\n';
    const mv = movedBatch_(v, p);
    if (mv) text += '   ⚠️ Партію змінено сервером: ' + mv.from + ' → ' + mv.to + ' (номер уже був зайнятий) — перевірте позначку на товарі\n';
    if (p.decision) text += '   Рішення: ' + p.decision + (p.condition ? ' — ' + p.condition + (p.conditionDue ? ' (до ' + p.conditionDue + ')' : '') : '') + '\n';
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

  // --- вкладення (3.4.1): лише накладна і фото позицій з ❌; решта — посиланнями ---
  // Кожен лист лежить ще й у «Надісланих» акаунта 1 — повні вкладення забивали його 15 ГБ.
  const want = [], seen = {};
  const push = function (link) { if (link && !seen[link]) { seen[link] = 1; want.push(link); } };
  push(v.invoiceLink);
  const transportBad = /❌/.test(v.transport || '');
  v.positions.forEach(function (p) {
    if (!positionHasRed_(p)) return;
    p.markingLinks.forEach(push); p.docsLinks.forEach(push); p.cp.package.forEach(push); p.cp.organoleptic.forEach(push);
  });
  if (transportBad && v.positions[0]) v.positions[0].cp.transport.forEach(push);
  const blobs = [], attached = {};
  let total = 0;
  want.forEach(function (link) {
    let blob = null;
    try { blob = driveBlob_(link); } catch (e) { blob = null; }
    const size = blob ? blob.getBytes().length : 0;
    if (blob && total + size <= MAIL_ATTACH_LIMIT) { blobs.push(blob); total += size; attached[link] = 1; }
  });
  // усі фото — посиланнями, по позиціях (у вкладенні — позначено 📎)
  const groups = [];
  const grp = function (title, parts) {
    const items = [];
    parts.forEach(function (x) { x[1].forEach(function (link, i) { items.push({ label: x[0] + (x[1].length > 1 ? ' ' + (i + 1) : ''), link: link }); }); });
    if (items.length) groups.push({ title: title, items: items });
  };
  grp('Накладна', [['накладна', v.invoiceLink ? [v.invoiceLink] : []]]);
  if (v.positions[0]) grp('Транспорт', [['транспорт', v.positions[0].cp.transport]]);
  const commonDocShown = {};
  v.positions.forEach(function (p) {
    const docs = p.docsLinks.filter(function (l) { return !commonDocShown[l]; });
    if (commonDoc) docs.forEach(function (l) { commonDocShown[l] = 1; });
    const others = p.otherDocsLinks.filter(function (l) { return !commonDocShown['o' + l]; });
    others.forEach(function (l) { commonDocShown['o' + l] = 1; });
    grp(p.n + '. ' + (p.product || '—'), [['маркування', p.markingLinks], [commonDoc ? 'документ (спільний)' : 'документ', docs],
      ['інші документи', others], ['пакування', p.cp.package], ['органолептика', p.cp.organoleptic]]);
  });
  grp('Фото звіту', [['фото', v.galleryLinks]]);
  if (groups.length) {
    text += 'Фото (Drive; 📎 — також у вкладенні):\n';
    groups.forEach(function (gr) {
      text += '  ' + gr.title + ':\n';
      gr.items.forEach(function (it) { text += '    ' + (attached[it.link] ? '📎 ' : '') + it.label + ': ' + it.link + '\n'; });
    });
  }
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
    ['№', 'Товар', 'Рішення', 'Партія', 'Кількість', 'Вироблено / придатний до', 'Партія виробника', 'Контрольні точки', 'Звірка документів ШІ', 'Перевірка з накладною', 'Правки контролера', 'Коментар'].map(th).join('') + '</tr>';
  v.positions.forEach(function (p) {
    const cps = 'Пакування: ' + (p.package || '—') + '\nМаркування: ' + (p.marking || '—') + '\nДокументи: ' + (p.docs || '—') + '\nОрганолептика: ' + (p.organoleptic || '—');
    const dec = (p.decision || '—') + (p.condition ? '\n' + p.condition + (p.conditionDue ? ' до ' + p.conditionDue : '') : '');
    const mvh = movedBatch_(v, p);
    const batchCell = (p.batch || '—') + (mvh ? '\n⚠️ було ' + mvh.from + ' (номер зайнятий)' : '');
    html += '<tr>' + td(String(p.n)) + td(p.product) + td(dec, mark(dec) + ';white-space:pre-line') + td(batchCell, mvh ? ';color:#b45309;white-space:pre-line' : '') + td(p.quantity) +
      td((p.prodDate || '—') + ' / ' + (p.expDate || '—') + (p.shelf ? '\nзалишок: ' + p.shelf : ''), mark(p.shelf || '') + ';white-space:pre-line') + td(p.mBatch) +
      td(cps, mark(cps) + ';white-space:pre-line') + td(p.verify, mark(p.verify)) + td(p.invoiceCheck, mark(p.invoiceCheck)) + td(p.edits, p.edits ? ';color:#1d4ed8' : '') + td(p.comment) + '</tr>';
  });
  html += '</table>';
  if (excluded.length) {
    html += '<p><b>Не включено в приймання:</b><br>' + excluded.map(function (e) { return 'рядок ' + esc_(e.line || '?') + ': ' + esc_(e.name || '') + (e.reason ? ' — ' + esc_(e.reason) : ''); }).join('<br>') + '</p>';
  }
  if (inv && inv['рядки'] && inv['рядки'].length) {
    html += '<p style="margin:14px 0 4px"><b>Накладна (розпізнано ШІ)</b>: разом без ПДВ ' + esc_(fmtNum_(inv['разом_без_пдв'])) + ', ПДВ ' + esc_(fmtNum_(inv['пдв'])) + ', з ПДВ ' + esc_(fmtNum_(inv['разом_з_пдв'])) + '</p>';
  }
  if (groups.length) {
    html += '<p style="margin:14px 0 4px"><b>Фото</b> <span style="color:#64748b">(📎 — також у вкладенні: накладна і фото позицій з ❌)</span></p><table style="border-collapse:collapse;font-size:13px">';
    groups.forEach(function (gr) {
      html += '<tr><td style="padding:3px 10px 3px 0;vertical-align:top;color:#334155">' + esc_(gr.title) + '</td><td style="padding:3px 0">' +
        gr.items.map(function (it) { return (attached[it.link] ? '📎 ' : '') + '<a href="' + esc_(it.link) + '">' + esc_(it.label) + '</a>'; }).join(' · ') + '</td></tr>';
    });
    html += '</table>';
  }
  html += '<p style="color:#64748b;font-size:12px">ID приймання ' + esc_(v.id || '—') + (inv ? ' · ID накладної ' + esc_(inv.id) : '') + '</p></div>';

  return sendMail_(subject, text, blobs, 'incoming', '', 'Вхідний контроль', html);
}

// =========================================================================
//  ЗАЛИШОК ТЕРМІНУ ПРИДАТНОСТІ (3.4.0)
//  Частка терміну, що лишилась на день приймання: (придатний до − сьогодні) /
//  (придатний до − вироблено). Пороги 2/3, 1/2, 1/3 — як домовились.
// =========================================================================
function isoUtc_(iso, endOfMonth) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/);
  if (!m) return null;
  if (m[3]) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return endOfMonth ? Date.UTC(+m[1], +m[2], 0) : Date.UTC(+m[1], +m[2] - 1, 1);
}
/** prod, exp — дати в будь-якому вигляді (normDate_); onDay — день приймання (текст «06.12.2026, 14:17» чи ISO), інакше сьогодні. */
function shelfLeft_(prod, exp, onDay) {
  const e = isoUtc_(normDate_(exp), true);
  if (e === null) return '';
  const dayIso = normDate_(String(onDay || '').split(/[ ,T]/)[0]) || Utilities.formatDate(new Date(), TIMEZONE, 'yyyy-MM-dd');
  const today = isoUtc_(dayIso, false);
  const left = e - today;
  if (left <= 0) return '❌ термін минув';
  const p = isoUtc_(normDate_(prod), false);
  if (p === null || e - p <= 0) return 'до кінця ' + Math.round(left / 86400000) + ' дн.';
  const f = Math.min(1, left / (e - p));
  const pct = Math.round(f * 100) + '%';
  if (f < 1 / 3) return '❌ ' + pct + ' (менше 1/3)';
  if (f < 1 / 2) return '⚠️ ' + pct + ' (менше 1/2)';
  if (f < 2 / 3) return 'ℹ️ ' + pct + ' (менше 2/3)';
  return '✅ ' + pct;
}

// =========================================================================
//  УМОВНЕ ПРИЙНЯТТЯ (3.4.0)
//  «⚠️ Прийнято умовно» + «Умова» (напр. «очікується документ якості») + «Термін
//  умови». Сторінка показує, що чекає, контролер дозавантажує документ (фото чи
//  PDF), ШІ його звіряє, і умову закрито: «Рішення» → ✅, «Умову закрито» —
//  коли, хто, що надано; іде короткий лист. Щодня — нагадування про терміни.
// =========================================================================
function pendingSheet_(test) {
  return dataSpreadsheet_().getSheetByName(test ? INCOMING_TEST_SHEET : INCOMING_SHEET);
}
function lineIndexFromCheck_(z) {
  const m = String(z || '').match(/\(рядок (\d+)\)/);
  return m ? parseInt(m[1], 10) : 0;
}
function pendingItems_(test) {
  const sheet = pendingSheet_(test);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const h = headerIndex_(sheet);
  if (h['Рішення'] === undefined || h['recordId'] === undefined) return [];
  // увесь журнал (3.5.0): умова чекає, доки її не закриють, хоч би скільки минуло
  const last = sheet.getLastRow();
  const values = sheet.getRange(2, 1, last - 1, sheet.getLastColumn()).getValues();
  const g = function (r, name) { const i = h[name]; return i === undefined ? '' : cellStr_(r[i]).trim(); };
  const today = Utilities.formatDate(new Date(), TIMEZONE, 'yyyy-MM-dd');
  const items = [];
  values.forEach(function (r) {
    if (g(r, 'Рішення').indexOf('⚠️') !== 0 || g(r, 'Умову закрито')) return;
    const dueIso = fullIsoDate_(g(r, 'Термін умови'));
    items.push({
      recordId: g(r, 'recordId'), acceptId: g(r, 'ID приймання'), time: g(r, 'Час'), controller: g(r, 'Контролер'),
      supplier: g(r, 'Постачальник'), docNum: g(r, '№ Документа'), product: g(r, 'Товар'), category: g(r, 'Категорія'),
      batch: g(r, 'Партія'), quantity: g(r, 'Кількість'), condition: g(r, 'Умова'), due: g(r, 'Термін умови'), dueIso: dueIso,
      overdue: !!dueIso && dueIso < today, dueToday: dueIso === today,
      invoiceId: g(r, 'ID накладної'), lineIndex: lineIndexFromCheck_(g(r, 'Перевірка з накладною')),
      marking: splitLinks_(g(r, 'Фото маркування')), docs: splitLinks_(g(r, 'Фото документа якості')),
      prodDate: fullIsoDate_(r[h['Вироблено']]), expDate: fullIsoDate_(r[h['Придатний до']])
    });
  });
  return items.reverse();          // свіжі зверху
}

function handleListPending_(data) {
  requireIncoming_();
  return { result: 'success', version: CODE_VERSION, items: pendingItems_(data.test === true).slice(0, 500) };
}

function handleFulfillCondition_(data, session) {
  requireIncoming_();
  const rid = str2_(data.recordId);
  if (!rid) throw fail_('BAD_REQUEST', 'Не вказано позицію (recordId)');
  const comment = str2_(data.comment);
  const docsIn = arr_(data.docs);
  // «Закрити як повернення» (3.4.1): документа не буде або він не той — причина обов'язкова
  const returned = data.outcome === 'returned';
  if (returned && !comment) throw fail_('BAD_REQUEST', 'Напишіть причину повернення');
  if (!returned && !docsIn.length && !comment) throw fail_('BAD_REQUEST', 'Додайте документ або коментар, чим закрито умову');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw fail_('BUSY', 'Сервер зайнятий іншим записом. Спробуйте ще раз.');
  let view = null, docs = [];
  try {
    const sheet = pendingSheet_(data.test === true);
    if (!sheet) throw fail_('NOT_FOUND', 'Аркуш вхідного контролю не знайдено');
    const h = headerIndex_(sheet);
    const row = rowByValue_(sheet, h['recordId'] + 1, rid, 0);
    if (!row) throw fail_('NOT_FOUND', 'Позицію ' + rid + ' не знайдено в журналі');
    const vals = sheet.getRange(row, 1, 1, sheet.getLastColumn()).getValues()[0];
    const g = function (name) { const i = h[name]; return i === undefined ? '' : cellStr_(vals[i]).trim(); };
    if (g('Умову закрито')) return { result: 'success', duplicate: true, closed: g('Умову закрито'), decision: g('Рішення') };
    const set = function (name, v) { if (h[name] !== undefined) { sheet.getRange(row, h[name] + 1).setValue(sheetText_(v)); vals[h[name]] = v; } };
    const product = g('Товар');

    // Спершу звірка ШІ (на сервері, за даними, які прочитав ШІ на сторінці) — вона може
    // заборонити закриття без коментаря. Записуємо лише після всіх перевірок.
    let verify = '', ai = null;
    if (docsIn.length && data.extraction && typeof data.extraction === 'object') {
      const inv = g('ID накладної') ? loadInvoice_(g('ID накладної')) : null;
      const li = lineIndexFromCheck_(g('Перевірка з накладною'));
      const line = inv && li ? (inv['рядки'][li - 1] || null) : null;
      ai = evaluateDocsCheck_(data.extraction, { line: line, product: product,
        entered: { prodDate: fullIsoDate_(vals[h['Вироблено']]), expDate: fullIsoDate_(vals[h['Придатний до']]) },
        docPages: docsIn.length, markingPhotos: splitLinks_(g('Фото маркування')).length, docsAbsent: false });
      verify = docsCheckText_(ai, false);
    } else if (docsIn.length) {
      verify = '⏳ в черзі';                         // ШІ на пристрої не встиг — звірить черга
    }
    if (!returned && verify.indexOf('❌') === 0 && !comment) {
      throw fail_('NEED_COMMENT', 'ШІ визнав документ невідповідним (' + verify.replace(/^❌\s*/, '') + '). ' +
        'Напишіть коментар, чому умову все одно закрито, або закрийте як повернення.');
    }

    docs = savePhotoList_(docsIn, 'Incoming_Docs', product);
    if (docs.length) {
      set('Фото документа якості', docs.join('; '));
      set('Звірка документів ШІ', verify);
      if (ai) {
        set('Партія виробника (ШІ)', textCell_(ai.batch || g('Партія виробника (ШІ)')));
        if (ai.batch && !g('Партія виробника')) set('Партія виробника', textCell_(ai.batch));     // 3.7.0: для простежуваності
        set('Дата виробництва (ШІ)', ai.prodDate || g('Дата виробництва (ШІ)'));
        set('Придатний до (ШІ)', ai.expDate || g('Придатний до (ШІ)'));
      }
    }
    if (returned) set('Документи', '❌ Відсутні/Не коректні');
    else if (docs.length) set('Документи', '✅ Наявні/ОК');
    const what = returned ? 'повернення' + (docs.length ? ' (документ ' + docs.length + ' стор.)' : '')
                          : (docs.length ? 'документ надано (' + docs.length + ' стор.)' : 'закрито');
    const closed = now_() + ' · ' + session.journalName + ' · ' + what + (comment ? ': ' + comment : '');
    const decision = returned ? DECISIONS.returned : DECISIONS.accepted;
    set('Рішення', decision);
    set('Умову закрито', closed);
    receivingBump_();
    view = { test: data.test === true, returned: returned, supplier: g('Постачальник'), docNum: g('№ Документа'), product: product, batch: g('Партія'),
             quantity: g('Кількість'), acceptedAt: g('Час'), condition: g('Умова'), due: g('Термін умови'), closed: closed, comment: comment,
             verify: verify, docs: docs, acceptId: g('ID приймання'), recordId: rid };
    logEvent_('info', returned ? 'condition.returned' : 'condition.closed', { actor: session.name, device: data.deviceId, section: 'incoming', details: rid + ': ' + what });
  } finally {
    lock.releaseLock();
  }
  if (view) { try { sendConditionClosedMail_(view); } catch (e) { logEvent_('error', 'mail.conditionFailed', { section: 'incoming', details: rid + ': ' + e }); } }
  return { result: 'success', version: CODE_VERSION, docs: docs, verify: view ? view.verify : '',
           decision: view ? (view.returned ? DECISIONS.returned : DECISIONS.accepted) : '', closed: view ? view.closed : '' };
}

function sendConditionClosedMail_(v) {
  // ❌ / ⚠️ у темі — тоді sendMail_ не дописує своє «УВАГА!»
  const mark = v.returned ? '❌ ' : (/^(❌|⚠️)/.test(v.verify) ? '⚠️ ' : '');
  const subject = (v.test ? '[ТЕСТ] ' : '') + mark + (v.returned ? 'QC Повернення після умовного приймання: ' : 'QC Умову закрито: ') +
    (v.supplier || '—') + ', № ' + (v.docNum || '—') + ' · ' + (v.product || '—');
  let text = v.returned ? 'УМОВНЕ ПРИЙНЯТТЯ — ЗАКРИТО ЯК ПОВЕРНЕННЯ\n' : 'УМОВНЕ ПРИЙНЯТТЯ — УМОВУ ЗАКРИТО\n';
  text += 'Товар: ' + (v.product || '—') + (v.batch ? ' · Партія: ' + v.batch : '') + (v.quantity ? ' · Кількість: ' + v.quantity : '') + '\n';
  text += 'Постачальник: ' + (v.supplier || '—') + ' · Документ: № ' + (v.docNum || '—') + '\n';
  text += 'Прийнято: ' + (v.acceptedAt || '—') + '\n';
  text += 'Умова була: ' + (v.condition || '—') + (v.due ? ' (до ' + v.due + ')' : '') + '\n';
  text += 'Закрито: ' + v.closed + '\n';
  if (v.returned) text += 'Рішення: ' + DECISIONS.returned + ' — оформіть рекламацію (сторінка рекламацій)\n';
  if (v.verify) text += 'Звірка документа ШІ: ' + v.verify + '\n';
  text += '\nID позиції: ' + v.recordId + (v.acceptId ? ' · ID приймання: ' + v.acceptId : '') + '\n';
  const blobs = [];
  v.docs.forEach(function (link) { try { const b = driveBlob_(link); if (b) blobs.push(b); } catch (e) { /* посилання лишається в таблиці */ } });
  return sendMail_(subject, text, blobs, 'incoming', '', 'Вхідний контроль');
}

// =========================================================================
//  ЗМІНА СТАТУСУ ЗАПИСАНОГО ПРИЙМАННЯ (3.7.1)
//  Позицію вже записано в журнал, а потім з'ясувалось, що товар повертають
//  постачальнику (неправильне пакування, брак, знайдений на складі) або що бракує
//  документа. Запис приймання не видаляється і мовчки не переписується: «Рішення»
//  стає новим, а колонка «Зміна статусу» зберігає слід — коли, хто, з якого статусу
//  на який і чому (кожна зміна — окремий рядок у клітинці). Фото — у «Фото зміни
//  статусу». Повернена партія в «Резерв партій» — «повернено»: номер нікому не
//  дістається, а простежуваність показує, що у виробництво вона не пішла.
//  Лист — керівництву і складу (тестове приймання — лише керівництву, з [ТЕСТ]).
// =========================================================================
const STATUS_CHANGE_DAYS = 30;                     // скільки днів назад можна змінити статус
const STATUS_COLS = ['Зміна статусу', 'Фото зміни статусу'];

/** Позиції журналу, статус яких ще можна змінити: ✅ або ⚠️ за останні days днів, свіжі зверху. */
function changeableItems_(test, days) {
  const sheet = pendingSheet_(test);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const h = headerIndex_(sheet);
  if (h['Рішення'] === undefined || h['recordId'] === undefined) return [];
  const last = sheet.getLastRow(), first = Math.max(2, last - RECEIVING_SCAN_ROWS + 1);
  const values = sheet.getRange(first, 1, last - first + 1, sheet.getLastColumn()).getValues();
  const g = function (r, name) { const i = h[name]; return i === undefined ? '' : cellStr_(r[i]).trim(); };
  const cutoff = Date.now() - days * 86400000;
  const items = [];
  values.forEach(function (r) {
    const dec = g(r, 'Рішення');
    if (!/^(✅|⚠️)/.test(dec) || !g(r, 'recordId')) return;
    const ms = cellMs_(r[h['Дата запису']]);
    if (ms && ms < cutoff) return;
    items.push({
      recordId: g(r, 'recordId'), acceptId: g(r, 'ID приймання'), time: g(r, 'Час'), controller: g(r, 'Контролер'),
      supplier: g(r, 'Постачальник'), docNum: g(r, '№ Документа'), product: g(r, 'Товар'), category: g(r, 'Категорія'),
      categoryLabel: CATEGORY_LABELS[g(r, 'Категорія')] || '', batch: g(r, 'Партія'), mBatch: g(r, 'Партія виробника') || g(r, 'Партія виробника (ШІ)'),
      quantity: g(r, 'Кількість'), decision: dec, condition: g(r, 'Умова'), due: g(r, 'Термін умови'), conditionClosed: g(r, 'Умову закрито'),
      statusChange: g(r, 'Зміна статусу'), writtenMs: ms,
      marking: splitLinks_(g(r, 'Фото маркування')), docs: splitLinks_(g(r, 'Фото документа якості'))
    });
  });
  return items.reverse();
}
function handleListChangeable_(data) {
  requireIncoming_();
  const days = Math.min(RECEIVING_DAYS_MAX, Math.max(1, parseInt(data.days, 10) || STATUS_CHANGE_DAYS));
  return { result: 'success', version: CODE_VERSION, days: days, items: changeableItems_(data.test === true, days).slice(0, 400) };
}

/**
 * Змінити статус позиції в журналі. data: { recordId, to: 'returned' | 'conditional', reason,
 * condition, conditionDue (yyyy-MM-dd), photos: [{data}|{link}], test }.
 */
function handleChangeStatus_(data, session) {
  requireIncoming_();
  const rid = str2_(data.recordId);
  if (!rid) throw fail_('BAD_REQUEST', 'Не вказано позицію (recordId)');
  const to = data.to === 'conditional' ? 'conditional' : (data.to === 'returned' ? 'returned' : '');
  if (!to) throw fail_('BAD_REQUEST', 'Не вказано новий статус');
  const reason = str2_(data.reason);
  if (!reason) throw fail_('BAD_REQUEST', 'Напишіть причину зміни статусу — вона йде в журнал і в лист');
  const condition = to === 'conditional' ? (str2_(data.condition) || 'очікується документ якості') : '';
  const due = to === 'conditional' ? str2_(data.conditionDue) : '';
  const test = data.test === true;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw fail_('BUSY', 'Сервер зайнятий іншим записом. Спробуйте ще раз.');
  let view = null, photos = [];
  try {
    const sheet = pendingSheet_(test);
    if (!sheet) throw fail_('NOT_FOUND', 'Аркуш вхідного контролю не знайдено');
    STATUS_COLS.forEach(function (name) { ensureColumn_(sheet, name); });
    const h = headerIndex_(sheet);
    const row = rowByValue_(sheet, h['recordId'] + 1, rid, 0);
    if (!row) throw fail_('NOT_FOUND', 'Позицію ' + rid + ' не знайдено в журналі');
    const vals = sheet.getRange(row, 1, 1, sheet.getLastColumn()).getValues()[0];
    const g = function (name) { const i = h[name]; return i === undefined ? '' : cellStr_(vals[i]).trim(); };
    const set = function (name, v) { if (h[name] !== undefined) { sheet.getRange(row, h[name] + 1).setValue(sheetText_(v)); vals[h[name]] = v; } };
    const old = g('Рішення');
    if (/^❌/.test(old)) throw fail_('ALREADY', 'Позицію вже повернено: ' + (g('Зміна статусу') || g('Умову закрито') || old));
    const openCond = /^⚠️/.test(old) && !g('Умову закрито');
    if (to === 'conditional' && openCond) throw fail_('ALREADY', 'Позиція вже прийнята умовно і чекає: ' + (g('Умова') || 'документ'));
    const product = g('Товар');
    photos = savePhotoList_(data.photos, 'Incoming_StatusChange', product);
    const fresh = DECISIONS[to];
    const stamp = now_();
    const entry = stamp + ' · ' + session.journalName + ' · ' + (old || 'без рішення') + ' → ' + fresh +
      (to === 'conditional' ? ' (' + condition + (due ? ', до ' + humanDate_(due) : '') + ')' : '') + ' · причина: ' + reason +
      // умову знову відкрито — попереднє закриття не губимо, воно тут
      (to === 'conditional' && g('Умову закрито') ? ' · раніше умову закрито: ' + g('Умову закрито') : '');
    set('Рішення', fresh);
    set('Зміна статусу', g('Зміна статусу') ? g('Зміна статусу') + '\n' + entry : entry);
    if (photos.length) set('Фото зміни статусу', (g('Фото зміни статусу') ? g('Фото зміни статусу') + '; ' : '') + photos.join('; '));
    if (to === 'conditional') {
      set('Умова', condition); set('Термін умови', due ? humanDate_(due) : ''); set('Умову закрито', '');
    } else if (openCond) {
      set('Умову закрито', stamp + ' · ' + session.journalName + ' · повернення після приймання: ' + reason);
    }
    // повернена партія: у реєстрі номерів — «повернено»
    let batchMarked = false;
    if (to === 'returned' && !test) {
      try {
        const rs = dataSpreadsheet_().getSheetByName(RESERVE_SHEET), batch = g('Партія'), acc = g('ID приймання');
        reserveRows_(rs).forEach(function (r) {
          if (r.batch === batch && batch && (!acc || r.id === acc) && r.status !== RESERVE_CANCELLED) { setReserveStatus_(rs, r, RESERVE_RETURNED); batchMarked = true; }
        });
      } catch (e) { logEvent_('error', 'reserve.returnFailed', { section: 'incoming', details: rid + ': ' + e }); }
    }
    receivingBump_();
    view = { test: test, to: to, old: old, fresh: fresh, entry: entry, reason: reason, condition: condition, due: due ? humanDate_(due) : '',
             supplier: g('Постачальник'), docNum: g('№ Документа'), product: product, category: g('Категорія'), batch: g('Партія'),
             mBatch: g('Партія виробника') || g('Партія виробника (ШІ)'), quantity: g('Кількість'), acceptedAt: g('Час'), controller: g('Контролер'),
             acceptId: g('ID приймання'), recordId: rid, photos: photos, by: session.journalName, batchMarked: batchMarked };
    logEvent_('warn', 'status.changed', { actor: session.name, device: data.deviceId, section: 'incoming',
      details: (test ? 'ТЕСТ · ' : '') + rid + ': ' + product + (view.batch ? ', партія ' + view.batch : '') + ': ' + (old || '—') + ' → ' + fresh + ' · ' + reason });
  } finally {
    lock.releaseLock();
  }
  let mail = 'sent';
  try { if (!sendStatusChangedMail_(view)) mail = 'failed'; }
  catch (e) { mail = 'failed'; logEvent_('error', 'mail.statusFailed', { section: 'incoming', details: rid + ': ' + e }); }
  return { result: 'success', version: CODE_VERSION, decision: view.fresh, change: view.entry, photos: photos, mail: mail, batchMarked: view.batchMarked };
}

/** Лист про зміну статусу: керівництву і складу (тест — лише керівництву). */
function sendStatusChangedMail_(v) {
  const ret = v.to === 'returned';
  // ❌ / ⚠️ у темі — sendMail_ не дописує своє «УВАГА!»
  const subject = (v.test ? '[ТЕСТ] ' : '') + (ret ? '❌ QC Повернення після приймання: ' : '⚠️ QC Статус змінено на «умовно»: ') +
    (v.product || '—') + (v.batch ? ', партія ' + v.batch : '') + ' · ' + (v.supplier || '—') + ', № ' + (v.docNum || '—');
  let text = ret ? 'ПОВЕРНЕННЯ ПІСЛЯ ПРИЙМАННЯ\n' : 'ЗМІНА СТАТУСУ ПРИЙМАННЯ: ПРИЙНЯТО УМОВНО\n';
  text += 'Товар: ' + (v.product || '—') + (v.quantity ? ' · Кількість: ' + v.quantity : '') + '\n';
  text += 'Партія внутрішня: ' + (v.batch || '—') + (v.mBatch ? ' · Партія виробника: ' + v.mBatch : '') + '\n';
  text += 'Постачальник: ' + (v.supplier || '—') + ' · Документ: № ' + (v.docNum || '—') + '\n';
  text += 'Прийнято: ' + (v.acceptedAt || '—') + (v.controller ? ' · ' + v.controller : '') + '\n';
  text += 'Було: ' + (v.old || '—') + '\nСтало: ' + v.fresh + (v.to === 'conditional' ? ' — ' + v.condition + (v.due ? ' (до ' + v.due + ')' : '') : '') + '\n';
  text += 'Причина: ' + v.reason + '\nЗмінив(ла): ' + v.by + '\n';
  if (ret) text += '\nПартію ' + (v.batch || '') + ' у виробництво не брати: вона повертається постачальнику. Оформіть рекламацію (сторінка рекламацій).\n';
  if (v.photos.length) text += '\nФото: ' + v.photos.join(' ') + '\n';
  text += '\nСтан приймання: ' + boardUrl_() + (v.acceptId ? '#' + encodeURIComponent(v.acceptId) : '') + '\n';
  text += 'ID позиції: ' + v.recordId + (v.acceptId ? ' · ID приймання: ' + v.acceptId : '') + '\n';
  let wh = '';
  if (!v.test) { try { wh = warehouseRecipients_().join(','); } catch (e) { wh = ''; } }
  return sendMail_(subject, text, [], 'incoming', wh, 'Вхідний контроль');
}

/** Тригер щодня зранку: умови, термін яких настав або минув, і незавершені приймання, старші за 5 днів. */
function remindPendingConditions() {
  if (SECTIONS.indexOf('incoming') === -1) return;
  remindConditions_();
  remindOldDrafts_();
}
function remindConditions_() {
  const items = pendingItems_(false).filter(function (x) { return x.overdue || x.dueToday || !x.dueIso; });
  if (!items.length) return;
  const overdue = items.filter(function (x) { return x.overdue; }).length;
  // ❌ у темі, коли є прострочені: тоді sendMail_ не допише своє «УВАГА!» (тема й так каже що)
  const subject = (overdue ? '❌ ' : '⏰ ') + 'QC: умовне приймання — ' + items.length + ' ' + (items.length === 1 ? 'позиція чекає' : 'позицій чекають') +
    (overdue ? ', прострочено ' + overdue : '');
  let text = 'Умовно прийняті позиції, де термін настав або минув (чи не вказаний):\n\n';
  items.forEach(function (x) {
    text += (x.overdue ? '❌ ПРОСТРОЧЕНО' : (x.dueToday ? '⏰ сьогодні' : 'без терміну')) + ' · ' + (x.condition || '—') + (x.due ? ' (до ' + x.due + ')' : '') + '\n';
    text += '   ' + x.product + ' · ' + x.supplier + ', № ' + x.docNum + ' · прийнято ' + x.time + ' · ' + x.controller + '\n\n';
  });
  text += 'Закрити умову: сторінка вхідного контролю → «Очікують документа» → документ або «Закрити як повернення».\n';
  sendMail_(subject, text, [], 'incoming', '', 'Вхідний контроль');
  logEvent_('info', 'condition.reminder', { section: 'incoming', details: 'позицій: ' + items.length + ', прострочено: ' + overdue });
}

// =========================================================================
//  МІСЯЧНИЙ ЗВІТ (3.4.0)
//  Постачальники: скільки позицій, частка з ❌ (точки, звірка ШІ, рішення),
//  умовно, повернення, без документа. ШІ: як часто контролери виправляють
//  кожне поле, яке заповнив ШІ, і що каже звірка документів. Лист + аркуші
//  «Звіт постачальників» і «Звіт ШІ». Тестовий аркуш не враховується.
// =========================================================================
const REPORT_SUPPLIERS_SHEET = 'Звіт постачальників';
const REPORT_AI_SHEET = 'Звіт ШІ';

function incomingReportData_(year, month) {
  const key = year + '-' + (month < 10 ? '0' : '') + month;
  const sheet = pendingSheet_(false);
  const out = { month: key, suppliers: [], fields: [], verify: { ok: 0, bad: 0, warn: 0, wait: 0 }, positions: 0, acceptances: 0, aiPositions: 0, aiAcceptances: 0 };
  if (!sheet || sheet.getLastRow() < 2) return out;
  const h = headerIndex_(sheet);
  const last = sheet.getLastRow(), first = Math.max(2, last - 6000 + 1);
  const values = sheet.getRange(first, 1, last - first + 1, sheet.getLastColumn()).getValues();
  const g = function (r, name) { const i = h[name]; return i === undefined ? '' : cellStr_(r[i]).trim(); };
  // ЄДРПОУ з «Накладні ШІ» — щоб «Друкарня Друкарський Світ» і «ТОВ "ДРУКАРНЯ"…» були одним постачальником
  const edrpou = {};
  const invSheet = dataSpreadsheet_().getSheetByName(INVOICE_SHEET);
  if (invSheet && invSheet.getLastRow() > 1) {
    invSheet.getRange(2, 1, invSheet.getLastRow() - 1, 8).getValues().forEach(function (r) {
      if (r[0] && r[7]) edrpou[String(r[0]).trim()] = String(r[7]).trim();
    });
  }
  const sup = {}, acc = {}, aiAcc = {}, edits = {}, headerEdits = {};
  values.forEach(function (r) {
    const written = toDate_(r[0]);
    if (!written || Utilities.formatDate(written, TIMEZONE, 'yyyy-MM') !== key) return;
    out.positions++;
    const accId = g(r, 'ID приймання') || g(r, 'recordId') || ('row' + out.positions);
    acc[accId] = true;
    const name = g(r, 'Постачальник') || '—';
    const code = edrpou[g(r, 'ID накладної')] || '';
    const k = code || normSupplier_(name);
    const s = sup[k] || (sup[k] = { key: k, edrpou: code, names: {}, acc: {}, positions: 0, bad: 0, conditional: 0, returned: 0, noDocs: 0 });
    s.names[name] = (s.names[name] || 0) + 1;
    s.acc[accId] = true;
    s.positions++;
    const cps = ['Транспорт', 'Пакування', 'Маркування', 'Документи', 'Органолептика'].map(function (c) { return g(r, c); }).join(' ');
    const verify = g(r, 'Звірка документів ШІ'), decision = g(r, 'Рішення');
    if (/❌/.test(cps) || /^❌/.test(verify) || /^❌/.test(decision)) s.bad++;
    if (/^⚠️/.test(decision)) s.conditional++;
    if (/^❌/.test(decision)) s.returned++;
    if (/^❌/.test(g(r, 'Документи'))) s.noDocs++;
    if (verify) {
      if (/^✅/.test(verify)) out.verify.ok++; else if (/^❌/.test(verify)) out.verify.bad++; else if (/^⏳/.test(verify)) out.verify.wait++; else out.verify.warn++;
    }
    // правки ШІ: лише нова форма (є ID приймання і розпізнана накладна)
    if (g(r, 'ID приймання') && g(r, 'ID накладної')) {
      out.aiPositions++;
      aiAcc[accId] = true;
      g(r, 'Правки контролера').split('; ').forEach(function (e) {
        const m = e.match(/^(Шапка · )?([^:]+): ШІ /);
        if (!m) return;
        if (m[1]) { (headerEdits[m[2]] = headerEdits[m[2]] || {})[accId] = true; }
        else edits[m[2]] = (edits[m[2]] || 0) + 1;
      });
    }
  });
  out.acceptances = Object.keys(acc).length;
  out.aiAcceptances = Object.keys(aiAcc).length;
  out.suppliers = Object.keys(sup).map(function (k) {
    const s = sup[k];
    const names = Object.keys(s.names).sort(function (a, b) { return s.names[b] - s.names[a] || a.length - b.length; });
    return { name: names[0], edrpou: s.edrpou, acceptances: Object.keys(s.acc).length, positions: s.positions, bad: s.bad,
             badPct: Math.round(s.bad / s.positions * 100), conditional: s.conditional, returned: s.returned, noDocs: s.noDocs };
  }).sort(function (a, b) { return b.positions - a.positions; });
  ['Категорія', 'Товар', 'Кількість', 'Партія', 'Вироблено', 'Придатний до', 'Маркування', 'Документи'].forEach(function (f) {
    out.fields.push({ field: f, base: out.aiPositions, edited: edits[f] || 0, pct: out.aiPositions ? Math.round((edits[f] || 0) / out.aiPositions * 100) : 0 });
  });
  ['Постачальник', '№ документа'].forEach(function (f) {
    const n = Object.keys(headerEdits[f] || {}).length;
    out.fields.push({ field: f + ' (шапка)', base: out.aiAcceptances, edited: n, pct: out.aiAcceptances ? Math.round(n / out.aiAcceptances * 100) : 0 });
  });
  return out;
}

function writeReportSheets_(d) {
  const book = dataSpreadsheet_();
  const put = function (name, headers, rows) {
    const sh = ensureSheet_(book, name, headers);
    for (let r = sh.getLastRow(); r >= 2; r--) if (String(sh.getRange(r, 1).getValue()).trim() === d.month) sh.deleteRow(r);   // повторний запуск — замінює місяць
    rows.forEach(function (row) { sh.appendRow([d.month].concat(row).map(sheetText_)); });
  };
  put(REPORT_SUPPLIERS_SHEET, ['Місяць', 'Постачальник', 'ЄДРПОУ', 'Приймань', 'Позицій', 'З ❌', '% з ❌', 'Умовно', 'Повернення', 'Без документа'],
    d.suppliers.map(function (s) { return [s.name, s.edrpou, s.acceptances, s.positions, s.bad, s.badPct + '%', s.conditional, s.returned, s.noDocs]; }));
  put(REPORT_AI_SHEET, ['Місяць', 'Поле', 'Заповнював ШІ', 'Виправлено контролером', '% виправлено'],
    d.fields.map(function (f) { return [f.field, f.base, f.edited, f.pct + '%']; }).concat([
      ['Звірка документів ШІ: ✅ / ❌ / ⚠️ / ⏳', d.verify.ok + d.verify.bad + d.verify.warn + d.verify.wait, '', d.verify.ok + ' / ' + d.verify.bad + ' / ' + d.verify.warn + ' / ' + d.verify.wait]]));
}

function sendReportMail_(d) {
  const th = function (s) { return '<th style="border:1px solid #cbd5e1;padding:4px 7px;background:#e0f2f1;text-align:left">' + esc_(s) + '</th>'; };
  const td = function (s, bad) { return '<td style="border:1px solid #cbd5e1;padding:4px 7px' + (bad ? ';color:#b91c1c;font-weight:bold' : '') + '">' + esc_(String(s)) + '</td>'; };
  let html = '<div style="font-family:Arial,sans-serif;font-size:14px"><h3>Вхідний контроль за ' + esc_(d.month) + '</h3>' +
    '<p>Приймань: <b>' + d.acceptances + '</b>, позицій: <b>' + d.positions + '</b></p>' +
    '<h4>Постачальники</h4><table style="border-collapse:collapse;font-size:13px"><tr>' +
    ['Постачальник', 'ЄДРПОУ', 'Приймань', 'Позицій', 'З ❌', '% з ❌', 'Умовно', 'Повернення', 'Без документа'].map(th).join('') + '</tr>';
  d.suppliers.forEach(function (s) {
    html += '<tr>' + td(s.name) + td(s.edrpou || '—') + td(s.acceptances) + td(s.positions) + td(s.bad, s.bad) + td(s.badPct + '%', s.badPct >= 20) +
      td(s.conditional) + td(s.returned, s.returned) + td(s.noDocs, s.noDocs) + '</tr>';
  });
  html += '</table><h4>ШІ: як часто контролери виправляють заповнене</h4><table style="border-collapse:collapse;font-size:13px"><tr>' +
    ['Поле', 'Заповнював ШІ', 'Виправлено', '% виправлено'].map(th).join('') + '</tr>';
  d.fields.forEach(function (f) { html += '<tr>' + td(f.field) + td(f.base) + td(f.edited) + td(f.pct + '%', f.pct >= 20) + '</tr>'; });
  html += '</table><p>Звірка документів ШІ: ✅ ' + d.verify.ok + ' · ❌ ' + d.verify.bad + ' · ⚠️ ' + d.verify.warn + ' · ⏳ ' + d.verify.wait + '</p>' +
    '<p style="color:#64748b;font-size:12px">Високий % правок поля — ШІ там помиляється частіше; низький — йому можна довіряти. Дані також в аркушах «' +
    REPORT_SUPPLIERS_SHEET + '» і «' + REPORT_AI_SHEET + '».</p></div>';
  const text = 'Вхідний контроль за ' + d.month + ': приймань ' + d.acceptances + ', позицій ' + d.positions + '.\n' +
    d.suppliers.map(function (s) { return s.name + ': позицій ' + s.positions + ', з невідповідностями ' + s.badPct + '%, умовно ' + s.conditional + ', повернення ' + s.returned; }).join('\n');
  sendMail_('QC Звіт вхідного контролю за ' + d.month, text, [], 'incoming', '', 'Вхідний контроль', html);
}

/** Тригер 1-го числа: звіт за попередній місяць. */
function incomingMonthlyReport() {
  if (SECTIONS.indexOf('incoming') === -1) return;
  const now = new Date();
  const y = +Utilities.formatDate(now, TIMEZONE, 'yyyy'), m = +Utilities.formatDate(now, TIMEZONE, 'MM');
  const d = incomingReportData_(m === 1 ? y - 1 : y, m === 1 ? 12 : m - 1);
  writeReportSheets_(d); sendReportMail_(d);
  logEvent_('info', 'report.monthly', { section: 'incoming', details: d.month + ': позицій ' + d.positions });
  return d;
}
/** Вручну з редактора: звіт за поточний місяць (на сьогодні). */
function incomingReportThisMonth() {
  const now = new Date();
  const d = incomingReportData_(+Utilities.formatDate(now, TIMEZONE, 'yyyy'), +Utilities.formatDate(now, TIMEZONE, 'MM'));
  writeReportSheets_(d); sendReportMail_(d);
  Logger.log('Звіт за %s: приймань %s, позицій %s — лист надіслано, аркуші оновлено', d.month, d.acceptances, d.positions);
  return d;
}

// =========================================================================
//  НЕЗАВЕРШЕНІ ПРИЙМАННЯ (3.5.0)
//  Спільні для всіх контролерів: приймання, яке почали на одному планшеті,
//  можна продовжити на іншому. Аркуш «Незавершені приймання» — рядок на
//  приймання: хто почав і коли, хто змінив, постачальник, №, позицій, рішень
//  і стан сторінки (JSON частинами по 45 000 символів). Фото з чернетки —
//  одразу на Drive, у стані лише посилання. Живуть, доки приймання не
//  відправлять чи не видалять; понад 5 днів — щоранку лист керівництву.
//  Одночасні зміни: «Версія» — хто зберігає поверх чужої новішої, отримує
//  conflict і вирішує сам (відкрити чужу чи записати свою).
// =========================================================================
const DRAFTS_SHEET = 'Незавершені приймання';
const DRAFT_COLS = ['ID', 'Створено', 'Почав', 'Змінено', 'Змінив', 'Постачальник', '№ документа', 'Позицій', 'Рішень', 'Тест', 'Версія', 'Створено (мс)', 'Змінено (мс)'];
const DRAFT_COLS_360 = ['Склад повідомлено', 'Склад повідомив'];      // 3.6.0 — додаються до аркуша, створеного раніше
const DRAFT_STATE_COLS = 8;
const DRAFT_CHUNK = 45000;               // клітинка таблиці вміщує до 50 000 символів
const DRAFT_REMIND_DAYS = 5;
const DRAFT_PHOTO_PREFIX = { transport: 'Incoming_CP_transport', marking: 'Incoming_Marking', docs: 'Incoming_Docs', otherDocs: 'Incoming_OtherDocs',
  package: 'Incoming_CP_package', organoleptic: 'Incoming_CP_organoleptic', commonDocs: 'Incoming_Docs', commonOtherDocs: 'Incoming_OtherDocs',
  files: 'Incoming', invoice: 'Incoming_Invoice' };

function draftStateCols_() {
  const out = [];
  for (let i = 1; i <= DRAFT_STATE_COLS; i++) out.push(i === 1 ? 'Стан' : 'Стан ' + i);
  return out;
}
let draftsSheetChecked_ = false;
function draftsSheet_() {
  const sheet = ensureSheet_(dataSpreadsheet_(), DRAFTS_SHEET, DRAFT_COLS.concat(draftStateCols_()).concat(DRAFT_COLS_360));
  if (!draftsSheetChecked_) { DRAFT_COLS_360.forEach(function (n) { ensureColumn_(sheet, n); }); draftsSheetChecked_ = true; }
  return sheet;
}

function draftRows_(sheet) {
  if (!sheet || sheet.getLastRow() < 2) return [];
  const h = headerIndex_(sheet);
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues().map(function (v, i) { return { row: i + 2, v: v, h: h }; });
}
function draftSummary_(r) {
  const g = function (n) { return r.h[n] === undefined ? '' : r.v[r.h[n]]; };
  const createdMs = Number(g('Створено (мс)')) || 0;
  return {
    id: cellStr_(g('ID')).trim(), created: cellStr_(g('Створено')), createdBy: cellStr_(g('Почав')), updated: cellStr_(g('Змінено')), updatedBy: cellStr_(g('Змінив')),
    supplier: cellStr_(g('Постачальник')), docNum: cellStr_(g('№ документа')), positions: Number(g('Позицій')) || 0, decided: Number(g('Рішень')) || 0,
    test: cellStr_(g('Тест')).trim() === 'так', rev: Number(g('Версія')) || 0, createdMs: createdMs, updatedMs: Number(g('Змінено (мс)')) || 0,
    ageDays: createdMs ? Math.floor((Date.now() - createdMs) / 86400000) : 0,
    warehouseAt: cellStr_(g('Склад повідомлено')).trim(), warehouseBy: cellStr_(g('Склад повідомив')).trim()
  };
}
function draftStateOf_(r) {
  let json = '';
  draftStateCols_().forEach(function (n) { const v = r.h[n] === undefined ? '' : String(r.v[r.h[n]] || ''); if (v) json += v.slice(1); });
  return json ? JSON.parse(json) : null;
}
function findDraft_(sheet, id) {
  const rows = draftRows_(sheet);
  for (let i = 0; i < rows.length; i++) if (cellStr_(rows[i].v[rows[i].h['ID']]).trim() === id) return { r: rows[i], sum: draftSummary_(rows[i]) };
  return null;
}
function removeDraft_(id) {
  const sheet = dataSpreadsheet_().getSheetByName(DRAFTS_SHEET);
  if (!sheet || !id) return false;
  const f = findDraft_(sheet, String(id));
  if (!f) return false;
  sheet.deleteRow(f.r.row);
  return true;
}

/** Списки фото в стані сторінки — щоб зберегти нові на Drive, а в стані лишити посилання. */
function draftPhotoLists_(st) {
  const out = [];
  const add = function (list, kind, name) { if (Array.isArray(list)) out.push({ list: list, kind: kind, name: name }); };
  const who = str2_(st.header && st.header.supplier) || 'приймання';
  add(st.transport && st.transport.photos, 'transport', who);
  add(st.commonDocs, 'commonDocs', who); add(st.commonOtherDocs, 'commonOtherDocs', who); add(st.files, 'files', who);
  if (st.invoiceDraftPhoto) { st.invoiceDraftPhoto = [st.invoiceDraftPhoto]; add(st.invoiceDraftPhoto, 'invoice', who); }
  (st.positions || []).forEach(function (p) {
    const name = str2_(p.product) || who;
    add(p.marking, 'marking', name); add(p.docs, 'docs', name); add(p.otherDocs, 'otherDocs', name);
    if (p.cp) { add(p.cp.package, 'package', name); add(p.cp.organoleptic, 'organoleptic', name); }
  });
  return out;
}
function saveDraftPhotos_(st) {
  const links = {};
  draftPhotoLists_(st).forEach(function (L) {
    L.list.forEach(function (ph) {
      if (!ph || ph.link || !ph.data) return;
      const link = savePhotoList_([{ data: ph.data, name: ph.name, type: ph.type }], DRAFT_PHOTO_PREFIX[L.kind], L.name)[0];
      if (link) { ph.link = link; if (ph.id) links[ph.id] = link; }
    });
    for (let i = L.list.length - 1; i >= 0; i--) {
      const ph = L.list[i];
      if (!ph || !ph.link) { L.list.splice(i, 1); continue; }
      delete ph.data; delete ph.thumb;               // у таблицю — лише посилання
    }
  });
  if (Array.isArray(st.invoiceDraftPhoto)) st.invoiceDraftPhoto = st.invoiceDraftPhoto[0] || null;
  return links;
}

function handleListDrafts_(data) {
  requireIncoming_();
  const items = draftRows_(dataSpreadsheet_().getSheetByName(DRAFTS_SHEET)).map(draftSummary_).filter(function (d) { return d.id; })
    .sort(function (a, b) { return b.updatedMs - a.updatedMs; });
  return { result: 'success', version: CODE_VERSION, items: items, remindDays: DRAFT_REMIND_DAYS };
}
function handleGetDraft_(data) {
  requireIncoming_();
  const f = findDraft_(draftsSheet_(), str2_(data.id));
  if (!f) return { result: 'success', version: CODE_VERSION, gone: true };
  return Object.assign({ result: 'success', version: CODE_VERSION, state: draftStateOf_(f.r) }, f.sum);
}
function handleSaveDraft_(data, session) {
  requireIncoming_();
  const id = str2_(data.id);
  if (!id) throw fail_('BAD_REQUEST', 'Не вказано приймання (id)');
  const st = data.state;
  if (!st || typeof st !== 'object' || !Array.isArray(st.positions)) throw fail_('BAD_REQUEST', 'Немає стану приймання');
  const baseRev = Number(data.baseRev) || 0;
  const conflict = function (sum) { return { result: 'success', version: CODE_VERSION, conflict: true, rev: sum.rev, updatedBy: sum.updatedBy, updatedMs: sum.updatedMs }; };
  const gone = { result: 'success', version: CODE_VERSION, gone: true };
  // приймання вже в журналі (відправили з іншого пристрою) — не воскрешаємо
  const inc = dataSpreadsheet_().getSheetByName(st.test ? INCOMING_TEST_SHEET : INCOMING_SHEET);
  if (inc && inc.getLastRow() > 1) {
    const hc = headerIndex_(inc)['recordId'];
    if (hc !== undefined && alreadyWritten_(inc, id + '/1', hc + 1)) return gone;
  }
  // до збереження фото: чужа новіша версія — фото не вантажимо даремно
  const pre = findDraft_(draftsSheet_(), id);
  if (pre && pre.sum.rev !== baseRev) return conflict(pre.sum);
  if (!pre && baseRev > 0) return gone;
  const links = saveDraftPhotos_(st);
  delete st.serverRev;
  const act = st.positions.filter(function (p) { return p && !p.excluded; });
  const supplier = str2_(st.header && st.header.supplier) || str2_(st.invoice && st.invoice.info && st.invoice.info['постачальник']);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw fail_('BUSY', 'Сервер зайнятий іншим записом. Спробуйте ще раз.');
  let out;
  try {
    const sheet = draftsSheet_();
    const cur = findDraft_(sheet, id);
    if (cur && cur.sum.rev !== baseRev) return conflict(cur.sum);
    if (!cur && baseRev > 0) return gone;
    // 3.6.0: номери партій бронюються тут, під блокуванням, — склад отримує остаточні (3.7.0: і тарі, й етикетці)
    let batches = {};
    if (!st.test) {
      try { batches = reserveBatches_(id, st, session.journalName); }
      catch (e) { logEvent_('error', 'reserve.failed', { actor: session.name, section: 'incoming', details: id + ': ' + e }); }
    }
    const json = JSON.stringify(st);
    const chunks = [];
    for (let i = 0; i < json.length; i += DRAFT_CHUNK) chunks.push('J' + json.slice(i, i + DRAFT_CHUNK));   // «J» — щоб таблиця не прочитала частину як число чи формулу
    if (chunks.length > DRAFT_STATE_COLS) throw fail_('TOO_BIG', 'Приймання завелике для збереження на сервері — відправте його або розділіть');
    const h = headerIndex_(sheet), nowMs = Date.now(), rev = (cur ? cur.sum.rev : 0) + 1;
    const row = cur ? cur.r.v.slice() : [];
    while (row.length < sheet.getLastColumn()) row.push('');
    const put = function (name, v) { if (h[name] !== undefined) row[h[name]] = sheetText_(v); };
    if (!cur) { put('ID', id); put('Створено', now_()); put('Почав', session.journalName); put('Створено (мс)', nowMs); }
    put('Змінено', now_()); put('Змінив', session.journalName); put('Змінено (мс)', nowMs);
    put('Постачальник', supplier); put('№ документа', str2_(st.header && st.header.docNum)); put('Позицій', act.length);
    put('Рішень', act.filter(function (p) { return p.decision; }).length); put('Тест', st.test ? 'так' : ''); put('Версія', rev);
    draftStateCols_().forEach(function (n, i) { put(n, chunks[i] || ''); });
    if (cur) sheet.getRange(cur.r.row, 1, 1, row.length).setValues([row]); else sheet.appendRow(row);
    receivingBump_();
    out = { result: 'success', version: CODE_VERSION, rev: rev, links: links, batches: batches, createdBy: cur ? cur.sum.createdBy : session.journalName,
            createdMs: cur ? cur.sum.createdMs : nowMs, updatedBy: session.journalName, updatedMs: nowMs,
            warehouseAt: cur ? cur.sum.warehouseAt : '', warehouseBy: cur ? cur.sum.warehouseBy : '' };
    if (!cur) logEvent_('info', 'draft.created', { actor: session.name, device: data.deviceId, section: 'incoming', details: id + ': ' + (supplier || '—') });
  } finally {
    lock.releaseLock();
  }
  return out;
}
function handleDeleteDraft_(data, session) {
  requireIncoming_();
  const id = str2_(data.id);
  if (!id) throw fail_('BAD_REQUEST', 'Не вказано приймання (id)');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw fail_('BUSY', 'Сервер зайнятий іншим записом. Спробуйте ще раз.');
  try {
    const sheet = dataSpreadsheet_().getSheetByName(DRAFTS_SHEET);
    const f = sheet ? findDraft_(sheet, id) : null;
    if (f) {
      sheet.deleteRow(f.r.row);
      try { cancelReservations_(id); } catch (e) { logEvent_('error', 'reserve.cancelFailed', { section: 'incoming', details: id + ': ' + e }); }
      receivingBump_();
      logEvent_('info', 'draft.deleted', { actor: session.name, device: data.deviceId, section: 'incoming',
        details: id + ': ' + (f.sum.supplier || '—') + ', № ' + (f.sum.docNum || '—') + ', почав ' + (f.sum.createdBy || '—') + ' ' + f.sum.created });
    }
    return { result: 'success', version: CODE_VERSION, deleted: !!f };
  } finally {
    lock.releaseLock();
  }
}

/** Щоранку: незавершені приймання, яким понад 5 днів, — лист керівництву (тестові не враховуємо). */
function remindOldDrafts_() {
  const sheet = dataSpreadsheet_().getSheetByName(DRAFTS_SHEET);
  if (!sheet) return;
  const old = draftRows_(sheet).map(draftSummary_).filter(function (d) { return d.id && !d.test && d.createdMs && d.ageDays >= DRAFT_REMIND_DAYS; })
    .sort(function (a, b) { return a.createdMs - b.createdMs; });
  if (!old.length) return;
  const subject = '⏳ QC: незавершені приймання понад ' + DRAFT_REMIND_DAYS + ' днів — ' + old.length;
  let text = 'Приймання, які почали більше ' + DRAFT_REMIND_DAYS + ' днів тому й досі не відправили:\n\n';
  old.forEach(function (d) {
    text += '• ' + (d.supplier || 'постачальник не вказаний') + ', № ' + (d.docNum || '—') + ' — ' + d.ageDays + ' дн.\n';
    text += '   почав ' + (d.createdBy || '—') + ' ' + d.created + ' · востаннє змінив ' + (d.updatedBy || '—') + ' ' + d.updated + '\n';
    text += '   позицій ' + d.positions + ', рішень ' + d.decided + '\n\n';
  });
  text += 'Завершити або видалити: сторінка вхідного контролю → «📋 Незавершені».\n';
  sendMail_(subject, text, [], 'incoming', '', 'Вхідний контроль');
  logEvent_('info', 'draft.reminder', { section: 'incoming', details: 'незавершених понад ' + DRAFT_REMIND_DAYS + ' днів: ' + old.length });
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
  // фото незавершених приймань (3.5.0) — теж «у записах»: вони чекають відправки, хоч би скільки
  const drafts = dataSpreadsheet_().getSheetByName(DRAFTS_SHEET);
  if (drafts && drafts.getLastRow() > 1) {
    drafts.getRange(2, 1, drafts.getLastRow() - 1, drafts.getLastColumn()).getValues().forEach(function (r) {
      r.forEach(function (cell) { (String(cell).match(/\/d\/[\w-]{10,}/g) || []).forEach(function (m) { used[m.slice(3)] = true; }); });
    });
  }
  const now = Date.now();
  const from = now - ORPHAN_LOOKBACK_DAYS * 86400000, upTo = now - ORPHAN_MIN_AGE_H * 3600000;
  // сховище на Drive власника (3.4.0): там ці фото тепер лежать; трешить сам сервіс (файли його)
  let sFound = 0, sKept = 0, sFresh = 0, sBytes = 0, storeNote = '';
  if (photoStore_()) {
    try {
      const r = photoStoreCall_({ action: 'cleanup', folder: STORE_FOLDER_NAMES.INCOMING, keep: Object.keys(used), since: from, upTo: upTo,
                                  pattern: '^Incoming_(Docs|Marking)_', dryRun: !trash });
      sFound = r.found || 0; sKept = r.kept || 0; sFresh = r.fresh || 0; sBytes = r.bytes || 0;
    } catch (e) { storeNote = ' · сховище: ✗ ' + e.message; }
  }
  const since = Utilities.formatDate(new Date(from), 'UTC', "yyyy-MM-dd'T'HH:mm:ss");
  const it = DriveApp.getFolderById(FOLDERS.INCOMING).searchFiles("modifiedDate > '" + since + "' and title contains 'Incoming_' and trashed = false");
  let found = sFound, kept = sKept, fresh = sFresh, bytes = sBytes;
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
    ' · у записах: ' + kept + ' · свіжіших за ' + ORPHAN_MIN_AGE_H + ' год (не чіпаємо): ' + fresh + storeNote;
  Logger.log(msg);
  if (trash && found) logEvent_('info', 'cleanup.incoming', { section: 'incoming', details: msg });
  return { found: found, trashed: trash ? found : 0, kept: kept, fresh: fresh, mb: mb };
}

// ---------- склад (3.6.0): лист «📦 Партії на склад» і сторінка «Приймання» ----------
// Склад має готувати місце й клеїти внутрішні номери партій, не чекаючи, поки контролер
// дофотографує сертифікати. Тому: номери бронюються під час збереження незавершеного
// приймання (див. резерв вище), контролер натискає «📦 Партії на склад» — складу йде один
// лист: хто приймає, коли, що, з якими номерами, і посилання на сторінку «Приймання».
// Сторінка (QC_Receiving_Board.html) сама оновлюється і показує стан кожного приймання:
// триває / прийнято / умовно (що чекаємо) / повернення — з незавершених і з журналу.
const WAREHOUSE_EMAIL_SHEET = 'email склад';
const BOARD_URL_DEFAULT = 'https://yuriybuz.github.io/quality-controller-notebook./QC_Receiving_Board.html';
const RECEIVING_DAYS_DEFAULT = 7, RECEIVING_DAYS_MAX = 60, RECEIVING_SCAN_ROWS = 2500, RECEIVING_CACHE_SEC = 20;
const RECEIVING_CHECKS = [['Пакування', 'пакування'], ['Маркування', 'маркування'], ['Документи', 'документи'], ['Органолептика', 'органолептика']];

function boardUrl_() {
  let u = '';
  try { u = PropertiesService.getScriptProperties().getProperty('BOARD_URL') || ''; } catch (e) { /* типова адреса */ }
  return String(u).trim() || BOARD_URL_DEFAULT;
}
/** Адреси складу — аркуш «email склад», колонка A з другого рядка. Порожній аркуш створюється, щоб було куди вписати. */
function warehouseRecipients_() {
  const sheet = ensureSheet_(dataSpreadsheet_(), WAREHOUSE_EMAIL_SHEET, ['email складу — кому йде лист «📦 Партії на склад»']);
  if (sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues()
    .map(function (r) { return String(r[0] || '').trim(); })
    .filter(function (v) { return v.indexOf('@') > 0; });
}
/** '2026-12-07T09:05' → '07.12.2026 09:05'; інше — як є. */
function humanDateTime_(v) {
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return m ? m[3] + '.' + m[2] + '.' + m[1] + ' ' + m[4] + ':' + m[5] : cellStr_(v);
}
function decisionKey_(text) {
  const t = String(text || '');
  return t.indexOf('⚠️') === 0 ? 'conditional' : (t.indexOf('❌') === 0 ? 'returned' : (t.indexOf('✅') === 0 ? 'accepted' : ''));
}
/** Позиції незавершеного приймання для складу — лише з товаром. */
function receivingPositionsFromState_(st) {
  const out = [];
  (st.positions || []).forEach(function (p) {
    if (!p || p.excluded || !str2_(p.product)) return;
    const flags = [];
    RECEIVING_CHECKS.forEach(function (c) {
      const k = { 'Пакування': 'package', 'Маркування': 'marking', 'Документи': 'docs', 'Органолептика': 'organoleptic' }[c[0]];
      if (k === 'organoleptic' && NO_ORGANOLEPTIC[p.category]) return;
      if (p.checks && String(p.checks[k] || '').indexOf('❌') === 0) flags.push(c[1] + ' ❌');
    });
    if (p.check && p.check.state === 'done' && p.check.status && p.check.status !== 'ok') flags.push('ШІ: ' + trimText_(p.check.text, 80));
    out.push({ n: out.length + 1, key: str2_(p.key), product: str2_(p.product), category: str2_(p.category), categoryLabel: CATEGORY_LABELS[p.category] || '',
               batch: str2_(p.batch), batchReserved: !!p.batchReserved, mBatch: str2_(p.mBatch), quantity: str2_(p.quantity),
               decision: DECISIONS[p.decision] ? p.decision : '', decisionText: DECISIONS[p.decision] || '',
               condition: p.decision === 'conditional' ? (str2_(p.condition) || 'очікується документ якості') : '', conditionDue: p.decision === 'conditional' ? humanDate_(str2_(p.conditionDue)) : '',
               conditionClosed: '', flags: flags });
  });
  return out;
}
function receivingStatus_(ps, inProgress) {
  if (inProgress) return 'progress';
  if (!ps.some(function (p) { return p.decision; })) return 'written';
  const ret = ps.filter(function (p) { return p.decision === 'returned'; }).length;
  const open = ps.some(function (p) { return p.decision === 'conditional' && !p.conditionClosed; });
  if (ret === ps.length) return 'returned';
  if (ret) return 'mixed';
  return open ? 'conditional' : 'accepted';
}
/** Лист складу: тема, текст, HTML. v: { id, controller, time, supplier, docNum, docDate, positions, link }. */
function warehouseMail_(v) {
  const n = v.positions.length;
  const subject = '📦 Партії: ' + (v.supplier || '—') + ', № ' + (v.docNum || '—') + (v.docDate ? ' від ' + v.docDate : '') + ' — ' + n + ' ' + (n === 1 ? 'позиція' : (n < 5 ? 'позиції' : 'позицій')) +
    (v.final ? ' (приймання завершено)' : ' (приймання QC триває)');
  if (v.final) return warehouseFinalMail_(v, subject);
  let text = 'ПРИЙМАННЯ СИРОВИНИ — для складу\n';
  text += 'Приймає: ' + (v.controller || '—') + '\nДата і час: ' + (v.time || '—') + '\n';
  text += 'Постачальник: ' + (v.supplier || '—') + '\nДокумент: № ' + (v.docNum || '—') + (v.docDate ? ' від ' + v.docDate : '') + '\n\n';
  v.positions.forEach(function (p) {
    text += p.n + '. ' + p.product + ' — ' + (p.quantity || '—') + ' — партія ' + (p.batch || '—') + (p.categoryLabel ? ' (' + p.categoryLabel.toLowerCase() + ')' : '') + '\n';
    if (p.mBatch) text += '   Партія виробника: ' + p.mBatch + '\n';
  });
  text += '\nСтан приймання (триває / прийнято / умовно / повернення) — на сторінці, вона оновлюється сама:\n' + v.link + '\n\n';
  text += 'Приймання QC ще триває: рішення по кожній позиції з\'явиться на сторінці, щойно контролер його завершить. Вхід на сторінку — за вашим PIN.\n';
  const esc = esc_;
  let html = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#111">';
  html += '<p style="margin:0 0 6px;font-size:16px"><b>📦 Приймання сировини — для складу</b></p>';
  html += '<p style="margin:0 0 12px;color:#444">Приймає: <b>' + esc(v.controller || '—') + '</b> · ' + esc(v.time || '—') + '<br>Постачальник: <b>' + esc(v.supplier || '—') + '</b> · документ № ' + esc(v.docNum || '—') + (v.docDate ? ' від ' + esc(v.docDate) : '') + '</p>';
  html += '<table cellpadding="6" cellspacing="0" style="border-collapse:collapse;border:1px solid #cbd5e1;min-width:420px"><tr style="background:#e0f2f1">' +
          '<th style="border:1px solid #cbd5e1;text-align:left">№</th><th style="border:1px solid #cbd5e1;text-align:left">Товар</th><th style="border:1px solid #cbd5e1;text-align:left">Кількість</th><th style="border:1px solid #cbd5e1;text-align:left">Партія внутр.</th><th style="border:1px solid #cbd5e1;text-align:left">Партія виробника</th></tr>';
  v.positions.forEach(function (p) {
    html += '<tr><td style="border:1px solid #cbd5e1">' + p.n + '</td><td style="border:1px solid #cbd5e1">' + esc(p.product) + (p.categoryLabel ? ' <span style="color:#64748b">· ' + esc(p.categoryLabel.toLowerCase()) + '</span>' : '') + '</td>' +
            '<td style="border:1px solid #cbd5e1">' + esc(p.quantity || '—') + '</td><td style="border:1px solid #cbd5e1;font-size:16px"><b>' + esc(p.batch || '—') + '</b></td>' +
            '<td style="border:1px solid #cbd5e1;color:#475569">' + esc(p.mBatch || '—') + '</td></tr>';
  });
  html += '</table>';
  html += '<p style="margin:16px 0 6px"><a href="' + esc(v.link) + '" style="display:inline-block;background:#0A62C4;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:bold">Відкрити стан приймання</a></p>';
  html += '<p style="margin:0;color:#64748b;font-size:12px">Приймання QC ще триває: рішення по кожній позиції (прийнято / умовно / повернення) з\'явиться на сторінці, щойно контролер його завершить; сторінка оновлюється сама. Вхід — за вашим PIN.</p></div>';
  return { subject: subject, text: text, html: html };
}
/**
 * Лист складу, коли приймання вже записано, а «📦 Партії на склад» не натискали (3.6.2):
 * ті самі номери партій і одразу рішення QC по кожній позиції.
 */
function warehouseFinalMail_(v, subject) {
  const esc = esc_;
  const decLine = function (p) {
    return (p.decisionText || '—') + (p.decision === 'conditional' ? ' — ' + (p.condition || 'очікується документ якості') + (p.conditionDue ? ' (до ' + p.conditionDue + ')' : '') : '');
  };
  let text = 'ПРИЙМАННЯ СИРОВИНИ ЗАВЕРШЕНО — для складу\n';
  text += 'Приймав: ' + (v.controller || '—') + '\nДата і час: ' + (v.time || '—') + '\n';
  text += 'Постачальник: ' + (v.supplier || '—') + '\nДокумент: № ' + (v.docNum || '—') + (v.docDate ? ' від ' + v.docDate : '') + '\n\n';
  v.positions.forEach(function (p) {
    text += p.n + '. ' + p.product + ' — ' + (p.quantity || '—') + ' — партія ' + (p.batch || '—') + (p.categoryLabel ? ' (' + p.categoryLabel.toLowerCase() + ')' : '') + '\n';
    if (p.mBatch) text += '   Партія виробника: ' + p.mBatch + '\n';
    text += '   Рішення QC: ' + decLine(p) + '\n';
  });
  text += '\nСтан приймання — на сторінці (умови й повернення оновлюються там):\n' + v.link + '\n\n';
  text += 'Лист надіслано автоматично під час запису приймання: контролер не надсилав складу номери партій заздалегідь. Вхід на сторінку — за вашим PIN.\n';
  const color = function (p) { return { accepted: '#0B7047', conditional: '#9A5B00', returned: '#C01741' }[p.decision] || '#334155'; };
  const td = 'border:1px solid #cbd5e1';
  let html = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#111">';
  html += '<p style="margin:0 0 6px;font-size:16px"><b>📦 Приймання сировини завершено — для складу</b></p>';
  html += '<p style="margin:0 0 12px;color:#444">Приймав: <b>' + esc(v.controller || '—') + '</b> · ' + esc(v.time || '—') + '<br>Постачальник: <b>' + esc(v.supplier || '—') + '</b> · документ № ' + esc(v.docNum || '—') + (v.docDate ? ' від ' + esc(v.docDate) : '') + '</p>';
  html += '<table cellpadding="6" cellspacing="0" style="border-collapse:collapse;border:1px solid #cbd5e1;min-width:520px"><tr style="background:#e0f2f1">' +
          '<th style="' + td + ';text-align:left">№</th><th style="' + td + ';text-align:left">Товар</th><th style="' + td + ';text-align:left">Кількість</th><th style="' + td + ';text-align:left">Партія внутр.</th><th style="' + td + ';text-align:left">Партія виробника</th><th style="' + td + ';text-align:left">Рішення QC</th></tr>';
  v.positions.forEach(function (p) {
    html += '<tr><td style="' + td + '">' + p.n + '</td><td style="' + td + '">' + esc(p.product) + (p.categoryLabel ? ' <span style="color:#64748b">· ' + esc(p.categoryLabel.toLowerCase()) + '</span>' : '') + '</td>' +
            '<td style="' + td + '">' + esc(p.quantity || '—') + '</td><td style="' + td + ';font-size:16px"><b>' + esc(p.batch || '—') + '</b></td>' +
            '<td style="' + td + ';color:#475569">' + esc(p.mBatch || '—') + '</td>' +
            '<td style="' + td + ';color:' + color(p) + '"><b>' + esc(p.decisionText || '—') + '</b>' +
            (p.decision === 'conditional' ? '<br><span style="font-size:12px;color:#444">' + esc(p.condition || 'очікується документ якості') + (p.conditionDue ? ' · до ' + esc(p.conditionDue) : '') + '</span>' : '') + '</td></tr>';
  });
  html += '</table>';
  html += '<p style="margin:16px 0 6px"><a href="' + esc(v.link) + '" style="display:inline-block;background:#0A62C4;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:bold">Відкрити стан приймання</a></p>';
  html += '<p style="margin:0;color:#64748b;font-size:12px">Лист надіслано автоматично під час запису приймання: контролер не надсилав складу номери партій заздалегідь. Коли умову закриють, стан на сторінці оновиться сам. Вхід — за вашим PIN.</p></div>';
  return { subject: subject, text: text, html: html };
}

function handleNotifyWarehouse_(data, session) {
  requireIncoming_();
  const id = str2_(data.id);
  if (!id) throw fail_('BAD_REQUEST', 'Не вказано приймання (id)');
  const sheet = draftsSheet_();
  const f = findDraft_(sheet, id);
  if (!f) throw fail_('NOT_FOUND', 'Приймання ще не збережено на сервері — зачекайте кілька секунд і повторіть');
  const st = draftStateOf_(f.r) || {};
  if (st.test) throw fail_('BAD_REQUEST', 'Тестове приймання складу не надсилаємо');
  const positions = receivingPositionsFromState_(st);
  if (!positions.length) throw fail_('BAD_REQUEST', 'Немає жодної позиції з товаром — підберіть товари, тоді надішліть складу');
  const unreserved = positions.filter(function (p) { return batchCategory_(p.category) && !p.batchReserved; });
  if (unreserved.length) throw fail_('NOT_READY', 'Номери партій ще не зарезервовано (' + unreserved.map(function (p) { return p.product; }).join(', ') + ') — зачекайте кілька секунд і повторіть');
  const list = warehouseRecipients_();
  if (!list.length) throw fail_('NO_RECIPIENTS', 'Немає адрес складу: впишіть їх у аркуш «' + WAREHOUSE_EMAIL_SHEET + '» таблиці QC Data');
  const inv = st.invoice && st.invoice.info ? st.invoice.info : {};
  const link = boardUrl_() + '#' + encodeURIComponent(id);
  const mail = warehouseMail_({
    id: id, controller: session.journalName, time: humanDateTime_(st.header && st.header.datetime), supplier: f.sum.supplier || str2_(inv['постачальник']),
    docNum: f.sum.docNum || str2_(inv['номер']), docDate: str2_(inv['дата']), positions: positions, link: link
  });
  if (!sendMailTo_(list, mail.subject, mail.text, [], 'incoming', 'Вхідний контроль', mail.html)) {
    throw fail_('MAIL_FAILED', 'Лист складу не пішов (квота пошти або збій) — див. «Журнал_подій»');
  }
  const at = now_();
  const h = f.r.h;
  if (h['Склад повідомлено'] !== undefined) sheet.getRange(f.r.row, h['Склад повідомлено'] + 1).setValue(at);
  if (h['Склад повідомив'] !== undefined) sheet.getRange(f.r.row, h['Склад повідомив'] + 1).setValue(session.journalName);
  receivingBump_();
  logEvent_('info', 'warehouse.notified', { actor: session.name, device: data.deviceId, section: 'incoming',
    details: id + ': ' + (f.sum.supplier || '—') + ', № ' + (f.sum.docNum || '—') + ', позицій ' + positions.length + ', адрес ' + list.length + (f.sum.warehouseAt ? ' (повторно, перший лист ' + f.sum.warehouseAt + ')' : '') });
  return { result: 'success', version: CODE_VERSION, sentAt: at, sentBy: session.journalName, recipients: list.length, link: link, again: !!f.sum.warehouseAt };
}

/** Мілісекунди з клітинки «Дата запису» (Date або «дд.мм.рррр гг:хх[:сс]»). */
function cellMs_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') return isNaN(v.getTime()) ? 0 : sheetDate_(v).getTime();
  const m = String(v || '').match(/^(\d{2})\.(\d{2})\.(\d{4})(?:[ ,]+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return 0;
  return new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).getTime();
}
/** Незавершені приймання (не тестові) — для сторінки «Приймання». */
function receivingDrafts_() {
  const sheet = dataSpreadsheet_().getSheetByName(DRAFTS_SHEET);
  const out = [];
  draftRows_(sheet).forEach(function (r) {
    const sum = draftSummary_(r);
    if (!sum.id || sum.test) return;
    let st = null;
    try { st = draftStateOf_(r); } catch (e) { st = null; }
    if (!st) return;
    const inv = st.invoice && st.invoice.info ? st.invoice.info : {};
    const positions = receivingPositionsFromState_(st);
    out.push({ id: sum.id, status: 'progress', supplier: sum.supplier || str2_(inv['постачальник']), docNum: sum.docNum || str2_(inv['номер']), docDate: str2_(inv['дата']),
               controller: sum.createdBy, updatedBy: sum.updatedBy, time: humanDateTime_(st.header && st.header.datetime), startedMs: sum.createdMs, updatedMs: sum.updatedMs,
               sortMs: sum.updatedMs || sum.createdMs, warehouseAt: sum.warehouseAt, warehouseBy: sum.warehouseBy, transport: str2_(st.transport && st.transport.check),
               positions: positions, decided: positions.filter(function (p) { return p.decision; }).length });
  });
  return out;
}
/** Записані приймання за останні days днів, згруповані за «ID приймання». */
function receivingJournal_(days) {
  const sheet = dataSpreadsheet_().getSheetByName(INCOMING_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const h = headerIndex_(sheet);
  const last = sheet.getLastRow(), first = Math.max(2, last - RECEIVING_SCAN_ROWS + 1);
  const values = sheet.getRange(first, 1, last - first + 1, sheet.getLastColumn()).getValues();
  const g = function (r, name) { const i = h[name]; return i === undefined ? '' : cellStr_(r[i]).trim(); };
  const cutoff = Date.now() - days * 86400000;
  const map = {}, order = [];
  values.forEach(function (r, i) {
    const ms = cellMs_(r[h['Дата запису']]);
    if (ms && ms < cutoff) return;
    const rid = g(r, 'recordId');
    const id = g(r, 'ID приймання') || rid || ('row-' + (first + i));
    if (!map[id]) {
      map[id] = { id: id, status: '', supplier: g(r, 'Постачальник'), docNum: g(r, '№ Документа'), docDate: '', controller: g(r, 'Контролер'), time: g(r, 'Час'),
                  writtenMs: ms, sortMs: ms, warehouseAt: g(r, 'Склад повідомлено'), transport: g(r, 'Транспорт'), positions: [] };
      order.push(id);
    }
    const flags = [];
    RECEIVING_CHECKS.forEach(function (c) { if (g(r, c[0]).indexOf('❌') === 0) flags.push(c[1] + ' ❌'); });
    if (g(r, 'Звірка документів ШІ').indexOf('❌') === 0) flags.push('ШІ: ' + trimText_(g(r, 'Звірка документів ШІ').replace(/^❌\s*/, ''), 80));
    if (g(r, 'Перевірка з накладною').indexOf('⚠️') === 0) flags.push('накладна ⚠️');
    const dec = g(r, 'Рішення');
    map[id].positions.push({ n: map[id].positions.length + 1, recordId: rid, product: g(r, 'Товар'), category: g(r, 'Категорія'), categoryLabel: CATEGORY_LABELS[g(r, 'Категорія')] || '',
      batch: g(r, 'Партія'), mBatch: g(r, 'Партія виробника') || g(r, 'Партія виробника (ШІ)'), quantity: g(r, 'Кількість'), decision: decisionKey_(dec), decisionText: dec,
      condition: g(r, 'Умова'), conditionDue: g(r, 'Термін умови'), conditionClosed: g(r, 'Умову закрито'),
      statusChange: g(r, 'Зміна статусу').split('\n').pop(), flags: flags });
  });
  return order.map(function (id) { const a = map[id]; a.status = receivingStatus_(a.positions, false); a.decided = a.positions.filter(function (p) { return p.decision; }).length; return a; });
}
/** Кеш списку приймань живе RECEIVING_CACHE_SEC; будь-яка зміна (запис, незавершене, умова, лист складу) його знецінює. */
function receivingGen_(cache) { return String(cache.get('receiving_gen') || '0'); }
function receivingBump_() {
  try { const c = CacheService.getScriptCache(); c.put('receiving_gen', String((Number(receivingGen_(c)) || 0) + 1), 21600); } catch (e) { /* без кешу — нічого знецінювати */ }
}
function handleListReceiving_(data) {
  requireIncoming_();
  const days = Math.min(RECEIVING_DAYS_MAX, Math.max(1, parseInt(data.days, 10) || RECEIVING_DAYS_DEFAULT));
  let cache = null, cacheKey = '';
  try { cache = CacheService.getScriptCache(); cacheKey = 'receiving_' + receivingGen_(cache) + '_' + days; const hit = cache.get(cacheKey); if (hit) return JSON.parse(hit); } catch (e) { cache = null; }
  const items = receivingDrafts_().concat(receivingJournal_(days))
    .sort(function (a, b) { return (b.status === 'progress' ? 1 : 0) - (a.status === 'progress' ? 1 : 0) || (b.sortMs || 0) - (a.sortMs || 0); });
  const out = { result: 'success', version: CODE_VERSION, items: items, days: days, generatedMs: Date.now(), refreshSec: 30 };
  if (cache) { try { const txt = JSON.stringify(out); if (txt.length < 95000) cache.put(cacheKey, txt, RECEIVING_CACHE_SEC); } catch (e) { /* без кешу */ } }
  return out;
}
