// =========================================================================
//  ШІ (Gemini) — лише з сервера
//
//  Ключ і модель живуть у властивостях скрипта (редактор Apps Script →
//  Налаштування проєкту → Властивості скрипта), у фронтенд не потрапляють:
//    GEMINI_API_KEY   — ключ із Google AI Studio (обов'язково)
//    GEMINI_MODEL     — закріпити одну модель (необов'язково)
//    GEMINI_THINKING  — рівень «роздумів»: minimal | low | medium | high | off
//                       (типово low: для читання документів досить, і втричі швидше)
//    GEMINI_MODEL_OK  — службова: остання модель, що реально відповіла
//
//  Механізм той самий, що в сканері варок («Варки AI»): generateContent з
//  responseMimeType application/json, моделі пробуються по черзі, бо Google
//  закриває старі, а ListModels їх ще показує. Виклик іде через UrlFetchApp.
//  temperature більше НЕ шлемо: з Gemini 3.6 Flash вона ігнорується, а нові
//  моделі на неї відповідають 400 (лист Google AI Studio від 07.10.2026).
//  Замість thinking_budget — thinkingLevel.
// =========================================================================
const FILE_VERSION_AI = '3.7.2';   // версія цього файлу; /exec і selfTest() звіряють усі файли з CODE_VERSION

const AI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/';
const AI_MODEL_PREFS = [
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-flash-latest',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite'
];
const AI_RETRY_SLEEP_MS = 1500;

function aiProps_() { return PropertiesService.getScriptProperties(); }

function aiEnabled_() {
  return !!aiProps_().getProperty('GEMINI_API_KEY');
}

function aiKey_() {
  const key = aiProps_().getProperty('GEMINI_API_KEY');
  if (!key) throw fail_('AI_NOT_CONFIGURED', 'Ключ ШІ не задано: Властивості скрипта → GEMINI_API_KEY');
  return key;
}

/** Черга моделей: закріплена → остання робоча → список переваг. */
function aiModels_() {
  const props = aiProps_();
  const list = [];
  [props.getProperty('GEMINI_MODEL'), props.getProperty('GEMINI_MODEL_OK')].concat(AI_MODEL_PREFS).forEach(function (m) {
    if (m && list.indexOf(m) === -1) list.push(m);
  });
  return list;
}

function aiErrorText_(data, fallback) {
  const e = data && data.error;
  if (!e) return fallback;
  return (e.message || fallback) + (e.status ? ' [' + e.status + ']' : '');
}

// Модель закрито або її не існує — пробуємо наступну
function aiDeadModel_(err) {
  const t = String(err && err.message || '').toLowerCase();
  return err.httpStatus === 404 || /not found|no longer available|not supported|deprecated|is not available/.test(t);
}
// Перевантаження або миттєвий ліміт — одна повторна спроба
function aiBusy_(err) {
  const t = String(err && err.message || '').toLowerCase();
  return err.httpStatus === 429 || err.httpStatus === 503 || /overloaded|resource_exhausted|unavailable|rate limit/.test(t);
}

function aiThinkingLevel_(model) {
  const level = String(aiProps_().getProperty('GEMINI_THINKING') || 'low').trim().toLowerCase();
  if (!level || level === 'off') return '';
  if (aiProps_().getProperty('GEMINI_NO_THINKING_' + model)) return '';   // модель рівня не приймає
  return level;
}

