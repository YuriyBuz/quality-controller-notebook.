// Мок сервісів Apps Script для наскрізного прогону qc-journals без Google.
const fs = require('fs');
const vm = require('vm');
const crypto = require('crypto');

const DIR = require('path').join(__dirname, '..') + '/';
const pad = n => (n < 10 ? '0' : '') + n;

// ---------- дати з поясом, як Utilities у Apps Script ----------
function partsIn(d, tz) {
  const p = {};
  new Intl.DateTimeFormat('en-GB', { timeZone: tz || 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(d).forEach(x => { p[x.type] = x.value; });
  return p;
}
function formatIn(d, tz, fmt) {
  const p = partsIn(d, tz);
  return fmt.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute).replace('ss', p.second);
}
// Date «зі світу» скрипта: у vm власний конструктор, а код проєкту перевіряє instanceof Date
let SDate = Date;
/** Настінний час у поясі tz → момент (Date). */
function wallToDate(y, mo, d, h, mi, s, tz) {
  let t = Date.UTC(y, mo - 1, d, h || 0, mi || 0, s || 0);
  for (let k = 0; k < 2; k++) {
    const p = partsIn(new Date(t), tz);
    const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    t += Date.UTC(y, mo - 1, d, h || 0, mi || 0, s || 0) - shown;
  }
  return new SDate(t);
}
/** Як Google Таблиці: текст, схожий на дату, у клітинці стає датою в поясі ТАБЛИЦІ. */
function sheetParse(v, tz) {
  if (typeof v !== 'string') return v;
  let m = v.match(/^(\d{2})\.(\d{2})\.(\d{4}),? (\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (m) return wallToDate(+m[3], +m[2], +m[1], +m[4], +m[5], +(m[6] || 0), tz);
  m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return wallToDate(+m[1], +m[2], +m[3], 0, 0, 0, tz);
  m = v.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (m) return wallToDate(+m[3], +m[2], +m[1], 0, 0, 0, tz);
  m = v.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);                 // лише час → 30.12.1899, як у Таблицях
  if (m) return wallToDate(1899, 12, 30, +m[1], +m[2], +(m[3] || 0), tz);
  return v;
}

// ---------- таблиці в пам'яті ----------
class Range {
  constructor(sheet, r, c, nr, nc) {
    if (c + nc - 1 > sheet.maxColumns) throw new Error('Exception: The coordinates of the range are outside the dimensions of the sheet.');
    Object.assign(this, { sheet, r, c, nr, nc });
  }
  getValues() {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = this.sheet.rows[this.r - 1 + i] || [];
      const line = [];
      for (let j = 0; j < this.nc; j++) {
        const v = row[this.c - 1 + j];
        // як Таблиці: «'0042» — текст 0042, апострофа в значенні немає
        if (typeof v === 'string' && v.charAt(0) === "'") { line.push(v.slice(1)); continue; }
        line.push(v === undefined ? '' : (this.sheet.parseDates ? sheetParse(v, this.sheet.tz) : v));
      }
      out.push(line);
    }
    return out;
  }
  getDisplayValues() {
    const raw = this.sheet.parseDates; this.sheet.parseDates = false;          // показ — як набрано
    try { return this.getValues().map(r => r.map(v => v === null || v === undefined ? '' : String(v))); } finally { this.sheet.parseDates = raw; }
  }
  getValue() { return this.getValues()[0][0]; }
  setValue(v) {
    while (this.sheet.rows.length < this.r) this.sheet.rows.push([]);
    const row = this.sheet.rows[this.r - 1];
    while (row.length < this.c) row.push('');
    row[this.c - 1] = v;
    return this;
  }
  setValues(vals) {
    vals.forEach((rowVals, i) => {
      while (this.sheet.rows.length < this.r + i) this.sheet.rows.push([]);
      const row = this.sheet.rows[this.r + i - 1];
      while (row.length < this.c - 1 + rowVals.length) row.push('');
      rowVals.forEach((v, j) => { row[this.c - 1 + j] = v; });
    });
    this.sheet.maxColumns = Math.max(this.sheet.maxColumns || 0, this.c - 1 + (vals[0] ? vals[0].length : 0));
    return this;
  }
  setFontWeight() { return this; }
  setBackground() { return this; }
}
class Sheet {
  constructor(name, rows, maxColumns) {
    this.name = name; this.rows = (rows || []).map(r => r.slice());
    // як у справжній таблиці: новий аркуш має 26 колонок (A–Z), ширший — якщо дані ширші
    this.maxColumns = Math.max(maxColumns || 26, this.rows.reduce((m, r) => Math.max(m, r.length), 0));
  }
  getMaxColumns() { return this.maxColumns; }
  insertColumnsAfter(after, n) { this.maxColumns += n; return this; }
  getName() { return this.name; }
  getLastRow() { return this.rows.length; }
  getLastColumn() { return this.rows.reduce((m, r) => Math.max(m, r.length), 0); }
  getRange(r, c, nr, nc) { return new Range(this, r, c, nr === undefined ? 1 : nr, nc === undefined ? 1 : nc); }
  appendRow(arr) { this.rows.push(arr.slice()); this.maxColumns = Math.max(this.maxColumns, arr.length); return this; }
  deleteRow(r) { this.rows.splice(r - 1, 1); return this; }
  setFrozenRows() { return this; }
}
class Book {
  constructor(name, sheets) { this.name = name; this.sheets = {}; Object.keys(sheets || {}).forEach(k => { this.sheets[k] = new Sheet(k, sheets[k]); }); }
  getName() { return this.name; }
  getSheetByName(n) { return this.sheets[n] || null; }
  getSheets() { return Object.values(this.sheets); }
  getSpreadsheetTimeZone() { return this.tz || 'Europe/Kyiv'; }
  insertSheet(n) {
    if (this.sheets[n]) throw new Error('A sheet with the name "' + n + '" already exists.');
    this.sheets[n] = new Sheet(n, []); this.sheets[n].tz = this.tz; this.sheets[n].parseDates = this.parseDates;
    return this.sheets[n];
  }
}

// ---------- створення контексту ----------
function makeEnv(opts) {
  opts = opts || {};
  const books = opts.books;
  const state = {
    cache: new Map(), props: new Map(opts.props || []), sent: [], files: [], logs: [],
    quota: opts.quota === undefined ? 100 : opts.quota,
    deniedFolders: new Set(opts.deniedFolders || []),
    driveFiles: opts.driveFiles || {},          // id → { name, type, bytes } для DriveApp.getFileById
    lockOk: opts.lockOk === undefined ? true : opts.lockOk,
    ai: opts.ai || null,                       // (url, params, n) → текст відповіді моделі | { code, body }
    fetchCalls: [],
    triggers: [],
    driveQueries: [],
  };
  const toBytes = v => Array.isArray(v) ? Buffer.from(v.map(b => b & 0xff)) : Buffer.from(String(v), 'utf8');
  // ---------- сховище фото на Drive власника ----------
  if (opts.store) state.store = { url: 'https://store.test/exec', secret: 'store-secret', files: [], fail: false, calls: [] };
  const storeFetch = d => {
    const st = state.store;
    st.calls.push(d.action);
    const reply = (code, o) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(o) });
    if (st.fail) return reply(500, { ok: false, error: 'сервіс недоступний' });
    if (d.secret !== st.secret) return reply(200, { ok: false, error: 'AUTH' });
    if (d.action === 'ping') return reply(200, { ok: true, version: '1.0.0', root: 'https://drive.google.com/drive/folders/qc-photo' });
    if (d.action === 'save') return reply(200, { ok: true, files: (d.files || []).map(f => {
      const n = st.files.push({ folder: d.folder, name: f.name, type: f.mime, bytes: Array.from(Buffer.from(f.data, 'base64')), created: Date.now(), trashed: false });
      const id = 'store_' + String(n).padStart(12, '0');   // справжні id довгі: /d/<id> шукається від 10 символів
      if (!st.unreadable) state.driveFiles[id] = { name: f.name, type: f.mime, bytes: st.files[n - 1].bytes };   // unreadable — теку не поділили з акаунтом
      return { id, url: 'https://drive.google.com/file/d/' + id + '/view' };
    }) });
    if (d.action === 'trash') { let k = 0; (d.ids || []).forEach(id => { const m = String(id).match(/^store_(\d+)$/); if (m && st.files[Number(m[1]) - 1]) { st.files[m[1] - 1].trashed = true; k++; } }); return reply(200, { ok: true, trashed: k }); }
    if (d.action === 'cleanup') {
      const keep = new Set(d.keep || []), re = new RegExp(d.pattern);
      let found = 0, kept = 0, fresh = 0, bytes = 0;
      st.files.forEach((f, i) => {
        const id = 'store_' + String(i + 1).padStart(12, '0');
        if (f.trashed || f.folder !== d.folder || !re.test(f.name)) return;
        if (keep.has(id)) { kept++; return; }
        if (f.created < d.since) return;
        if (f.created > d.upTo) { fresh++; return; }
        found++; bytes += f.bytes.length;
        if (!d.dryRun) f.trashed = true;
      });
      return reply(200, { ok: true, found, kept, fresh, bytes });
    }
    return reply(200, { ok: false, error: 'UNKNOWN_ACTION' });
  };
  // пояс таблиці (у «QC Data 2.0» — Etc/GMT) і чи перетворювати текст-дати на Date, як Google Таблиці
  Object.values(books || {}).forEach(b => {
    b.tz = opts.sheetTz || 'Europe/Kyiv'; b.parseDates = !!opts.sheetDates;
    Object.values(b.sheets).forEach(sh => { sh.tz = b.tz; sh.parseDates = b.parseDates; });
  });

  const sandbox = {
    console: { log: () => {}, error: (m) => state.logs.push('console.error: ' + m), warn: () => {} },
    Logger: { log: function () {
      // як справжній Logger.log(format, values...): %s підставляються по черзі
      const a = Array.from(arguments);
      if (a.length > 1 && typeof a[0] === 'string' && a[0].indexOf('%s') !== -1) { let i = 1; state.logs.push(a[0].replace(/%s/g, () => i < a.length ? String(a[i++]) : '%s')); }
      else state.logs.push(a.join(' '));
    } },
    Utilities: {
      formatDate: (d, tz, fmt) => formatIn(d, tz, String(fmt).replace(/'T'/g, 'T')),
      parseDate: (str, tz, fmt) => {
        const m = String(str).match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
        if (!m || fmt !== 'yyyy-MM-dd HH:mm:ss') throw new Error('mock parseDate: формат ' + fmt);
        return wallToDate(+m[1], +m[2], +m[3], +m[4], +m[5], +m[6], tz);
      },
      getUuid: () => crypto.randomUUID(),
      base64Encode: v => toBytes(v).toString('base64'),
      base64EncodeWebSafe: v => toBytes(v).toString('base64url'),
      base64Decode: s => Array.from(Buffer.from(String(s), 'base64')),
      base64DecodeWebSafe: s => Array.from(Buffer.from(String(s), 'base64url')),
      computeHmacSha256Signature: (value, key) => Array.from(crypto.createHmac('sha256', String(key)).update(String(value)).digest()),
      newBlob: (bytes, type, name) => ({
        getDataAsString: () => toBytes(bytes).toString('utf8'),
        getName: () => name, getContentType: () => type, getBytes: () => bytes,
      }),
      sleep: () => {},
    },
    SpreadsheetApp: { openById: id => { if (!books[id]) throw new Error('You do not have permission to access the requested document: ' + id); return books[id]; } },
    CacheService: { getScriptCache: () => ({
      get: k => state.cache.has(k) ? state.cache.get(k) : null,
      put: (k, v) => { state.cache.set(k, String(v)); },
      remove: k => { state.cache.delete(k); },
    }) },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => state.props.has(k) ? state.props.get(k) : null,
      setProperty: (k, v) => { state.props.set(k, v); },
      deleteProperty: k => { state.props.delete(k); },
    }) },
    UrlFetchApp: { fetch: (url, params) => {
      // сховище фото «QC Фото» (apps-script/photo-store), якщо тест його ввімкнув
      if (state.store && url === state.store.url) return storeFetch(JSON.parse(params.payload));
      state.fetchCalls.push({ url, params, body: params && params.payload ? JSON.parse(params.payload) : null });
      if (!state.ai) throw new Error('UrlFetchApp: у тесті не задано відповідь ШІ (opts.ai)');
      const r = state.ai(url, params, state.fetchCalls.length);
      const code = (r && typeof r === 'object' && r.code) || 200;
      const body = typeof r === 'string' ? JSON.stringify({ candidates: [{ content: { parts: [{ text: r }] } }] })
                 : (r && r.body !== undefined ? r.body : JSON.stringify(r));
      return { getResponseCode: () => code, getContentText: () => body };
    } },
    ScriptApp: {
      getProjectTriggers: () => state.triggers.slice(),
      deleteTrigger: t => { state.triggers = state.triggers.filter(x => x !== t); },
      newTrigger: fn => {
        const spec = { getHandlerFunction: () => fn };
        const b = {
          timeBased: () => b, everyMinutes: n => { spec.minutes = n; return b; }, everyDays: n => { spec.days = n; return b; },
          atHour: h => { spec.hour = h; return b; }, onMonthDay: d => { spec.monthDay = d; return b; },
          create: () => { state.triggers.push(spec); return spec; }
        };
        return b;
      },
    },
    LockService: { getScriptLock: () => ({ tryLock: () => state.lockOk, releaseLock: () => {} }) },
    MailApp: { getRemainingDailyQuota: () => state.quota, sendEmail: p => { state.sent.push(p); state.quota -= p.to.split(',').length; } },
    DriveApp: {
      getFolderById: id => {
        if (state.deniedFolders.has(id)) throw new Error('Access denied: DriveApp.');
        const fileObj = (f, n) => ({ getId: () => 'mockfile_' + n, getName: () => f.name, getDateCreated: () => new Date(f.created), getSize: () => f.bytes.length,
                                     getUrl: () => 'https://drive.google.com/file/d/mockfile_' + n + '/view', setTrashed: v => { f.trashed = !!v; } });
        return {
          createFile: blob => { const f = { folder: id, name: blob.getName(), type: blob.getContentType(), bytes: blob.getBytes(), created: Date.now(), trashed: false }; const n = state.files.push(f); return fileObj(f, n); },
          searchFiles: q => {
            state.driveQueries.push(q);
            const list = state.files.map((f, i) => [f, i + 1]).filter(([f]) => f.folder === id && !f.trashed);
            let k = 0;
            return { hasNext: () => k < list.length, next: () => { const [f, n] = list[k++]; return fileObj(f, n); } };
          }
        };
      },
      getFileById: id => {
        let f = state.driveFiles[id];
        const m = String(id).match(/^mockfile_(\d+)$/);
        if (!f && m && state.files[m[1] - 1]) f = state.files[m[1] - 1];
        if (!f) throw new Error('Access denied: DriveApp.');
        return { getName: () => f.name, getBlob: () => ({ getBytes: () => f.bytes, getContentType: () => f.type, getName: () => f.name }) };
      },
    },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'test@example.com' }) },
    ContentService: {
      createTextOutput: s => ({ _s: s, setMimeType() { return this; }, getContent() { return this._s; } }),
      MimeType: { JSON: 'application/json' },
    },
  };
  vm.createContext(sandbox);
  SDate = vm.runInContext('Date', sandbox);

  for (const f of ['Util.gs', 'Auth.gs', 'Code.gs', 'Catalog.gs', 'History.gs', 'Ai.gs', 'Invoice.gs', 'Verify.gs', 'Incoming.gs']) {
    let src = fs.readFileSync(DIR + f, 'utf8');
    if (opts.patchSrc && opts.patchSrc[f]) src = opts.patchSrc[f](src);     // імітувати старий/неповний файл проєкту
    if (f === 'Util.gs') {
      if (opts.sections) src = src.replace(/^const SECTIONS = \[.*\];$/m, 'const SECTIONS = ' + JSON.stringify(opts.sections) + ';');
      if (opts.serveHistory !== undefined) src = src.replace(/^const SERVE_HISTORY = .*;$/m, 'const SERVE_HISTORY = ' + opts.serveHistory + ';');
      if (opts.specMaxBytes) src = src.replace(/^const SPEC_MAX_BYTES = .*;$/m, 'const SPEC_MAX_BYTES = ' + opts.specMaxBytes + ';');
    }
    vm.runInContext(src, sandbox, { filename: f });
  }
  sandbox.__state = state;
  sandbox.__setAi = fn => { state.ai = fn; };
  sandbox.__post = payload => JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify(payload) } }).getContent());
  return sandbox;
}

module.exports = { makeEnv, Book, Sheet };
