// =========================================================================
//  ЧЕРГА ЗВІРКИ ДОКУМЕНТІВ ШІ — тригер за часом, кожні 5 хв
//
//  Зазвичай сторінка вже перевірила документи кожної позиції (checkPosition),
//  і лист про приймання пішов одразу. Сюди потрапляє те, що на пристрої не
//  встигло: офлайн, збій ШІ, стара сторінка. Прохід:
//   1. розпізнає накладну з фото в Drive (одна на все приймання);
//   2. виконує «⏳ перевірку з накладною»;
//   3. звіряє документ якості ↔ маркування ↔ накладну ↔ поля контролера;
//   4. коли всі позиції приймання готові (або минуло 90 хв, або ключа ШІ
//      немає) — надсилає ОДИН лист про приймання і пише «✅ надіслано».
//  Окремих листів про розбіжності більше немає: усе в листі про приймання.
//
//  Блокування: НЕ ScriptLock на весь прохід — він тримав би записи всіх
//  сторінок акаунта по кілька хвилин, поки ШІ думає. Від двох одночасних
//  проходів береже позначка QUEUE_BUSY_UNTIL у властивостях скрипта.
//
//  Установка: один раз запустити installTriggers() з редактора Apps Script.
// =========================================================================
const FILE_VERSION_VERIFY = '3.7.1';   // версія цього файлу; /exec і selfTest() звіряють усі файли з CODE_VERSION

const VERIFY_EVERY_MIN = 5;
const VERIFY_MAX_ROWS = 10;           // записів з ШІ за прохід; час стереже VERIFY_BUDGET_MS (приймання буває на 9+ позицій)
const VERIFY_BUDGET_MS = 240000;      // 4 хв із 6 дозволених
const VERIFY_MAX_ATTEMPTS = 3;
const VERIFY_LOOKBACK_ROWS = 400;     // дивимось лише хвіст аркуша
const QUEUE_BUSY_MS = 330000;
const SCANNER_ERRORS_SHEET = 'Помилки сканера';
const SCANNER_ERRORS_HEADERS = ['Час', 'Джерело', 'Варник', '№ Завдання', 'Сторона', 'Повідомлення'];

const COL = {   // назви колонок аркуша «Вхідний контроль», якими користується черга
  controller: 'Контролер', supplier: 'Постачальник', docNum: '№ Документа', product: 'Товар', batch: 'Партія',
  quantity: 'Кількість', prodDate: 'Вироблено', expDate: 'Придатний до', checkDocs: 'Документи', recordId: 'recordId',
  invoicePhoto: 'Фото накладної', docsPhoto: 'Фото документа якості', markingPhoto: 'Фото маркування',
  invoiceId: 'ID накладної', invoiceCheck: 'Перевірка з накладною', verify: 'Звірка документів ШІ',
  aiBatch: 'Партія виробника (ШІ)', aiProd: 'Дата виробництва (ШІ)', aiExp: 'Придатний до (ШІ)', mBatch: 'Партія виробника',
  acceptId: 'ID приймання', mail: 'Лист', category: 'Категорія', shelf: 'Залишок терміну'
};

const TRIGGER_HANDLERS = ['processIncomingQueue', 'remindPendingConditions', 'incomingMonthlyReport'];

function installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (TRIGGER_HANDLERS.indexOf(t.getHandlerFunction()) !== -1) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('processIncomingQueue').timeBased().everyMinutes(VERIFY_EVERY_MIN).create();
  // нагадування про умовно прийняте — щодня о 8-й; звіт — 1-го числа о 7-й (за поясом проєкту, Київ)
  ScriptApp.newTrigger('remindPendingConditions').timeBased().everyDays(1).atHour(8).create();
  ScriptApp.newTrigger('incomingMonthlyReport').timeBased().onMonthDay(1).atHour(7).create();
  Logger.log('Тригери: processIncomingQueue кожні %s хв, remindPendingConditions щодня о 8, incomingMonthlyReport 1-го о 7', VERIFY_EVERY_MIN);
  logEvent_('info', 'verify.triggerInstalled', { details: 'черга кожні ' + VERIFY_EVERY_MIN + ' хв; нагадування щодня; звіт щомісяця' });
}

