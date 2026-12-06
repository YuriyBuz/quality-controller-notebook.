// Тести сервісу «QC Фото» (apps-script/photo-store/PhotoStore.gs) на простих макетах Drive.
// Запуск: node test/store.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const SRC = fs.readFileSync(path.join(__dirname, '../../photo-store/PhotoStore.gs'), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond, info) => { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '\n      ' + info : '')); } };

function env() {
  const props = {}, items = {}, logs = [];
  let seq = 0;
  const iter = arr => { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; };
  const folder = (name, parent) => {
    const id = 'fold_' + (++seq);
    const f = { kind: 'folder', id, name, parent, viewers: [],
      getId: () => id, getName: () => name, getUrl: () => 'https://drive.google.com/drive/folders/' + id,
      getParents: () => iter(parent ? [items[parent]] : []),
      getFoldersByName: n => iter(Object.values(items).filter(x => x.kind === 'folder' && x.parent === id && x.name === n && !x.trashed)),
      createFolder: n => folder(n, id),
      createFile: blob => file(blob, id),
      addViewer: e => { f.viewers.push(e); },
      searchFiles: () => iter(Object.values(items).filter(x => x.kind === 'file' && x.parent === id && !x.trashed)) };
    items[id] = f; return f;
  };
  const file = (blob, parent, created) => {
    const id = 'file_' + (++seq);
    const f = { kind: 'file', id, name: blob.name, parent, bytes: blob.bytes, created: created || Date.now(), trashed: false,
      getId: () => id, getName: () => f.name, getUrl: () => 'https://drive.google.com/file/d/' + id + '/view',
      getParents: () => iter(parent ? [items[parent]] : []), getDateCreated: () => new Date(f.created), getSize: () => f.bytes.length,
      setTrashed: v => { f.trashed = v; } };
    items[id] = f; return f;
  };
  const myDrive = folder('Мій диск', null);
  const ctx = {
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); } }) },
    DriveApp: { getFolderById: id => { if (!items[id] || items[id].kind !== 'folder' || items[id].trashed) throw new Error('no folder'); return items[id]; },
                getFileById: id => { if (!items[id] || items[id].kind !== 'file') throw new Error('no file'); return items[id]; },
                createFolder: n => folder(n, myDrive.id) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ text: t, setMimeType() { return this; } }) },
    Utilities: { base64Decode: s => Array.from(Buffer.from(s, 'base64')), getUuid: () => require('crypto').randomUUID(),
                 newBlob: (bytes, mime, name) => ({ bytes, mime, name }),
                 formatDate: (d) => d.toISOString().slice(0, 19) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Logger: { log: function () { const a = Array.from(arguments); let i = 1; logs.push(String(a[0]).replace(/%s/g, () => String(a[i++]))); } },
    Date, JSON, String, Number, Object, RegExp, Math
  };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  const post = d => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(d) } }).text);
  return { ctx, props, items, logs, post, myDrive, file };
}