function aiCallOnce_(model, parts, json) {
  const level = aiThinkingLevel_(model);
  const payload = { contents: [{ parts: parts }], generationConfig: {} };
  if (json) payload.generationConfig.responseMimeType = 'application/json';
  if (level) payload.generationConfig.thinkingConfig = { thinkingLevel: level };
  const send = function (body) {
    return UrlFetchApp.fetch(AI_ENDPOINT + model + ':generateContent?key=' + encodeURIComponent(aiKey_()), {
      method: 'post', contentType: 'application/json',
      payload: JSON.stringify(body), muteHttpExceptions: true
    });
  };
  let res = send(payload);
  let code = res.getResponseCode();
  let data = {};
  try { data = JSON.parse(res.getContentText()); } catch (e) { /* не JSON — нижче впаде як HTTP */ }
  // Модель не знає thinkingLevel (старіша або інша лінійка) — повторюємо без нього і запам'ятовуємо
  if (code === 400 && level && /thinking/i.test(aiErrorText_(data, ''))) {
    aiProps_().setProperty('GEMINI_NO_THINKING_' + model, '1');
    delete payload.generationConfig.thinkingConfig;
    res = send(payload); code = res.getResponseCode(); data = {};
    try { data = JSON.parse(res.getContentText()); } catch (e) { /* див. вище */ }
  }
  if (code !== 200) {
    const err = new Error(aiErrorText_(data, 'HTTP ' + code));
    err.httpStatus = code;
    throw err;
  }
  const cand = data.candidates && data.candidates[0];
  const cParts = cand && cand.content && cand.content.parts;
  const text = cParts ? cParts.map(function (p) { return p.text || ''; }).join('') : '';
  if (!text) {
    if (data.promptFeedback && data.promptFeedback.blockReason) {
      throw new Error('Запит заблоковано фільтром Google: ' + data.promptFeedback.blockReason);
    }
    throw new Error('Модель повернула порожню відповідь' + (cand && cand.finishReason ? ' (' + cand.finishReason + ')' : ''));
  }
  return text.trim();
}

/**
 * Запит до ШІ. parts — масив { text } / { inline_data }.
 * opts.json — чекати JSON і розібрати його.
 * Повертає { text, data, model }. Помилки ключа або білінгу піднімає одразу,
 * закриті моделі перебирає, перевантаження пробує ще раз.
 */
function aiAsk_(parts, opts) {
  opts = opts || {};
  const models = aiModels_();
  let lastErr = null;
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    try {
      return aiFinish_(aiCallOnce_(model, parts, opts.json), model, opts.json);
    } catch (e) {
      lastErr = e;
      if (aiBusy_(e)) {
        Utilities.sleep(AI_RETRY_SLEEP_MS);
        try {
          return aiFinish_(aiCallOnce_(model, parts, opts.json), model, opts.json);
        } catch (e2) {
          lastErr = e2;
          if (!aiDeadModel_(e2) && !aiBusy_(e2)) throw e2;
        }
      } else if (!aiDeadModel_(e)) {
        throw e;      // невірний ключ, білінг, заблокований запит — перебором не лікується
      }
      if (aiProps_().getProperty('GEMINI_MODEL_OK') === model) aiProps_().deleteProperty('GEMINI_MODEL_OK');
    }
  }
  throw lastErr || new Error('Жодна модель Gemini не відповіла. Перевірте ключ і білінг проєкту.');
}

function aiFinish_(text, model, json) {
  if (aiProps_().getProperty('GEMINI_MODEL_OK') !== model) aiProps_().setProperty('GEMINI_MODEL_OK', model);
  const out = { text: text, model: model, data: null };
  if (json) out.data = aiParseJson_(text);
  return out;
}

/** JSON з відповіді моделі: прибрати ```-огорожу, взяти від першої { до останньої }. */
function aiParseJson_(text) {
  let t = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a === -1 || b === -1) throw new Error('ШІ повернув не JSON: ' + trimText_(t, 120));
  t = t.slice(a, b + 1);
  try { return JSON.parse(t); }
  catch (e) { throw new Error('ШІ повернув зіпсований JSON: ' + trimText_(t, 120)); }
}

/** Фото з браузера (data:image/jpeg;base64,…) → частина запиту. */
function aiImagePart_(photo) {
  const raw = String(photo && photo.data || photo || '');
  const m = raw.match(/^data:([^;,]+);base64,(.+)$/);
  if (!m) throw new Error('Фото не у форматі data:…;base64');
  return { inline_data: { mime_type: m[1], data: m[2] } };
}