function splitLinks_(value) {
  return String(value || '').split(/[;,\n]+/).map(function (s) { return s.trim(); }).filter(function (s) { return /^https?:\/\//.test(s); });
}
function attemptOf_(text) {
  const m = String(text || '').match(/(\d)\/3/);
  return m ? parseInt(m[1], 10) : 0;
}
function isFinal_(text) { return /\(3\/3\)|не вдалося|не читається|немає фото/.test(String(text || '')); }

/** Значення клітинки як 'yyyy-mm-dd' (таблиця віддає дати об'єктами Date). */
function cellIso_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(sheetDate_(v), TIMEZONE, 'yyyy-MM-dd');
  return String(v === null || v === undefined ? '' : v).trim();
}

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

function readIncomingTail_(sheetName) {
  const sheet = dataSpreadsheet_().getSheetByName(sheetName || INCOMING_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return null;
  const lastCol = sheet.getLastColumn();
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
  const c = {};
  Object.keys(COL).forEach(function (k) { c[k] = headers.indexOf(COL[k]); });
  if (c.verify === -1 || c.invoiceCheck === -1) return null;     // старий аркуш без нових колонок
  const last = sheet.getLastRow();
  const first = Math.max(2, last - VERIFY_LOOKBACK_ROWS + 1);
  const values = sheet.getRange(first, 1, last - first + 1, lastCol).getValues();
  const h = {};
  headers.forEach(function (name, i) { if (name && h[name] === undefined) h[name] = i; });
  return { sheet: sheet, c: c, h: h, first: first, values: values, test: sheetName === INCOMING_TEST_SHEET };
}

function processIncomingQueue() {
  if (SECTIONS.indexOf('incoming') === -1) return;
  const props = PropertiesService.getScriptProperties();
  if (parseInt(props.getProperty('QUEUE_BUSY_UNTIL') || '0', 10) > Date.now()) return;   // попередній прохід ще працює
  props.setProperty('QUEUE_BUSY_UNTIL', String(Date.now() + QUEUE_BUSY_MS));
  const started = Date.now();
  try {
    let done = 0;
    // робочий журнал і тестовий аркуш (3.4.0) — однаково
    [INCOMING_SHEET, INCOMING_TEST_SHEET].forEach(function (name) {
      const t = readIncomingTail_(name);
      if (!t) return;
      // Без ключа ШІ звірку не чіпаємо (записи чекають з «⏳», спроби не витрачаються)
      if (aiEnabled_()) {
        for (let i = t.values.length - 1; i >= 0 && done < VERIFY_MAX_ROWS; i--) {
          if (Date.now() - started > VERIFY_BUDGET_MS) break;
          const needs = rowNeeds_(t.values[i], t.c);
          if (!needs) continue;
          processIncomingRow_(t, i, needs);
          done++;
        }
      }
      sendDeferredMails_(t);
    });
  } finally {
    props.deleteProperty('QUEUE_BUSY_UNTIL');
  }
}

/** Пише клітинку і в аркуш, і в прочитаний масив — щоб далі в проході бачити нове значення. */
function setCellT_(t, i, colIdx, value) {
  if (colIdx < 0) return;
  // Номер рядка звіряємо за recordId: аркуш могли відсортувати чи вставити рядок, поки працював ШІ —
  // тоді результат ліг би в чужий рядок
  const rid = t.c.recordId >= 0 ? t.values[i][t.c.recordId] : '';
  const row = rowByValue_(t.sheet, t.c.recordId + 1, rid, t.first + i);
  if (!row) {
    logEvent_('error', 'verify.rowLost', { section: 'incoming', details: 'рядок ' + rid + ' не знайдено — «' + String(value).slice(0, 60) + '» не записано' });
    return;
  }
  t.sheet.getRange(row, colIdx + 1).setValue(sheetText_(value));
  t.values[i][colIdx] = value;
}

function scannerError_(who, ref, stage, message) {
  try {
    const sheet = ensureSheet_(dataSpreadsheet_(), SCANNER_ERRORS_SHEET, SCANNER_ERRORS_HEADERS);
    sheet.appendRow([now_(), 'Вхідний контроль', trimText_(who, 80), trimText_(ref, 80), trimText_(stage, 40), trimText_(message, 400)]);
  } catch (e) { console.error('scannerError_: ' + e); }
}

function processIncomingRow_(t, i, needs) {
  const c = t.c, row = t.values[i];
  const who = String(row[c.controller] || '');
  const ref = String(row[c.docNum] || '') + ' / ' + String(row[c.recordId] || '');
  const rec = { supplier: row[c.supplier], docNum: row[c.docNum], product: row[c.product], quantity: row[c.quantity] };
  let invoiceId = String(row[c.invoiceId] || '').trim();
  let z = String(row[c.invoiceCheck] || '').trim();

  // 1. Накладну не розпізнали на пристрої — розпізнаємо з фото в Drive і ставимо
  //    ID усім рядкам того самого приймання (одна накладна — одне розпізнавання)
  if (needs.invoice) {
    const photo = splitLinks_(row[c.invoicePhoto])[0];
    try {
      const inv = recognizeInvoiceBlob_(driveBlob_(photo), { id: invoiceId_(), link: photo, who: who });
      invoiceId = inv.id;
      const acc = c.acceptId >= 0 ? String(row[c.acceptId] || '') : '';
      t.values.forEach(function (r, j) {
        const same = j === i || (acc && String(r[c.acceptId] || '') === acc) || (!acc && splitLinks_(r[c.invoicePhoto])[0] === photo);
        if (same && !String(r[c.invoiceId] || '').trim()) setCellT_(t, j, c.invoiceId, invoiceId);
      });
    } catch (e) {
      const n = attemptOf_(z) + 1;
      z = n >= VERIFY_MAX_ATTEMPTS ? '⚠️ не перевірено (3/3): накладну не розпізнано: ' + e.message
                                   : '⏳ не виконана (спроба ' + n + '/3: ' + e.message + ')';
      setCellT_(t, i, c.invoiceCheck, z);
      scannerError_(who, ref, 'накладна', e.message);
      logEvent_('error', 'verify.invoiceFailed', { actor: who, section: 'incoming', details: ref + ': ' + e.message });
      return;
    }
  }

  // 2. Перевірка з накладною, яку пристрій не зробив: рядок підбирає ШІ
  let lineIndex = parseInt((z.match(/рядок (\d+)/) || [])[1], 10) || 0;
  if (needs.check && invoiceId) {
    try {
      const inv = loadInvoice_(invoiceId);
      if (!inv) throw new Error('накладну ' + invoiceId + ' не знайдено в аркуші');
      const res = checkRecordAgainstInvoice_(inv, rec);
      lineIndex = res.lineIndex;
      setCellT_(t, i, c.invoiceCheck, formatInvoiceCheck_({ status: res.ok ? 'ok' : 'mismatch', mismatches: res.mismatches, lineIndex: res.lineIndex }) + ' · сервер');
    } catch (e) {
      const n = attemptOf_(z) + 1;
      setCellT_(t, i, c.invoiceCheck, n >= VERIFY_MAX_ATTEMPTS ? '⚠️ не перевірено (3/3): ' + e.message : '⏳ не виконана (спроба ' + n + '/3: ' + e.message + ')');
      scannerError_(who, ref, 'звірка з накладною', e.message);
      logEvent_('error', 'verify.checkFailed', { actor: who, section: 'incoming', details: ref + ': ' + e.message });
    }
  }

  // 3. Документ якості ↔ маркування ↔ накладна ↔ поля контролера
  if (!needs.docs) return;
  const aa = String(row[c.verify] || '');
  const docLinks = splitLinks_(row[c.docsPhoto]);
  const markLinks = splitLinks_(row[c.markingPhoto]);
  const docsAbsent = !docLinks.length && String(row[c.checkDocs] || '').indexOf('❌') !== -1;
  if (!docLinks.length && !docsAbsent) { setCellT_(t, i, c.verify, '⚠️ немає фото документа якості'); return; }
  if (!markLinks.length) { setCellT_(t, i, c.verify, docsAbsent ? '❌ документ якості відсутній' : '⚠️ немає фото маркування'); return; }
  try {
    const inv = invoiceId ? loadInvoice_(invoiceId) : null;
    let line = null;
    if (inv && inv['рядки'].length) {
      if (!lineIndex) { const m = matchInvoiceLine_(inv, String(rec.product || ''), String(rec.quantity || '')); lineIndex = m.index; }
      line = lineIndex ? inv['рядки'][lineIndex - 1] : null;
    }
    const docBlobs = docLinks.slice(0, 6).map(driveBlob_).filter(Boolean);
    const markBlobs = markLinks.slice(0, 3).map(driveBlob_).filter(Boolean);
    const product = String(rec.product || '');
    // ті самі фото документа в іншому рядку цього приймання → документ спільний на кілька товарів
    const accId = c.acceptId >= 0 ? String(row[c.acceptId] || '').trim() : '';
    const commonDoc = !!accId && docLinks.length > 0 && t.values.some(function (r, j) {
      return j !== i && String(r[c.acceptId] || '').trim() === accId && String(r[c.docsPhoto] || '') === String(row[c.docsPhoto] || '');
    });
    const parts = [{ text: promptPositionDocs_({ docPages: docBlobs.length, markingPhotos: markBlobs.length, product: product, invoiceLine: lineForAi_(line), commonDoc: commonDoc }) }]
      .concat(docBlobs.map(aiImagePartFromBlob_)).concat(markBlobs.map(aiImagePartFromBlob_));
    const ai = aiAsk_(parts, { json: true });
    const r = evaluateDocsCheck_(ai.data, { line: line, product: product, docPages: docBlobs.length, markingPhotos: markBlobs.length, docsAbsent: docsAbsent,
      entered: { prodDate: cellIso_(row[c.prodDate]), expDate: cellIso_(row[c.expDate]) } });
    if (r.unreadable) {
      setCellT_(t, i, c.verify, '⚠️ помилка ШІ: не вдалося прочитати фото (' + r.unreadable + ')');
      scannerError_(who, ref, 'звірка документів', 'фото не читається: ' + r.unreadable);
      return;
    }
    const text = docsCheckText_(r, docsAbsent);
    setCellT_(t, i, c.verify, text);
    setCellT_(t, i, c.aiBatch, textCell_(r.batch || ''));
    // 3.7.0: «Партія» — завжди наш номер. Партію виробника, якої контролер не вписав (ШІ на пристрої
    // не встиг), черга кладе в «Партія виробника» — для простежуваності
    if (r.batch && c.mBatch >= 0 && !String(row[c.mBatch] || '').trim()) setCellT_(t, i, c.mBatch, textCell_(r.batch));
    setCellT_(t, i, c.aiProd, r.prodDate || '');
    setCellT_(t, i, c.aiExp, r.expDate || '');
    // залишок терміну: з полів позиції, а якщо їх не заповнили — з дат, які прочитав ШІ
    if (c.shelf >= 0 && !String(row[c.shelf] || '').trim()) {
      const left = shelfLeft_(cellIso_(row[c.prodDate]) || r.prodIso, cellIso_(row[c.expDate]) || r.expIso, cellIso_(row[1]));
      if (left) setCellT_(t, i, c.shelf, left);
    }
    logEvent_('info', r.status === 'ok' && !docsAbsent ? 'verify.ok' : 'verify.mismatch', { actor: who, section: 'incoming', details: ref + ': ' + text + ' · ' + ai.model });
  } catch (e) {
    const n = attemptOf_(aa) + 1;
    setCellT_(t, i, c.verify, n >= VERIFY_MAX_ATTEMPTS ? '⚠️ помилка ШІ: не вдалося (3/3): ' + e.message : '⚠️ помилка ШІ ' + n + '/3: ' + e.message);
    scannerError_(who, ref, 'звірка документів', e.message);
    logEvent_('error', 'verify.docsFailed', { actor: who, section: 'incoming', details: ref + ': спроба ' + n + ': ' + e.message });
  }
}

/** Відкладені листи: приймання, у яких «Лист» = «⏳ після звірки ШІ». */
function sendDeferredMails_(t) {
  const c = t.c;
  if (c.mail < 0 || c.acceptId < 0) return;
  const props = PropertiesService.getScriptProperties();
  const groups = {}, orderIds = [];
  t.values.forEach(function (r, i) {
    if (String(r[c.mail] || '').indexOf('⏳') !== 0) return;
    const id = String(r[c.acceptId] || '').trim();
    if (!id) return;
    if (!groups[id]) { groups[id] = []; orderIds.push(id); }
    groups[id].push(i);
  });
  if (!orderIds.length) return;
  // Квоту дивимось наперед: без неї лист не піде, а читати фото з Drive щопроходу марно
  if (MailApp.getRemainingDailyQuota() < 1) return;
  const aiOn = aiEnabled_();
  orderIds.forEach(function (id) {
    const idx = groups[id];
    let meta = null;
    try { meta = JSON.parse(props.getProperty('acc_' + id) || 'null'); } catch (e) { meta = null; }
    const written = toDate_(t.values[idx[0]][0]);
    const ageMin = ((meta && meta.at) ? Date.now() - meta.at : (written ? Date.now() - written.getTime() : 0)) / 60000;
    const pending = idx.some(function (i) {
      const r = t.values[i];
      return rowPending_(r[c.verify], r[c.invoiceCheck], !!(String(r[c.invoiceId] || '').trim() || splitLinks_(r[c.invoicePhoto]).length));
    });
    if (pending && aiOn && ageMin < ACCEPT_MAIL_MAX_WAIT_MIN) return;      // ще чекаємо ШІ
    let sent = false;
    try {
      sent = sendAcceptanceMail_(acceptanceViewFromRows_(idx.map(function (i) { return t.values[i]; }), t.h, meta, t.test));
    } catch (e) {
      logEvent_('error', 'mail.acceptanceFailed', { section: 'incoming', details: 'ID ' + id + ': ' + e });
    }
    if (sent) {
      const mark = '✅ надіслано ' + now_() + (pending ? ' (звірка ШІ не завершена)' : '');
      idx.forEach(function (i) { setCellT_(t, i, c.mail, mark); });
      props.deleteProperty('acc_' + id);
      logEvent_('info', 'mail.acceptance', { section: 'incoming', details: 'ID ' + id + ', позицій: ' + idx.length + (pending ? ', не дочекавшись ШІ' : '') });
    } else if (ageMin > ACCEPT_MAIL_GIVE_UP_MIN) {
      idx.forEach(function (i) { setCellT_(t, i, c.mail, '❌ не надіслано (див. Журнал_подій)'); });
      props.deleteProperty('acc_' + id);
    } else {
      idx.forEach(function (i) { if (String(t.values[i][c.mail]).indexOf(MAIL_RETRY_MARK) !== 0) setCellT_(t, i, c.mail, MAIL_RETRY_MARK); });
    }
  });
}

function fmtMismatch_(m) {
  if (m['текст']) return m['що'] + ': ' + m['текст'];
  return m['що'] + ': ' + m['докА'] + ' — ' + m['значА'] + ' / ' + m['докБ'] + ' — ' + m['значБ'];
}

/**
 * Висновок з відповіді ШІ — чиста функція, її ганяють тести.
 * Правила:
 *  - що на фото насправді: документ якості — не накладна/рахунок; маркування —
 *    упаковка, а не документ. Інакше «❌ на фото не …» (раніше накладна, знята
 *    як сертифікат і як маркування, давала «✅ Збігається»);
 *  - назви за висновком ШІ: накладна ↔ документ ↔ маркування ↔ наш довідник;
 *  - партія виробника документ ↔ маркування;
 *  - дати виробництва і придатності документ ↔ маркування ↔ поля контролера;
 *    «придатний до» рахується з дати виробництва і терміну («24 міс.»), якщо
 *    самої дати немає;
 *  - кількість у документі менша за накладну — розбіжність;
 *  - не видно ні партії, ні дат — «⚠️ не вдалося звірити», а не ✅.
 * «Партія» в таблиці — наш внутрішній номер, її тут не порівнюємо.
 * ctx.docPages / ctx.markingPhotos — скільки фото кожного виду (за замовчуванням є).
 */
function evaluateDocsCheck_(data, ctx) {
  data = data || {};
  ctx = ctx || {};
  const doc = data['документ_якості'] || {};
  const mark = data['маркування'] || {};
  const names = data['назви_узгоджені'] || {};
  const line = ctx.line || null;
  const ent = ctx.entered || {};
  const hasDoc = ctx.docPages === undefined ? true : !!ctx.docPages;
  const hasMark = ctx.markingPhotos === undefined ? true : !!ctx.markingPhotos;
  const out = { ok: true, status: 'ok', mismatches: [], batch: '', prodDate: '', expDate: '', prodIso: '', expIso: '',
                expComputed: false, expNote: '', unreadable: '', nothing: false };
  const add = function (what, a, va, b, vb) { out.mismatches.push({ 'що': what, 'докА': a, 'значА': va || '—', 'докБ': b, 'значБ': vb || '—' }); };
  const addText = function (what, text) { out.mismatches.push({ 'що': what, 'текст': text }); };

  if (String(data['читабельність'] || '') === 'не читається') {
    out.unreadable = names['пояснення'] || 'не читається'; out.ok = false; out.status = 'warn'; return out;
  }

  // що насправді на фото
  const docType = String(doc['тип'] || '').trim(), markType = String(mark['тип'] || '').trim();
  if (hasDoc && docType && docType !== 'документ якості') addText('документ якості', 'на фото не документ якості, а «' + docType + '»');
  if (hasMark && markType && markType !== 'маркування упаковки') addText('маркування', 'на фото не маркування упаковки, а «' + markType + '»');
  const D = hasDoc && (!docType || docType === 'документ якості') ? doc : {};
  const M = hasMark && (!markType || markType === 'маркування упаковки') ? mark : {};
  const dOk = D === doc, mOk = M === mark;

  // термін → «придатний до»
  const expOf = function (src) {
    if (src['придатний_до']) return { value: src['придатний_до'], computed: false };
    const life = parseShelfLife_(src['термін_придатності']);
    const prod = fullIsoDate_(src['дата_виробництва']);
    if (life && prod) return { value: addShelfLife_(prod, life), computed: true, life: src['термін_придатності'] };
    return { value: '', computed: false };
  };
  const dExp = expOf(D), mExp = expOf(M);

  // назви
  if (line && dOk && names['накладна_документ'] === false) add('назва товару', 'накладна', line['назва'], 'документ якості', D['назва_товару']);
  if (dOk && mOk && names['документ_маркування'] === false) add('назва товару', 'документ якості', D['назва_товару'], 'маркування', M['назва_товару']);
  if (line && mOk && !hasDoc && names['накладна_маркування'] === false) add('назва товару', 'накладна', line['назва'], 'маркування', M['назва_товару']);
  if (ctx.product && mOk && names['наш_товар_маркування'] === false) add('назва товару', 'наш довідник', ctx.product, 'маркування', M['назва_товару']);

  // партія виробника
  if (D['партія_виробника'] && M['партія_виробника'] && normBatch_(D['партія_виробника']) !== normBatch_(M['партія_виробника'])) {
    add('партія виробника', 'документ якості', D['партія_виробника'], 'маркування', M['партія_виробника']);
  }
  // дати
  const datePairs = [
    ['дата виробництва', 'документ якості', D['дата_виробництва'], 'маркування', M['дата_виробництва']],
    ['дата виробництва', 'документ якості', D['дата_виробництва'], 'поле «Вироблено»', ent.prodDate],
    ['дата виробництва', 'маркування', M['дата_виробництва'], 'поле «Вироблено»', ent.prodDate],
    ['придатний до', 'документ якості', dExp.value, 'маркування', mExp.value],
    ['придатний до', 'документ якості', dExp.value, 'поле «Придатний до»', ent.expDate],
    ['придатний до', 'маркування', mExp.value, 'поле «Придатний до»', ent.expDate]
  ];
  datePairs.forEach(function (p) {
    if (p[2] && p[4] && !sameDate_(p[2], p[4])) add(p[0], p[1], normDateHuman_(p[2]), p[3], normDateHuman_(p[4]));
  });
  // кількість
  if (line && D['кількість'] && line['кількість'] !== null && line['кількість'] !== undefined) {
    const q = qtyBase_(parseQty_(D['кількість']));
    const l = qtyBase_(parseQty_(String(line['кількість']) + (line['од_виміру'] ? ' ' + line['од_виміру'] : '')));
    if (q && l && (!q.unit || !l.unit || q.unit === l.unit) && q.value < l.value - 0.0005) {
      add('кількість', 'документ якості', D['кількість'], 'накладна', fmtNum_(line['кількість']) + (line['од_виміру'] ? ' ' + line['од_виміру'] : ''));
    }
  }

  // що витягли — для колонок AB–AD і для автозаповнення на сторінці (маркування першим: воно на самому товарі)
  out.batch = M['партія_виробника'] || D['партія_виробника'] || '';
  out.prodDate = M['дата_виробництва'] || D['дата_виробництва'] || '';
  const expPick = mExp.value ? mExp : dExp;
  out.expDate = expPick.value ? (expPick.computed ? normDateHuman_(expPick.value) + ' (розраховано: ' + expPick.life + ')' : expPick.value) : '';
  out.prodIso = fullIsoDate_(out.prodDate);
  out.expIso = expPick.value ? fullIsoDate_(expPick.value) : '';
  out.expComputed = !!expPick.computed;
  out.expNote = expPick.computed ? 'розраховано з терміну «' + expPick.life + '»' : '';

  const anything = out.batch || D['дата_виробництва'] || M['дата_виробництва'] || dExp.value || mExp.value;
  out.nothing = !anything && (dOk || mOk);
  out.ok = out.mismatches.length === 0 && !out.nothing;
  out.status = out.mismatches.length ? 'mismatch' : (out.nothing ? 'warn' : 'ok');
  return out;
}

/** Текст колонки «Звірка документів ШІ». */
function docsCheckText_(r, docsAbsent) {
  if (r.unreadable) return '⚠️ фото не читається: ' + r.unreadable;
  const list = r.mismatches.map(fmtMismatch_).join('; ');
  const absent = docsAbsent ? 'документ якості відсутній' : '';
  if (r.status === 'mismatch') return '❌ ' + [absent, list].filter(Boolean).join('; ');
  if (r.status === 'warn') return (docsAbsent ? '❌ документ якості відсутній; ' : '⚠️ ') + 'не вдалося звірити: на фото не видно партії і дат';
  return docsAbsent ? '❌ документ якості відсутній' : '✅ Збігається';
}

function normDateHuman_(v) {
  const n = normDate_(v);
  if (!n) return String(v);
  const p = n.split('-');
  return p.length === 3 ? p[2] + '.' + p[1] + '.' + p[0] : p[1] + '.' + p[0];
}