console.log('— сервіс «QC Фото»');
{
  const e = env();
  ok('до setup(): будь-який запит — AUTH', e.post({ action: 'ping', secret: '' }).error === 'AUTH');
  ok('doGet підказує запустити setup()', /setup\(\)/.test(e.ctx.doGet().text));
  e.props.PHOTO_READERS = 'a1@example.com, a2@example.com';
  e.ctx.setup();
  const secret = e.props.PHOTO_SECRET;
  const root = e.items[e.props.PHOTO_ROOT];
  ok('setup(): тека «QC Фото», секрет 72 символи, доступ читачам', root && root.name === 'QC Фото' && secret.length === 72 && root.viewers.join() === 'a1@example.com,a2@example.com', root && root.viewers.join());
  e.ctx.setup();
  ok('повторний setup() не міняє ні теку, ні секрет', e.props.PHOTO_SECRET === secret && e.props.PHOTO_ROOT === root.id);
  ok('чужий секрет — AUTH', e.post({ action: 'ping', secret: secret.slice(0, -1) + 'x' }).error === 'AUTH');
  const ping = e.post({ action: 'ping', secret });
  ok('ping з секретом', ping.ok && ping.version === '1.0.0' && /folders\//.test(ping.root));
  const data = Buffer.from('JPEGDATA').toString('base64');
  const s1 = e.post({ action: 'save', secret, folder: 'Вхідний контроль', files: [{ name: 'Incoming_Docs_1.jpg', mime: 'image/jpeg', data }, { name: 'Incoming_Marking_1.jpg', mime: 'image/jpeg', data }] });
  const s2 = e.post({ action: 'save', secret, folder: 'Вхідний контроль', files: [{ name: 'Incoming_Docs_2.jpg', mime: 'image/jpeg', data }] });
  const subs = Object.values(e.items).filter(x => x.kind === 'folder' && x.parent === root.id);
  ok('save: файли в «QC Фото/Вхідний контроль», одна підтека на два запити', s1.ok && s1.files.length === 2 && subs.length === 1 && subs[0].name === 'Вхідний контроль'
     && e.items[s1.files[0].id].parent === subs[0].id && Buffer.from(e.items[s1.files[0].id].bytes).toString() === 'JPEGDATA', JSON.stringify(s1));
  e.post({ action: 'save', secret, folder: '../<script>Мийки', files: [{ name: 'x.jpg', data }] });
  ok('назва теки чиститься від зайвих символів', Object.values(e.items).some(x => x.kind === 'folder' && x.parent === root.id && x.name === '..scriptМийки'));
  // кошик — тільки в межах «QC Фото»
  const outside = e.file({ name: 'Особисте.pdf', bytes: [1] }, e.myDrive.id);
  const t = e.post({ action: 'trash', secret, ids: [s2.files[0].id, outside.id, 'nope'] });
  ok('trash: фото з «QC Фото» — у кошик; файл поза текою — ні, навіть із секретом', t.trashed === 1 && e.items[s2.files[0].id].trashed && !outside.trashed, JSON.stringify(t));
  // прибирання
  const old = Date.now() - 20 * 3600e3;
  e.items[s1.files[0].id].created = old; e.items[s1.files[1].id].created = old;
  const extra = e.post({ action: 'save', secret, folder: 'Вхідний контроль', files: [{ name: 'Incoming_Docs_3.jpg', data }, { name: 'Invoice_1.jpg', data }] });
  e.items[extra.files[1].id].created = old;
  const q = { action: 'cleanup', secret, folder: 'Вхідний контроль', keep: [s1.files[0].id], since: Date.now() - 7 * 86400e3, upTo: Date.now() - 13 * 3600e3, pattern: '^Incoming_(Docs|Marking)_' };
  const dry = e.post(Object.assign({ dryRun: true }, q));
  ok('cleanup dryRun: 1 зайве, 1 у записі, 1 свіже; накладна не підпадає під шаблон; нічого не в кошику', dry.found === 1 && dry.kept === 1 && dry.fresh === 1 && !e.items[s1.files[1].id].trashed, JSON.stringify(dry));
  const real = e.post(q);
  ok('cleanup: зайве — у кошик, решта на місці', real.found === 1 && e.items[s1.files[1].id].trashed && !e.items[s1.files[0].id].trashed && !e.items[extra.files[0].id].trashed && !e.items[extra.files[1].id].trashed, JSON.stringify(real));
  ok('невідома дія', e.post({ action: 'drop', secret }).error === 'UNKNOWN_ACTION');
  ok('зламаний JSON — відповідь з помилкою, не виняток', JSON.parse(e.ctx.doPost({ postData: { contents: '{' } }).text).ok === false);
  // теку видалили — сервіс створює нову
  root.trashed = true;
  const s3 = e.post({ action: 'save', secret, folder: 'Інше', files: [{ name: 'a.txt', data }] });
  ok('теку «QC Фото» видалили — створюється нова, збереження працює', s3.ok && e.props.PHOTO_ROOT !== root.id, JSON.stringify(s3));
}
console.log(`\n${fail ? '✗' : '✓'} пройдено ${pass}, провалено ${fail}`);
process.exit(fail ? 1 : 0);