/** Файл із Drive за посиланням або id → частина запиту (з тим самим blob для вкладень). */
// driveFileId_ — у Catalog.gs (одна функція на проєкт)
function driveBlob_(link) {
  const id = driveFileId_(link);
  if (!id) return null;
  return DriveApp.getFileById(id).getBlob();
}
function aiImagePartFromBlob_(blob) {
  return { inline_data: { mime_type: blob.getContentType() || 'image/jpeg', data: Utilities.base64Encode(blob.getBytes()) } };
}

// =========================================================================
//  ПОРІВНЯННЯ БЕЗ ШІ — чисті функції, їх перевіряють unit-тести
// =========================================================================

/** Постачальник: без форми власності, лапок, регістру і зайвих пробілів. */
function normSupplier_(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[«»"'`“”„]/g, ' ')
    .replace(/\b(тов|пп|прат|пат|ат|фоп|фо-п|фг|тзов|кп|дп|llc|ltd|gmbh|inc|s\.?r\.?l\.?|sp\. z o\.o\.)\b\.?/g, ' ')
    .replace(/[.,;:()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
/** Збіг постачальника: однакові або один є частиною іншого («Метро Кеш енд Кері» ⊂ «МЕТРО Кеш енд Кері Україна»). */
function sameSupplier_(a, b) {
  const x = normSupplier_(a), y = normSupplier_(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const short = x.length <= y.length ? x : y, long = x.length <= y.length ? y : x;
  return short.length >= 4 && long.indexOf(short) !== -1;
}

/** № документа: без регістру й пробілів; «РН-0010500» = «Рн-0010500» = «РН 0010500». */
function normDocNum_(value) {
  return String(value || '').toUpperCase().replace(/\s+/g, '').replace(/[№#]/g, '');
}
function sameDocNum_(a, b) {
  const x = normDocNum_(a), y = normDocNum_(b);
  if (!x || !y) return false;
  if (x === y) return true;
  // «РН-10500» і «РН-0010500» — той самий номер без провідних нулів у числовій частині
  const strip = function (s) { return s.replace(/(\D|^)0+(\d)/g, '$1$2'); };
  return strip(x) === strip(y);
}

/** Кількість із тексту контролера або накладної: «604.2кг» → { value: 604.2, unit: 'кг' }. */
const QTY_UNITS = {
  'кг': 'кг', 'kg': 'кг', 'кг.': 'кг', 'килограмм': 'кг', 'кілограм': 'кг',
  'г': 'г', 'g': 'г', 'гр': 'г', 'гр.': 'г', 'грам': 'г',
  'т': 'т', 't': 'т', 'тонн': 'т', 'тонна': 'т',
  'л': 'л', 'l': 'л', 'літр': 'л', 'литр': 'л', 'л.': 'л',
  'мл': 'мл', 'ml': 'мл',
  'шт': 'шт', 'шт.': 'шт', 'pcs': 'шт', 'pc': 'шт', 'штук': 'шт', 'штука': 'шт', 'од': 'шт', 'од.': 'шт',
  'уп': 'уп', 'уп.': 'уп', 'упак': 'уп', 'упаковка': 'уп', 'ящ': 'ящ', 'ящ.': 'ящ', 'кор': 'кор', 'рул': 'рул', 'рул.': 'рул', 'м': 'м', 'м.': 'м', 'пог.м': 'м'
};
function parseQty_(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return isFinite(value) ? { value: value, unit: '' } : null;
  const s = String(value).trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return null;
  // число: пробіли-тисячі прибираємо, кому вважаємо десятковою
  const m = s.match(/-?\d[\d\s]*(?:[.,]\d+)?/);
  if (!m) return null;
  const num = parseFloat(m[0].replace(/\s/g, '').replace(',', '.'));
  if (!isFinite(num)) return null;
  const rest = s.slice(m.index + m[0].length).trim().replace(/^[\s\-–—]+/, '');
  const unitRaw = (rest.match(/^[a-zа-яіїєґ.]+/i) || [''])[0];
  const unit = QTY_UNITS[unitRaw] || QTY_UNITS[unitRaw.replace(/\.$/, '')] || (unitRaw ? unitRaw.replace(/\.$/, '') : '');
  return { value: num, unit: unit };
}
/** Привести до базової одиниці: г→кг, т→кг, мл→л. */
function qtyBase_(q) {
  if (!q) return null;
  const k = { 'г': [0.001, 'кг'], 'т': [1000, 'кг'], 'мл': [0.001, 'л'] }[q.unit];
  return k ? { value: q.value * k[0], unit: k[1] } : { value: q.value, unit: q.unit };
}
/** Кількості збігаються після приведення одиниць і роздільника; без одиниці порівнюємо лише числа. */
function sameQty_(entered, invoiceQty, invoiceUnit) {
  const a = qtyBase_(parseQty_(entered));
  const bRaw = parseQty_(invoiceQty);
  if (!a || !bRaw) return false;
  if (!bRaw.unit && invoiceUnit) bRaw.unit = QTY_UNITS[String(invoiceUnit).toLowerCase().trim()] || String(invoiceUnit).toLowerCase().replace(/\.$/, '').trim();
  const b = qtyBase_(bRaw);
  if (a.unit && b.unit && a.unit !== b.unit) return false;
  return Math.abs(a.value - b.value) < 0.0005;
}

/** Дата з документа або поля: «10.05.2026», «2026-05-10», «10/05/26», «05.2026» → 'yyyy-mm-dd' або 'yyyy-mm'. */
function normDate_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]') return Utilities.formatDate(sheetDate_(value), TIMEZONE, 'yyyy-MM-dd');
  const s = String(value || '').trim();
  if (!s) return '';
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return m[1] + '-' + pad2_(m[2]) + '-' + pad2_(m[3]);
  m = s.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})/);
  if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return y + '-' + pad2_(m[2]) + '-' + pad2_(m[1]); }
  m = s.match(/^(\d{1,2})[.\/-](\d{4})$/);
  if (m) return m[2] + '-' + pad2_(m[1]);
  return '';
}
function pad2_(v) { return ('0' + String(parseInt(v, 10))).slice(-2); }
/** Дві дати збігаються; якщо одна лише місяць-рік — порівнюємо місяць і рік. */
function sameDate_(a, b) {
  const x = normDate_(a), y = normDate_(b);
  if (!x || !y) return true;        // немає з чим порівнювати — не розбіжність
  const n = Math.min(x.length, y.length);
  return x.slice(0, n) === y.slice(0, n);
}
/** «24 міс.», «2 роки», «18 months», «365 діб» → { months } або { days }; інакше null. */
function parseShelfLife_(value) {
  const s = String(value || '').toLowerCase().replace(',', '.');
  const m = s.match(/(\d+(?:\.\d+)?)\s*(міс|мес|month|mo\b|рок|рік|рокі|год|year|yr|діб|доб|дн|day|тиж|week)/);
  if (!m) return null;
  const n = parseFloat(m[1]), u = m[2];
  if (/міс|мес|month|mo/.test(u)) return { months: Math.round(n) };
  if (/рок|рік|год|year|yr/.test(u)) return { months: Math.round(n * 12) };
  if (/тиж|week/.test(u)) return { days: Math.round(n * 7) };
  return { days: Math.round(n) };
}
/** 'yyyy-mm-dd' + термін → 'yyyy-mm-dd' (той самий день через N місяців). */
function addShelfLife_(isoDate, life) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m || !life) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (life.months) {
    const day = d.getUTCDate();
    d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + life.months);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
  } else if (life.days) {
    d.setUTCDate(d.getUTCDate() + life.days);
  }
  return d.getUTCFullYear() + '-' + pad2_(d.getUTCMonth() + 1) + '-' + pad2_(d.getUTCDate());
}
/** Повна дата 'yyyy-mm-dd' або '' (місяць-рік для поля type=date не годиться). */
function fullIsoDate_(value) {
  const n = normDate_(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(n) ? n : '';
}

/**
 * Артикули й коди в назві: числа від 5 цифр («арт 21585/26759», «455090117», «26177л»).
 * Розміри (87*154), обʼєми (1000мл) і наш 4-значний код товару сюди не потрапляють.
 */
function articleCodes_(text) {
  const out = [];
  (String(text || '').match(/\d{5,}/g) || []).forEach(function (c) { if (out.indexOf(c) === -1) out.push(c); });
  return out;
}
/** Товар із довідника і рядок накладної: коди є в обох і жодного спільного → false; інакше true. */
function sameArticle_(product, lineText) {
  const a = articleCodes_(product), b = articleCodes_(lineText);
  if (!a.length || !b.length) return true;
  return a.some(function (c) { return b.indexOf(c) !== -1; });
}

/** Партія виробника: без регістру, пробілів, дефісів і символу №. */
function normBatch_(value) {
  return String(value || '').toUpperCase().replace(/[\s\-–—_№#\/]/g, '');
}

// =========================================================================
//  ПРОМПТИ
// =========================================================================

const INVOICE_SCHEMA = '{"тип_документа":string|null,"номер":string|null,"дата":string|null,"постачальник":string|null,' +
  '"єдрпоу_постачальника":string|null,"покупець":string|null,"номер_ттн":string|null,"авто_водій":string|null,' +
  '"рядки":[{"номер_рядка":number|null,"назва":string,"код_артикул":string|null,"од_виміру":string|null,"кількість":number|null,' +
  '"ціна_без_пдв":number|null,"сума_без_пдв":number|null,"ставка_пдв":string|null,"сума_пдв":number|null,"сума_з_пдв":number|null}],' +
  '"разом_без_пдв":number|null,"пдв":number|null,"разом_з_пдв":number|null}';

function promptInvoice_() {
  return 'Ти читаєш фото первинного документа українського постачальника: видаткова накладна, товарно-транспортна накладна (ТТН), ' +
    'рахунок-фактура або акт. Витягни дані у JSON точно за схемою нижче. Чого в документі немає або не видно — null. ' +
    'Нічого не вигадуй і не доповнюй за здогадкою. Числа пиши числами з крапкою як десятковим роздільником, без пробілів і валюти. ' +
    'Дати — як у документі, у форматі ДД.ММ.РРРР. Назви рядків — дослівно, як надруковано, разом з артикулом, якщо він у назві. ' +
    'Кожен товарний рядок таблиці — окремий елемент «рядки» у порядку документа. ' +
    'Якщо на фото не документ або текст не читається — поверни {"помилка":"коротке пояснення"}.\n' +
    'Схема: ' + INVOICE_SCHEMA;
}

function promptMatchLine_(product, quantity, lines) {
  const list = lines.map(function (l, i) {
    return { індекс: i + 1, назва: l.назва || '', код: l.код_артикул || null, кількість: l.кількість === undefined ? null : l.кількість, од: l.од_виміру || null };
  });
  return 'Контролер якості приймає товар «' + product + '»' + (quantity ? ' у кількості «' + quantity + '»' : '') + '. ' +
    'Нижче — рядки накладної постачальника. Назви у нас і в постачальника різні (артикул, латиниця, скорочення, інший порядок слів), ' +
    'тому зістав за змістом: той самий товар, матеріал, обʼєм, грамаж або формат. Не підганяй: якщо жоден рядок не є саме цим товаром, ' +
    'поверни null. Відповідь — лише JSON: {"індекс": number|null, "впевненість": "висока"|"середня"|"низька", "пояснення": string}.\n' +
    'Рядки: ' + JSON.stringify(list);
}

/** Рядки накладної → товари нашого довідника (raw / packaging / label). */
function promptMatchCatalog_(lines, catalog) {
  const list = lines.map(function (l, i) {
    return { рядок: i + 1, назва: l['назва'] || '', код: l['код_артикул'] || null, од: l['од_виміру'] || null, кількість: l['кількість'] === undefined ? null : l['кількість'] };
  });
  return 'Нижче — рядки накладної постачальника і наш довідник товарів трьох категорій: raw (сировина), ' +
    'packaging (тара і пакування), label (етикетки). Для кожного рядка накладної знайди в довіднику ТОЙ САМИЙ товар. ' +
    'Назви в нас і в постачальника різні (артикул, латиниця, скорочення, інший порядок слів), тому зіставляй за змістом: ' +
    'матеріал, обʼєм, грамаж, формат, колір, торгова марка, артикул у дужках. Товар пиши ДОСЛІВНО рядком із довідника. ' +
    'Якщо саме цього товару в довіднику немає — товар null, але категорію все одно вкажи за змістом. Нічого не підганяй. ' +
    'Відповідь — лише JSON: {"позиції":[{"рядок":number,"категорія":"raw"|"packaging"|"label"|null,"товар":string|null,' +
    '"впевненість":"висока"|"середня"|"низька"}]}.\n' +
    'Рядки накладної: ' + JSON.stringify(list) + '\n' +
    'Довідник raw: ' + JSON.stringify(catalog.raw || []) + '\n' +
    'Довідник packaging: ' + JSON.stringify(catalog.packaging || []) + '\n' +
    'Довідник label: ' + JSON.stringify(catalog.label || []);
}

/** Документ якості + маркування однієї позиції: що на фото насправді і які дані. */
function promptPositionDocs_(ctx) {
  return 'Ти перевіряєш документи при вхідному контролі сировини і матеріалів на харчовому виробництві. Фото йдуть у такому порядку: ' +
    'спочатку ' + ctx.docPages + ' фото, які контролер зняв як ДОКУМЕНТ ЯКОСТІ (сертифікат якості, посвідчення якості, декларація ' +
    'виробника, протокол випробувань), потім ' + ctx.markingPhotos + ' фото МАРКУВАННЯ на упаковці товару. ' +
    (ctx.docPages ? '' : 'Документа якості немає — його поля постав null. ') +
    'Для кожної групи спершу визнач, що насправді на фото: контролер міг помилково сфотографувати накладну, рахунок або щось інше. ' +
    'Потім витягни поля. Чого немає або не видно — null, нічого не вигадуй і не переноси з іншої групи. Дати пиши як надруковано ' +
    '(ДД.ММ.РРРР або ММ.РРРР). Партію (lot, batch, серія, партія) — дослівно. Якщо замість дати «придатний до» вказано лише термін ' +
    '(«24 міс.», «2 роки») — пиши його в «термін_придатності». Кількість у документі якості — числом з одиницею.\n' +
    (ctx.commonDoc ? 'Цей документ якості контролер позначив як ОДИН НА ВСЮ ПОСТАВКУ: у ньому кілька товарів. ' : 'Документ якості може охоплювати кілька товарів поставки. ') +
    'Якщо в документі кілька товарів — бери назву, партію, дати і кількість лише з рядка чи розділу про наш товар; ' +
    'якщо нашого товару в документі немає — «накладна_документ»: false і поясни в «пояснення».\n' +
    'Порівняй назви за змістом (мова, скорочення і порядок слів можуть різнитися). Наш товар: «' + (ctx.product || '') + '». ' +
    'Рядок накладної: ' + JSON.stringify(ctx.invoiceLine || null) + '.\n' +
    'Відповідь — лише JSON: {' +
    '"документ_якості":{"тип":"документ якості"|"накладна або рахунок"|"інше"|null,"назва_товару":string|null,"виробник":string|null,' +
    '"партія_виробника":string|null,"дата_виробництва":string|null,"придатний_до":string|null,"термін_придатності":string|null,"кількість":string|null},' +
    '"маркування":{"тип":"маркування упаковки"|"документ"|"інше"|null,"назва_товару":string|null,"виробник":string|null,' +
    '"партія_виробника":string|null,"дата_виробництва":string|null,"придатний_до":string|null,"термін_придатності":string|null},' +
    '"назви_узгоджені":{"накладна_документ":boolean|null,"документ_маркування":boolean|null,"накладна_маркування":boolean|null,' +
    '"наш_товар_маркування":boolean|null,"пояснення":string},' +
    '"читабельність":"добре"|"частково"|"не читається"}';
}
