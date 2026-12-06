// =========================================================================
//  QC ФОТО — СХОВИЩЕ НА DRIVE ВЛАСНИКА
//
//  Окремий проєкт Apps Script під акаунтом, на чий диск мають іти фото
//  (там більше місця). Бекенди журналів (акаунти 1–3) шлють сюди фото з
//  секретом, сервіс кладе їх у теку «QC Фото/<журнал>» і віддає посилання.
//  Файли належать власнику диска і рахуються в ЙОГО квоту.
//
//  Налаштування (один раз, з редактора цього проєкту):
//   1. setup() — створює теку «QC Фото» і секрет; у журналі виконання —
//      PHOTO_SECRET, його вписати в акаунтах 1–3 як PHOTO_STORE_SECRET.
//   2. Поділитись текою «QC Фото» з акаунтами 1–3 (читач): сервери читають
//      фото для ШІ і вкладень у листи. Або задати властивість PHOTO_READERS
//      (адреси через кому) і ще раз запустити setup() — поділиться сам.
//   3. Розгортання → Веб-застосунок: «Виконувати як: Я», «Доступ: Усі».
//      Адресу /exec вписати в акаунтах 1–3 як PHOTO_STORE_URL.
// =========================================================================
const STORE_VERSION = '1.0.0';

function props_() { return PropertiesService.getScriptProperties(); }

function doGet() {
  return ContentService.createTextOutput('QC Photo Store v' + STORE_VERSION + ' | ' +
    (props_().getProperty('PHOTO_ROOT') ? 'тека готова' : 'тека ще не створена — запустіть setup()') +
    (props_().getProperty('PHOTO_SECRET') ? '' : ' | секрету немає — запустіть setup()'));
}

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    const secret = props_().getProperty('PHOTO_SECRET');
    if (!secret || !safeEq_(String(d.secret || ''), secret)) return json_({ ok: false, error: 'AUTH' });
    if (d.action === 'ping') return json_({ ok: true, version: STORE_VERSION, root: rootFolder_().getUrl() });
    if (d.action === 'save') return json_({ ok: true, files: save_(d.folder, d.files) });
    if (d.action === 'trash') return json_({ ok: true, trashed: trash_(d.ids) });
    if (d.action === 'cleanup') return json_(Object.assign({ ok: true }, cleanup_(d)));
    return json_({ ok: false, error: 'UNKNOWN_ACTION' });
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function rootFolder_() {
  const id = props_().getProperty('PHOTO_ROOT');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* теку видалили — створимо нову */ } }
  const f = DriveApp.createFolder('QC Фото');
  props_().setProperty('PHOTO_ROOT', f.getId());
  return f;
}

function subFolder_(name) {
  name = String(name || 'Інше').replace(/[^\wа-яіїєґА-ЯІЇЄҐ .'-]+/g, '').trim().slice(0, 40) || 'Інше';
  const key = 'FOLDER_' + name;
  const cached = function () {
    const id = props_().getProperty(key);
    if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* теку видалили — створимо заново */ } }
    return null;
  };
  const hit = cached();
  if (hit) return hit;
  // два одночасні запити не повинні створити дві однакові теки
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const again = cached();
    if (again) return again;
    const root = rootFolder_();
    const it = root.getFoldersByName(name);
    const f = it.hasNext() ? it.next() : root.createFolder(name);
    props_().setProperty(key, f.getId());
    return f;
  } finally { lock.releaseLock(); }
}

/** Файл лежить у «QC Фото» або в її підтеці — тільки такі сервіс має право чіпати. */
function insideRoot_(file) {
  const rootId = props_().getProperty('PHOTO_ROOT');
  if (!rootId) return false;
  const parents = file.getParents();
  while (parents.hasNext()) {
    const p = parents.next();
    if (p.getId() === rootId) return true;
    const up = p.getParents();
    while (up.hasNext()) if (up.next().getId() === rootId) return true;
  }
  return false;
}

function save_(folder, files) {
  const dir = subFolder_(folder);
  return (files || []).map(function (f) {
    const blob = Utilities.newBlob(Utilities.base64Decode(String(f.data || '')), f.mime || 'image/jpeg', f.name || 'photo.jpg');
    const file = dir.createFile(blob);
    return { id: file.getId(), url: file.getUrl() };
  });
}

function trash_(ids) {
  let n = 0;
  (ids || []).forEach(function (id) {
    try {
      const f = DriveApp.getFileById(String(id));
      if (insideRoot_(f)) { f.setTrashed(true); n++; }   // решту диска власника не чіпаємо, навіть із секретом
    } catch (e) { /* немає або вже в кошику */ }
  });
  return n;
}

/** Фото, які бекенд не знайшов у жодному записі (keep — id, що лишаються). У кошик, якщо не dryRun. */
function cleanup_(d) {
  const dir = subFolder_(d.folder);
  const keep = {};
  (d.keep || []).forEach(function (id) { keep[id] = true; });
  const since = Number(d.since) || 0, upTo = Number(d.upTo) || Date.now();
  const re = new RegExp(d.pattern || '^Incoming_(Docs|Marking)_');
  const q = "modifiedDate > '" + Utilities.formatDate(new Date(since), 'UTC', "yyyy-MM-dd'T'HH:mm:ss") + "' and trashed = false";
  const it = dir.searchFiles(q);
  let found = 0, kept = 0, fresh = 0, bytes = 0;
  while (it.hasNext()) {
    const f = it.next();
    if (!re.test(f.getName())) continue;
    if (keep[f.getId()]) { kept++; continue; }
    const created = f.getDateCreated().getTime();
    if (created < since) continue;
    if (created > upTo) { fresh++; continue; }
    found++; bytes += f.getSize();
    if (!d.dryRun) f.setTrashed(true);
  }
  return { found: found, kept: kept, fresh: fresh, bytes: bytes };
}

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function safeEq_(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** Один раз з редактора: тека, секрет і (якщо задано PHOTO_READERS) доступ для акаунтів 1–3. */
function setup() {
  const root = rootFolder_();
  Logger.log('Тека для фото: %s', root.getUrl());
  if (!props_().getProperty('PHOTO_SECRET')) props_().setProperty('PHOTO_SECRET', Utilities.getUuid() + Utilities.getUuid());
  Logger.log('PHOTO_SECRET (вписати в акаунтах 1–3 як PHOTO_STORE_SECRET, нікому не пересилати): %s', props_().getProperty('PHOTO_SECRET'));
  const readers = String(props_().getProperty('PHOTO_READERS') || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  readers.forEach(function (email) {
    try { root.addViewer(email); Logger.log('Доступ на читання: %s ✓', email); } catch (e) { Logger.log('Доступ для %s: ✗ %s', email, e); }
  });
  if (!readers.length) Logger.log('Поділіться текою «QC Фото» з акаунтами 1–3 (читач) або задайте PHOTO_READERS і запустіть setup() ще раз.');
}
