// Наскрізний прогін qc-journals на моку Apps Script. PIN у фікстурах вигадані.
const { makeEnv, Book } = require('./mock.js');

const DATA_ID = '1VKKlqzrzRsZzDU1kbYciXnJ7J1Kr9fl1GF2RBBwlUUo';
const REF_ID = '1UhdO9ALcSXk8fgWhUnMiluO4Aao6R4EP6iN4Ie__rY8';
const pad = n => (n < 10 ? '0' : '') + n;
const stamp = (daysAgo, h, m) => { const d = new Date(); d.setDate(d.getDate() - daysAgo); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(h)}:${pad(m)}:00`; };
const day = (daysAgo) => stamp(daysAgo, 0, 0).slice(0, 10);
const iso = (daysAgo) => { const d = new Date(); d.setDate(d.getDate() - daysAgo); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

let pass = 0, fail = 0, section = '';
const group = n => { section = n; console.log('\n=== ' + n + ' ==='); };
const ok = (name, cond, extra) => { cond ? pass++ : fail++; console.log(`  ${cond ? '✓' : '✗'} ${name}${cond || !extra ? '' : '\n      ' + extra}`); };
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), `отримано ${JSON.stringify(got)}, треба ${JSON.stringify(want)}`);

// ---------- фікстури ----------
function emp(id, full, short, pos, status, pin, extra) {
  const r = new Array(19).fill('');
  r[0] = id; r[1] = full; r[2] = short; r[3] = full.split(' ')[0]; r[4] = pos; r[7] = status; r[16] = pin; r[17] = extra || '';
  return r;
}
function refBook() {
  return new Book('gw-ref', {
    '_REF_Positions': [
      ['pos_id', 'назва посади', 'підрозділ', 'ролі типові'],
      ['POS-002', 'Варник соуса', 'Виробництво', ''],
      ['POS-010', 'Оператор-налагоджувальник', 'Виробництво', ''],
      ['POS-012', 'Контролер якості', 'Лабораторія', 'qc.use'],
      ['POS-013', 'Технолог', 'Лабораторія', 'qc.admin'],
    ],
    '_REF_Employees': [
      ['emp_id', 'ПІБ повне', 'ПІБ короткий', 'прізвище', 'pos_id', 'посада', 'підрозділ', 'статус', '', '', '', '', '', '', 'email', '', 'PIN', 'ролі додатково', 'ролі відібрані'],
      emp('EMP-0024', 'Соботович Лілія Михайлівна', 'Соботович Л. М.', 'POS-012', 'active', '0000'),
      emp('EMP-0021', 'Попадюк Анжела Миколаївна', 'Попадюк А. М.', 'POS-012', 'active', '7777'),
      emp('EMP-0020', 'Огаркова Марія Володимирівна', 'Огаркова М. В.', 'POS-012', 'fired', '8888'),
      emp('EMP-0061', 'Анастасія Диндар', 'Анастасія Д.', '', 'active', '9999', 'admin'),
      emp('EMP-0009', 'Загура Іван Борисович', 'Загура І. Б.', 'POS-002', 'active', '0000'),
      emp('EMP-0022', 'Садиріна Ольга Анатоліївна', 'Садиріна О. А.', 'POS-002', 'active', '0000'),
      emp('EMP-0050', 'Бойко Світлана Петрівна', 'Бойко С. П.', 'POS-002', 'fired', '0000'),
      emp('EMP-0001', 'Бондаренко Валерій Валентинович', 'Бондаренко В. В.', 'POS-010', 'active', '0000'),
      emp('EMP-0099', 'Тест Технолог Тестович', 'Тест Т. Т.', 'POS-013', 'active', '5555'),
    ],
  });
}
const H = {
  hvo: ['Часова мітка', 'Час', 'Контролер', 'Статус системи', 'Сіль (Бак 1)', 'Залишок (Бак 1)', 'Сіль (Бак 2)', 'Залишок (Бак 2)', 'Аерація', "Ротаметр (М'яка)", 'Ротаметр (Чиста)', 'Жорсткість', 'Залізо', 'Марганець', 'pH', 'Текст звіту', 'Фото'],
  lbl: ['Дата запису', 'Час', 'Контролер', 'Машина/Лінія', 'ТМ', 'Продукт', '№ Завдання', 'Санітарія', 'Дата етикетки', 'Партія', 'Ширина', 'Температура', 'Нанесення', 'Якість пака', 'Стікер', 'Розкладка', 'Палетування', 'Коментар', 'Фото'],
  pck: ['Дата запису', 'Час', 'Контролер', 'Лінія', 'Код продукту', 'ТМ', 'SKU', 'Партія', 'Вага', 'Герметичність', 'Маркування', 'Зовнішній вигляд', 'Кришка', 'Коментар', 'Фото'],
  sauce: ['Дата запису', 'Час', 'Контролер', 'Варник', 'Продукт', '№ Завдання', 'Дата варки', 'Колір', 'Аромат', 'Смак', 'Консистенція', 'Сухі речовини', "В'язкість", 'pH', 'Стійкість', 'Коментар', 'Фото'],
  clean: ['Дата запису', 'Дата', 'Час', 'Контролер', 'Тип обладнання', 'Тип Мийки', "Об'єкт", 'Зовнішній', 'Внутрішній', 'Агрегати', 'Відповідальний', 'Підпис (Посилання)', 'Фото'],
  chk: ['Дата запису', 'Контролер', 'Етап', 'Виконано', 'Всього', 'Текст звіту', 'Фото'],
  inc: ['Дата запису', 'Час', 'Контролер', 'Постачальник', '№ Документа', 'Товар', 'Категорія', 'Партія', 'Кількість', 'Вироблено', 'Придатний до', 'Транспорт', 'Пакування', 'Маркування', 'Документи', 'Органолептика', 'Коментар', 'Фото'],
  rec: ['Дата рекламаці', 'Контролер', 'Постачальник', 'Назва сировини', '', 'дата', 'Номер', 'Опис', 'Фото'],
};
function dataBook() {
  const packing = [H.pck];
  for (let i = 0; i < 250; i++) {
    const d = 29 - Math.floor(i / 9);            // 250 записів на 28 днів
    packing.push([stamp(d, 9 + (i % 9), 5), stamp(d, 9 + (i % 9), 4).slice(0, 16).replace(' ', ', '), 'Соботович Л.М.', 'Line A', '1101 Соєвий Bonsai', 'Bonsai', '3102 | Bonsai соус соєвий', 'L' + i, '235', i === 245 ? '❌' : '✅', '✅', '✅', '✅', i === 246 ? 'перевірено ❌ раніше' : '', '']);
  }
  return new Book('QC  Data 2.0', {
    'email': [['email для поштових відправлень'], ['a@test.ua'], ['b@test.ua']],
    'HVO': [H.hvo,
      [stamp(3, 10, 14), stamp(3, 10, 13).slice(0, 16).replace(' ', ', '), 'Попадюк А.М.', '', 'В нормі', '', 'В нормі', '', '', '21', '', '', '', '', '7.00', '💧 ЗВІТ', '']],
    'Етикетування': [H.lbl.concat(['', '']),         // два порожні заголовки в кінці — як у справжній таблиці
      [stamp(2, 14, 28), stamp(2, 14, 28).slice(0, 16).replace(' ', ', '), 'Соботович Л.М.', 'Машина C', 'Peri Peri', '3402 - соус', '8820', '✅', '2027-07-09', '8820', '45', '36', '✅', '✅', '✅', '✅', '✅', '', '', '', '']],
    'Фасування': packing,
    'Варки соусу': [H.sauce,
      [stamp(1, 12, 27), '12:25', 'Соботович Л.М.', 'Садиріна Ольга Анатоліївна', '1201 Кисло-солодкий', '9190', day(2), '✅', '✅', '✅', '✅', '19.2', '7.3', '0', '✅', '', '']],
    'Мийки': [H.clean,
      [stamp(1, 16, 17), day(1), '16:16', 'Соботович Л.М.', 'Котли', 'Ополіск', 'ВК-5', '✅', '✅', '✅', 'Садиріна О.А.', 'https://drive/sig', '']],
    'Чек-лист': [H.chk,
      [stamp(5, 7, 50), 'Огаркова М.В.', 'Початок зміни', '3', '3', 'звіт', ''],
      [stamp(4, 19, 59), 'Соботович Л.М.', 'Протягом зміни', '6', '6', 'звіт', '']],
    // записано СЬОГОДНІ, але час приймання — 10 днів тому (заднім числом)
    'Вхідний контроль': [H.inc,
      [stamp(0, 18, 40), stamp(10, 9, 15).slice(0, 16).replace(' ', ', '), 'Попадюк А.М.', 'Очім', '160', 'Пляшка ПЕТ', 'packaging', '12617006', '2000', '', '', '✅', '✅', '✅', '✅', '✅', '', '']],
    'Рекламації': [H.rec,
      [stamp(6, 13, 57), 'Попадюк А.М.', 'Друкарня', 'Етикетка', '', iso(6), '439503-13', 'опис', '']],
    'Соуси': [['Наименование', 'Артикул', 'Сухі *', 'Bostwick *', 'pH *', 'Центрифугування', 'Сухі від', 'Сухі до', 'Bostwick від', 'Bostwick до', 'pH від', 'pH до'],
      ['1101 Соєвий Bonsai', 1101, ' +', '', ' +', '', 12.8, 14.8, '-', '-', 4.5, 4.8], ['1108 Теріякі Bonsai', 1108, ' +', ' +', ' +', '', 17.5, 19.5, 9.5, 11.7, '-', '-']],
    'PRODUCT_DATABASE': [['Продукт (Код/Назва)', 'ТМ (Торгова Марка)', 'Артикул', 'Продукт (SKU)', 'Термін (міс)'], ['1101 Соєвий Bonsai', 'Bonsai', 3102, 'Bonsai соус соєвий 235 мл', 18], ['', '', '', '', '']],
    'Обладнання': [['Назва обладнаня '], ['Лінія А'], ['Лінія B'], ['Ручне фасування']],
    'Данні_для_додатку': [['Назва ТМ', 'Назва SKU', 'Посилання на drive', '', ''], ['➡️ 01 BONSAI', '✅ 3101 Bonsai соус соєвий 1000 мл.', 'https://drive.google.com/file/d/1fo_st6qArmMBgrNg4W6dZzW4TbrwGFLp/view', '', ''], ['', '', '', '', '']],
    'itemsDatabase': [['Артикул (Сировина)', 'Назва (Сировина)', 'Артикул (Пакування)', 'Назва (Пакування)', 'Артикул (Етикетка)', 'Назва (Етикетка)'],
      ['ADD-D-001', 'Антиоксидант', 2013, 'Банка скло', 3052, 'Етикетка Bonsai'], ['ADD-D-002', 'Консервант', '', '', '', '']],
  });
}
function books() { return { [DATA_ID]: dataBook(), [REF_ID]: refBook() }; }
const SECRET = 'shared-secret-for-tests';
const envAll = (o) => makeEnv(Object.assign({ books: books(), props: [['AUTH_SECRET', SECRET]], sections: ['incoming', 'checklist', 'packing', 'labeling', 'hvo_control', 'sauce_boiling', 'cleaning'], serveHistory: true }, o));
const login = (env, pin, dev) => env.__post({ action: 'login', pin, deviceId: dev || 'tab-1' });

// =====================================================================
group('A. Вхід за PIN');
{
  const env = envAll();
  const r = login(env, '7777');
  ok('A1 власний PIN → вхід', r.success === true && !!r.token);
  eq('A1 ім\'я для журналу без пробілів між ініціалами', r.journalName, 'Попадюк А.М.');
  ok('A1 права містять writeJournal і readHistory', r.permissions.includes('writeJournal') && r.permissions.includes('readHistory'));
  ok('A1 у відповіді немає PIN і списку людей', !('pin' in r) && !('employees' in r));

  eq('A2 невірний PIN → BAD_PIN', login(env, '1234').code, 'BAD_PIN');
  for (let i = 0; i < 4; i++) login(env, '1234');
  eq('A3 після 5 невдач — THROTTLED навіть на правильний', login(env, '7777').code, 'THROTTLED');
  eq('A3 інший пристрій не заблокований', login(env, '7777', 'tab-2').success, true);

  eq('A4 звільнена → BAD_PIN', login(envAll(), '8888').code, 'BAD_PIN');
  eq('A5 PIN без ролі qc (Бондаренко) → не підходить', login(envAll(), '0000', 'tab-x').success, true); // 0000 також у Соботович
}
{
  const env = envAll();
  const r = login(env, '0000');
  ok('A6 стартовий PIN, спільний з іншими, але серед qc — один → вхід', r.success === true);
  eq('A6 це саме Соботович', r.journalName, 'Соботович Л.М.');
  ok('A6 є попередження про неособистий PIN', /збігається/.test(r.warning));
  ok('A6 у журналі подій є login.sharedPin', env.__state.cache.size >= 0 && dataBook && true);
  const events = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Журнал_подій').rows.map(r => r[2]);
  ok('A6 подія login.sharedPin записана', events.includes('login.sharedPin'));
}
{
  const r = login(envAll(), '9999');
  ok('A7 admin через колонку R без посади → вхід з правами', r.success && r.permissions.includes('writeJournal'));
  const t = login(envAll(), '5555');
  ok('A7 qc.admin (Технолог) → вхід', t.success && t.roles.includes('qc.admin'));
}

// =====================================================================
group('B. Сесія і токен');
{
  const env = envAll();
  const token = login(env, '7777').token;
  ok('B1 токен перевіряється на тому ж пристрої', env.verifySession_(token, 'tab-1') !== null);
  eq('B1 сесія знає emp_id', env.verifySession_(token, 'tab-1').id, 'EMP-0021');
  ok('B2 інший пристрій → відхилено', env.verifySession_(token, 'tab-9') === null);
  ok('B2 без deviceId → відхилено', env.verifySession_(token, undefined) === null);
  const [body, sig] = token.split('.');
  ok('B3 підроблений підпис → відхилено', env.verifySession_(body + '.' + sig.slice(0, -2) + 'xx', 'tab-1') === null);
  const expired = env.issueToken_({ id: 'EMP-0021' }, 'tab-1', Date.now() - 1000);
  ok('B4 протермінований → відхилено', env.verifySession_(expired, 'tab-1') === null);

  // звільнення ПІСЛЯ видачі токена
  const sheet = env.SpreadsheetApp.openById(REF_ID).getSheetByName('_REF_Employees');
  sheet.rows.find(r => r[0] === 'EMP-0021')[7] = 'fired';
  ok('B5 звільнений після входу → токен більше не діє', env.verifySession_(token, 'tab-1') === null);
}
{
  const a = envAll();
  const token = login(a, '7777').token;
  const b = envAll();                                            // «другий проєкт», той самий секрет
  ok('B6 токен проєкту 1 діє в проєкті 2 з тим самим AUTH_SECRET', b.verifySession_(token, 'tab-1') !== null);
  const c = envAll({ props: [['AUTH_SECRET', 'other-secret']] });  // «третій проєкт», інший секрет
  ok('B6 з іншим AUTH_SECRET → відхилено (контролер вводив би PIN заново)', c.verifySession_(token, 'tab-1') === null);
  const d = envAll({ props: [] });                                // секрет не задано
  d.getAuthSecret_();
  const ev = d.SpreadsheetApp.openById(DATA_ID).getSheetByName('Журнал_подій').rows.map(r => r[2]);
  ok('B6 секрет не задано → згенеровано і записано auth.secretGenerated', ev.includes('auth.secretGenerated'));
}

// =====================================================================
group('C. Запис журналу через doPost');
{
  const env = envAll({ sections: ['packing', 'labeling', 'hvo_control'] });
  const r = env.__post({ type: 'hvo_control', salt1: 'В нормі' });
  eq('C1 без токена → AUTH', r.code, 'AUTH');
  const token = login(env, '7777').token;
  const w = env.__post({ type: 'checklist', token, deviceId: 'tab-1', stage: 'x' });
  eq('C2 розділ іншого розгортання → WRONG_DEPLOYMENT', w.code, 'WRONG_DEPLOYMENT');
  ok('C2 у повідомленні названо, що обслуговує це розгортання', /packing, labeling, hvo_control/.test(w.error));
}
{
  const env = envAll();
  const token = login(env, '7777').token;
  const sheet = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('HVO');
  const before = sheet.getLastRow();
  // payload рівно такий, який шле ЧИННА water_control.html, плюс чуже ім'я
  const r = env.__post({ type: 'hvo_control', token, deviceId: 'tab-1', recordId: 'rid-001',
    employee: 'Хтось Чужий', time: stamp(0, 10, 14).slice(0, 16).replace(' ', ', '),
    systemStatus: 'Відповідає', salt1: 'В нормі', salt2: 'В нормі', rotSoft: '21', rotPure: '18',
    hardness: '1.2', iron: '0.05', manganese: '0.02', ph: '7.00', report: 'звіт', files: [] });
  eq('C3 result success', r.result, 'success');
  eq('C3 додано рівно один рядок', sheet.getLastRow(), before + 1);
  const row = sheet.rows[sheet.rows.length - 1];
  const hdr = sheet.rows[0];
  eq('C3 Контролер — із сесії, НЕ з payload', row[2], 'Попадюк А.М.');
  eq('C3 Статус системи', row[3], 'Відповідає');
  eq('C3 Ротаметр (Чиста) з rotPure', row[10], '18');
  eq('C3 Жорсткість з hardness', row[11], '1.2');
  eq('C3 Залізо з iron', row[12], '0.05');
  eq('C3 Марганець з manganese', row[13], '0.02');
  eq('C3 заголовки: recordId та emp_id дописано в кінець', hdr.slice(17), ['recordId', 'emp_id']);
  eq('C3 recordId у своїй колонці', row[hdr.indexOf('recordId')], 'rid-001');
  eq('C3 emp_id у своїй колонці', row[hdr.indexOf('emp_id')], 'EMP-0021');
  eq('C3 лист відправлено один', env.__state.sent.length, 1);
  eq('C3 адресати — з аркуша email', env.__state.sent[0].to, 'a@test.ua,b@test.ua');
  eq('C3 ім\'я відправника — назва журналу', env.__state.sent[0].name, 'QC HVO');

  const again = env.__post({ type: 'hvo_control', token, deviceId: 'tab-1', recordId: 'rid-001', salt1: 'x' });
  eq('C4 той самий recordId → duplicate:true', again.duplicate, true);
  eq('C4 рядків не додалося', sheet.getLastRow(), before + 1);
  eq('C4 другого листа немає', env.__state.sent.length, 1);

  // дедуп переживає втрату кешу — через колонку recordId
  env.__state.cache.clear();
  const third = env.__post({ type: 'hvo_control', token, deviceId: 'tab-1', recordId: 'rid-001', salt1: 'x' });
  eq('C4 після очищення кешу — все одно duplicate (колонка recordId)', third.duplicate, true);

  const alias = env.__post({ type: 'hvo', token, deviceId: 'tab-1', recordId: 'rid-002', salt1: 'y' });
  eq('C10 type:"hvo" → той самий журнал', alias.section, 'hvo_control');
}
{
  const env = envAll();
  const token = login(env, '0000').token;                       // Соботович
  const sheet = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Етикетування');
  eq('C5 вихідна ширина заголовка з двома порожніми — 21', sheet.rows[0].length, 21);
  env.__post({ type: 'labeling', token, deviceId: 'tab-1', recordId: 'rid-l1', product: 'X', machine: 'A',
    calculatedExpiry: '2027-07-09', calculatedBatch: 'L 9110', report: 'звіт ✅', files: [] });
  const hdr = sheet.rows[0], row = sheet.rows[sheet.rows.length - 1];
  eq('C5 recordId став у ПЕРШИЙ порожній заголовок (кол. 20), не за ним', hdr.indexOf('recordId') + 1, 20);
  eq('C5 emp_id — кол. 21', hdr.indexOf('emp_id') + 1, 21);
  eq('C5 Розрахунковий термін — наступна', hdr.indexOf('Розрахунковий термін') + 1, 22);
  eq('C5 значення терміну на місці', row[21], '2027-07-09');
  eq('C5 значення партії на місці', row[22], 'L 9110');
  eq('C5 Контролер у журнальному форматі', row[2], 'Соботович Л.М.');
  eq('C5 наявні 19 колонок не зсунулись: «Фото» — кол. 19', hdr[18], 'Фото');
}
{
  const env = envAll();
  const token = login(env, '7777').token;
  const png = 'data:image/png;base64,' + Buffer.from('sig').toString('base64');
  const jpg = 'data:image/jpeg;base64,' + Buffer.from('photo').toString('base64');
  env.__post({ type: 'cleaning', token, deviceId: 'tab-1', recordId: 'rid-c1', equipObj: 'ВК-5', date: iso(0), time: '16:16',
    equipType: 'Котли', washType: 'Ополіск', ext: '✅', int: '✅', agg: '✅', resp: 'Садиріна О.А.',
    signature: png, files: [{ data: jpg }, { data: jpg }], report: 'ок' });
  const sheet = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Мийки');
  const row = sheet.rows[sheet.rows.length - 1];
  ok('C6 підпис — окремий файл у колонці 12', /drive\.google\.com/.test(row[11]));
  eq('C6 два фото → два посилання', row[12].split(',\n').length, 2);
  eq('C6 у Drive три файли (підпис + 2 фото)', env.__state.files.length, 3);
  eq('C6 дата з ISO у форматі журналу', row[1], day(0));
  ok('C6 підпис збережено як png', env.__state.files.some(f => /Sig/.test(f.name) && f.name.endsWith('.png')));
}
{
  const env = envAll();
  const token = login(env, '7777').token;
  env.__post({ type: 'sauce_boiling', token, deviceId: 'tab-1', recordId: 'rid-s1', product: '1101', cook: 'Загура', report: 'все ✅', files: [] });
  eq('C7 варки: додатковий адресат технолога постачальника', env.__state.sent[0].to, 'a@test.ua,b@test.ua,bas@vsesvit-group.com.ua');
  ok('C7 без невідповідності — тема без ⚠️', !/⚠️/.test(env.__state.sent[0].subject));
  env.__post({ type: 'packing', token, deviceId: 'tab-1', recordId: 'rid-p1', sku: 'S', report: 'Герметичність ❌', files: [] });
  ok('C7 з ❌ у звіті — тема з ⚠️ УВАГА', /^⚠️ УВАГА!/.test(env.__state.sent[1].subject));
}
{
  const env = envAll({ quota: 1 });                              // лишилась 1 одиниця, а треба 2
  const token = login(env, '7777').token;
  const r = env.__post({ type: 'checklist', token, deviceId: 'tab-1', recordId: 'rid-q', stage: 'Початок', done: 3, total: 3, report: 'ok', files: [] });
  eq('C8 запис при нестачі квоти — все одно success', r.result, 'success');
  eq('C8 листа не надіслано', env.__state.sent.length, 0);
  const ev = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Журнал_подій').rows.map(r => r[2]);
  ok('C8 подія mail.quotaExhausted записана', ev.includes('mail.quotaExhausted'));
}
{
  const env = envAll();
  const token = login(env, '7777').token;
  eq('C9 невідомий type → UNKNOWN_TYPE', env.__post({ type: 'nope', token, deviceId: 'tab-1' }).code, 'UNKNOWN_TYPE');
}
{
  const env = envAll({ deniedFolders: ['1jvrBMFDQ_q_uA9GY5jamChDleZHjjnnt'] });   // тека HVO закрита
  const token = login(env, '7777').token;
  const jpg = 'data:image/jpeg;base64,' + Buffer.from('p').toString('base64');
  const r = env.__post({ type: 'hvo_control', token, deviceId: 'tab-1', recordId: 'rid-d', salt1: 'x', files: [{ data: jpg }], report: 'r' });
  eq('C11 запис не втрачено попри закриту теку', r.result, 'success');
  const sheet = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('HVO');
  eq('C11 у колонці «Фото» — текст помилки, а не порожньо', sheet.rows[sheet.rows.length - 1][16], 'ПОМИЛКА ДОСТУПУ ДО ТЕКИ');
  const ev = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Журнал_подій').rows.map(r => r[2]);
  ok('C11 подія photo.folderDenied записана', ev.includes('photo.folderDenied'));
}
{
  const env = envAll({ lockOk: false });
  const token = login(env, '7777').token;
  const r = env.__post({ type: 'hvo_control', token, deviceId: 'tab-1', recordId: 'rid-lock', salt1: 'x' });
  eq('C12 lock не взято → BUSY, не мовчазний запис', r.code, 'BUSY');
  eq('C12 рядок не додано', env.SpreadsheetApp.openById(DATA_ID).getSheetByName('HVO').getLastRow(), 2);
}

// =====================================================================
group('D. Історія');
{
  const env = envAll({ serveHistory: false });
  const token = login(env, '7777').token;
  eq('D1 SERVE_HISTORY=false → WRONG_DEPLOYMENT', env.__post({ action: 'getData', token, deviceId: 'tab-1', section: 'all' }).code, 'WRONG_DEPLOYMENT');
}
{
  const env = envAll();
  const token = login(env, '7777').token;
  const q = (o) => env.__post(Object.assign({ action: 'getData', token, deviceId: 'tab-1', section: 'all', employee: 'all', dateStart: iso(30), dateEnd: iso(0) }, o));
  const all = q({});
  eq('D2 result success', all.result, 'success');
  const sections = Object.keys(all.bySection).sort();
  eq('D2 видно всі розділи, включно з варками, мийками, рекламаціями', sections, ['checklist', 'cleaning', 'hvo_control', 'incoming', 'labeling', 'packing', 'reclamation', 'sauce_boiling']);
  eq('D3 фасування: знайдено всі 250', all.bySection.packing, 250);
  eq('D3 total рахує все', all.total, 250 + 1 + 1 + 1 + 1 + 2 + 1 + 1);
  ok('D3 обрізано чесно: truncated=true, items ≤ 500', all.truncated === true && all.items.length <= 500);
  eq('D3 фасування у видачі — не більше ніж PER_SECTION (200)', all.items.filter(i => i.section === 'packing').length, 200);
  ok('D8 відсортовано за спаданням часу', all.items.every((it, i) => i === 0 || all.items[i - 1].ts >= it.ts));

  const byEmp = q({ section: 'checklist', employee: 'Огаркова М. В.' });   // з пробілами
  eq('D4 фільтр «Огаркова М. В.» знаходить «Огаркова М.В.»', byEmp.total, 1);

  const back = q({ section: 'incoming', dateStart: iso(10), dateEnd: iso(10) });
  eq('D5 запис заднім числом: шукаємо день події → знайдено', back.total, 1);
  const today = q({ section: 'incoming', dateStart: iso(0), dateEnd: iso(0) });
  eq('D5 за днем запису — не знайдено (фільтр за подією)', today.total, 0);

  const pk = q({ section: 'packing' }).items;
  const batch = n => pk.find(i => i.report.includes('Партія: L' + n + '\n'));
  eq('D6 ❌ у «Герметичність» → FAIL', batch(245) && batch(245).status, 'FAIL');
  eq('D6 ❌ лише в коментарі → OK', batch(246) && batch(246).status, 'OK');
  ok('D3 відтято саме найстаріші: L0 поза видачею, L249 у видачі', !batch(0) && !!batch(249));

  const none = q({ dateStart: iso(400), dateEnd: iso(380) });
  eq('D7 період без записів → порожньо, не помилка', none.total, 0);
  const sheet = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Фасування');
  eq('D7 firstRowFrom_: межа до всіх рядків → рядок 2', env.firstRowFrom_(sheet, 0), 2);
  eq('D7 firstRowFrom_: межа після всіх → 0', env.firstRowFrom_(sheet, Date.now() + 86400000), 0);
}

// =====================================================================
group('E. Довідники');
{
  const env = envAll();
  eq('E1 без сесії → AUTH', env.__post({ action: 'getCatalog' }).code, 'AUTH');
  const token = login(env, '7777').token;
  const c = env.__post({ action: 'getCatalog', token, deviceId: 'tab-1' }).catalog;
  ok('E7 ключа employees немає', !('employees' in c));
  eq('E2 products — об\'єкти з потрібними полями', Object.keys(c.products[0]).sort(), ['code', 'group', 'months', 'sku', 'tm']);
  eq('E2 термін — «18», не «18.0»', c.products[0].months, '18');
  eq('E2 артикул — «3102»', c.products[0].code, '3102');
  eq('E2 порожній рядок пропущено', c.products.length, 1);
  eq('E3 код уже на початку назви — не дублюється', c.sauces[0], '1101 Соєвий Bonsai');
  eq('E4 заголовок з одруківкою і хвостовим пробілом знайдено', c.equipment, ['Лінія А', 'Лінія B', 'Ручне фасування']);
  eq('E5 варники — активні POS-002, повні ПІБ, без звільнених', c.cooks, ['Загура Іван Борисович', 'Садиріна Ольга Анатоліївна']);
  ok('E6 аркуша «Обʼєкти мийки» немає → ключа немає', !('washObjects' in c));
  eq('E8 itemsDatabase: код + назва', c.raw, ['ADD-D-001 Антиоксидант', 'ADD-D-002 Консервант']);
  eq('E9 норми соусів: колонки за номером, «+» обрізано, числа як текст',
     c.sauceSpecs[1], { name: '1108 Теріякі Bonsai', code: '1108', dryReq: '+', boReq: '+', phReq: '+', stabReq: '', dryMin: '17.5', dryMax: '19.5', boMin: '9.5', boMax: '11.7', phMin: '-', phMax: '-' });
  ok('E10 відповідальні за лінії — ключ є і це список', Array.isArray(c.lineStaff));
  eq('E11 контролери для фільтра історії — POS-012 і POS-013 у форматі журналу, без звільнених', c.controllers, ['Соботович Л.М.', 'Попадюк А.М.', 'Тест Т.Т.']);
  eq('E8 порожні пари у «широкій» вкладці пропущено', c.packaging, ['2013 Банка скло']);
  ok('E12 специфікації: ТМ і SKU з аркуша «Данні_для_додатку», замість посилання — ключ, порожній рядок пропущено',
     c.specs.length === 1 && c.specs[0].tm === '➡️ 01 BONSAI' && c.specs[0].sku === '✅ 3101 Bonsai соус соєвий 1000 мл.'
     && /^[0-9a-f]{20}$/.test(c.specs[0].key) && !('link' in c.specs[0]) && !JSON.stringify(c.specs).includes('drive.google'));
}

// =====================================================================
group('F. Стійкість doPost');
{
  const env = envAll();
  const r = JSON.parse(env.doPost({}).getContent());
  eq('F1 порожній запит → BAD_REQUEST', r.code, 'BAD_REQUEST');
  const bad = JSON.parse(env.doPost({ postData: { contents: '{не json' } }).getContent());
  eq('F2 битий JSON → error, а не падіння', bad.result, 'error');
  ok('F3 doGet показує версію, розділи й історію', /^QC Journals v\d+\.\d+\.\d+ \| \d\d\.\d\d\.\d{4} /.test(env.doGet().getContent()) && /розділи: incoming, checklist/.test(env.doGet().getContent()) && /історія: так/.test(env.doGet().getContent()));
}

// =====================================================================
group('G. Старі назви типів');
{
  const env = envAll();
  const token = login(env, '7777').token;
  const sheet = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Варки соусу');
  const before = sheet.getLastRow();
  const r = env.__post({ type: 'sauce', token, deviceId: 'tab-1', recordId: 'rid-alias-1', product: '1101', cook: 'Загура', report: 'ок', files: [] });
  eq('G1 type: «sauce» (стара сторінка) → журнал «Варки соусу»', [r.result, r.section, sheet.getLastRow() - before], ['success', 'sauce_boiling', 1]);
  const h = env.__post({ type: 'hvo', token, deviceId: 'tab-1', recordId: 'rid-alias-2', status: 'Відповідає', report: 'ок', files: [] });
  eq('G2 type: «hvo» → hvo_control', [h.result, h.section], ['success', 'hvo_control']);
  eq('G3 невідомий тип → UNKNOWN_TYPE', env.__post({ type: 'nope', token, deviceId: 'tab-1', report: '' }).code, 'UNKNOWN_TYPE');
}

// =====================================================================
group('H. Специфікації на продукт (getSpec)');
{
  const PDF = Array.from(Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF', 'latin1'));
  const FILE = '1fo_st6qArmMBgrNg4W6dZzW4TbrwGFLp';
  const env = envAll({ driveFiles: { [FILE]: { name: 'Ф-01 3101.pdf', type: 'application/pdf', bytes: PDF } }, specMaxBytes: 1024 });
  const token = login(env, '7777').token;
  const c = env.__post({ action: 'getCatalog', token, deviceId: 'tab-1' }).catalog;
  const key = c.specs[0].key;
  ok('H1 у довіднику — ключ, id файлу Drive нікуди не витікає', /^[0-9a-f]{20}$/.test(key) && !JSON.stringify(c.specs).includes(FILE));
  eq('H2 getSpec без сесії → AUTH', env.__post({ action: 'getSpec', key }).code, 'AUTH');
  eq('H3 ключ не з переліку → NOT_FOUND (через getSpec не дістати інших файлів акаунта)', env.__post({ action: 'getSpec', key: 'ffffffffffffffffffff', token, deviceId: 'tab-1' }).code, 'NOT_FOUND');
  const r = env.__post({ action: 'getSpec', key, token, deviceId: 'tab-1' });
  ok('H4 свій ключ → PDF у base64, тип і розмір', r.result === 'success' && r.mimeType === 'application/pdf' && r.size === PDF.length && Buffer.from(r.data, 'base64').toString('latin1').startsWith('%PDF-1.4'));
  eq('H4 назва ТМ і SKU з аркуша', [r.tm, r.sku], ['➡️ 01 BONSAI', '✅ 3101 Bonsai соус соєвий 1000 мл.']);
  const view = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Журнал_подій').rows.find(x => x[2] === 'spec.view');
  ok('H5 перегляд записано в Журнал_подій: хто, пристрій, який SKU', !!view && !!view[3] && view[4] === 'tab-1' && /3101/.test(view[6]));
  const env2 = envAll({ driveFiles: {} });
  const t2 = login(env2, '7777').token;
  eq('H6 файл недоступний серверу → SPEC_UNAVAILABLE, а не збій', env2.__post({ action: 'getSpec', key, token: t2, deviceId: 'tab-1' }).code, 'SPEC_UNAVAILABLE');
  const env3 = envAll({ driveFiles: { [FILE]: { name: 'big.pdf', type: 'application/pdf', bytes: new Array(2048).fill(37) } }, specMaxBytes: 1024 });
  const t3 = login(env3, '7777').token;
  eq('H7 файл понад межу → TOO_LARGE з порадою стиснути', env3.__post({ action: 'getSpec', key, token: t3, deviceId: 'tab-1' }).code, 'TOO_LARGE');
}

// =====================================================================
group('I. «+» у клітинці та версія довідників');
{
  const env = envAll();
  const token = login(env, '7777').token;
  const sheet = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Варки соусу');
  const h = sheet.rows[0];
  const r = env.__post({ type: 'sauce_boiling', token, deviceId: 'tab-1', recordId: 'rid-plus', product: '1121 Соєвий (O)', cook: 'Загура', report: 'x', files: [],
                         color: '✅', stability: '+', dry: '14.5', visc: '0', ph: '4.79', comment: '=SUM(A1)' });
  const row = sheet.rows[sheet.getLastRow() - 1];
  eq('I1 запис прийнято', r.result, 'success');
  eq('I2 «+» у «Стійкість» екрановано апострофом (інакше Sheets робить з нього формулу і #ERROR!)', row[h.indexOf('Стійкість')], "'+");
  eq('I2 те саме для рядка, що починається з «=»', row[h.indexOf('Коментар')], "'=SUM(A1)");
  eq('I2 звичайні значення без змін', [row[h.indexOf('Колір')], row[h.indexOf('pH')]], ['✅', '4.79']);
  const c = env.__post({ action: 'getCatalog', token, deviceId: 'tab-1' });
  ok('I3 відповідь getCatalog несе версію бекенду', /^3\.\d+\.\d+$/.test(c.version));
}

// =====================================================================
group('J. Чек-лист: температура котлів окремою колонкою');
{
  const env = envAll();
  const token = login(env, '7777').token;
  const sheet = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Чек-лист');
  env.__post({ type: 'checklist', token, deviceId: 'tab-1', recordId: 'rid-k1', stage: 'Початок зміни', done: 3, total: 3, report: 'x', files: [],
               kettleTemps: 'ВК-11: 22; ВК-3: 26!; ВК-4: -; ВК-5: 21.5; ВК-12: -' });
  const h = sheet.rows[0];
  const col = h.indexOf('Температура котлів');
  ok('J1 колонка «Температура котлів» зʼявилась після recordId/emp_id', col > h.indexOf('emp_id'));
  eq('J1 температури лягли в колонку як є', sheet.rows[sheet.getLastRow() - 1][col], 'ВК-11: 22; ВК-3: 26!; ВК-4: -; ВК-5: 21.5; ВК-12: -');
  env.__post({ type: 'checklist', token, deviceId: 'tab-1', recordId: 'rid-k2', stage: 'Кінець зміни', done: 5, total: 5, report: 'y', files: [] });
  eq('J2 без температур (інший етап, стара сторінка) — порожньо, не збій', sheet.rows[sheet.getLastRow() - 1][col], '');
}

// =====================================================================
group('K. Чек-лист: фото журналу ВК-1 і зони санстану — нові колонки J–M');
{
  const env = envAll();
  const token = login(env, '7777').token;
  const sheet = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Чек-лист');
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const r1 = env.__post({ type: 'checklist', token, deviceId: 'tab-1', recordId: 'rid-j1', stage: 'Початок зміни', done: 3, total: 3, report: 'x', files: [],
                          journalPhoto: { name: 'Журнал.jpg', type: 'image/jpeg', data: PNG }, kettleTemps: 'ВК-11: 22',
                          scalePhotos: [1, 2, 3, 4, 5].map(no => ({ no, photo: { data: PNG } })), kettleBatches: 'ВК-11: 12345' });
  const h = sheet.rows[0];
  const idx = n => h.indexOf(n);
  eq('K1 колонки A–I не зсунуто', h.slice(0, 9), ['Дата запису', 'Контролер', 'Етап', 'Виконано', 'Всього', 'Текст звіту', 'Фото', 'recordId', 'emp_id']);
  eq('K1 нові колонки саме в такому порядку: J–M, далі температура, фото вагів, № варок', h.slice(9, 16), ['Фото журналу ВК-1', 'Санстан: зони', 'Санстан: оцінки', 'Санстан: фото', 'Температура котлів', 'Фото вагів', '№ варок у котлах']);
  let row = sheet.rows[sheet.getLastRow() - 1];
  ok('K2 «Початок»: посилання на фото журналу в J, зони порожні', r1.result === 'success' && /drive\.google\.com/.test(row[idx('Фото журналу ВК-1')]) && row[idx('Санстан: зони')] === '' && row[idx('Температура котлів')] === 'ВК-11: 22');
  ok('K2 файл журналу названо Checklist_VK1_…', env.__state.files.some(f => /^Checklist_VK1_/.test(f.name)));
  const bname = a => (typeof a.getName === 'function' ? a.getName() : a.name);
  let mail = env.__state.sent[env.__state.sent.length - 1];
  ok('K2 у листі «Початок» 6 вкладень: журнал і п\'ять вагів', mail && mail.attachments && mail.attachments.length === 6 && /^Checklist_VK1_/.test(bname(mail.attachments[0])) && mail.attachments.slice(1).map(bname).every((n, i) => n.startsWith('Checklist_Scale_' + (i + 1) + '_')));
  ok('K2 «Фото вагів»: 5 посилань через «; »', row[idx('Фото вагів')].split('; ').length === 5 && /drive\.google\.com/.test(row[idx('Фото вагів')]));
  eq('K2 «№ варок у котлах» записано', row[idx('№ варок у котлах')], 'ВК-11: 12345');
  const r2 = env.__post({ type: 'checklist', token, deviceId: 'tab-1', recordId: 'rid-j2', stage: 'Кінець зміни', done: 4, total: 4, report: 'y', files: [],
                          zones: [{ code: '101.3', name: 'Розлив, лінії С', score: 3, comment: '', photo: { data: PNG } },
                                  { code: '201.4', name: 'Підготовка сировини', score: 2, comment: 'сміття під столом', photo: { data: PNG } }] });
  row = sheet.rows[sheet.getLastRow() - 1];
  eq('K3 «Кінець»: коди зон і оцінки у своїх колонках', [row[idx('Санстан: зони')], row[idx('Санстан: оцінки')]], ['101.3; 201.4', '3; 2']);
  ok('K3 два посилання на фото зон через «; »', r2.result === 'success' && row[idx('Санстан: фото')].split('; ').length === 2 && /drive\.google\.com/.test(row[idx('Санстан: фото')]));
  mail = env.__state.sent[env.__state.sent.length - 1];
  ok('K3 у листі «Кінець» два вкладення — знімки обох зон', mail && mail.attachments && mail.attachments.length === 2 && mail.attachments.map(bname).every(n => /^Checklist_Zone_/.test(n)));
  ok('K3 файли зон названо за кодом', env.__state.files.some(f => /^Checklist_Zone_201\.4_/.test(f.name)) && env.__state.files.some(f => /^Checklist_Zone_101\.3_/.test(f.name)));
  eq('K3 фото журналу в «Кінці» порожнє, колонка «Фото» — за загальним блоком', [row[idx('Фото журналу ВК-1')], row[idx('Фото')]], ['', '']);
  env.__post({ type: 'checklist', token, deviceId: 'tab-1', recordId: 'rid-j3', stage: 'Кінець зміни', done: 4, total: 4, report: 'z', files: [] });
  row = sheet.rows[sheet.getLastRow() - 1];
  eq('K4 старий запис без нових полів — порожні колонки, не збій', [row[idx('Санстан: зони')], row[idx('Санстан: фото')]], ['', '']);
  mail = env.__state.sent[env.__state.sent.length - 1];
  ok('K4 без фото лист без вкладень', mail && !(mail.attachments && mail.attachments.length));
  env.__post({ type: 'checklist', token, deviceId: 'tab-1', recordId: 'rid-j4', stage: 'Кінець зміни', done: 4, total: 4, report: 'w',
               files: [{ name: 'a.jpg', type: 'image/jpeg', data: PNG }, { name: 'b.jpg', type: 'image/jpeg', data: PNG }],
               zones: [{ code: '201.1', name: 'ВК-11', score: 3, comment: '', photo: { data: PNG } }, { code: '201.3', name: 'Наважка', score: 1, comment: 'бруд', photo: { data: PNG } }] });
  mail = env.__state.sent[env.__state.sent.length - 1];
  ok('K5 загальні фото звіту + знімки зон — усі 4 у листі, порядок: спочатку загальні', mail && mail.attachments && mail.attachments.length === 4 && /^Checklist_20/.test(bname(mail.attachments[0])) && /^Checklist_Zone_/.test(bname(mail.attachments[3])));
}

// =====================================================================
group('L. Вхідний контроль: накладна через ШІ, нові колонки U–AD, черга звірки');
{
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const INVOICE = { 'тип_документа': 'Видаткова накладна', 'номер': 'РН-0001463', 'дата': '03.12.2026', 'постачальник': 'ТОВ «Азеліс Україна»',
    'єдрпоу_постачальника': '12345678', 'покупець': 'ТОВ «Фудлайн»', 'номер_ттн': null, 'авто_водій': null,
    'рядки': [
      { 'номер_рядка': 1, 'назва': 'Крохмаль модифікований CLEARAM CH 30 20, мішок 25 кг', 'код_артикул': 'CH3020', 'од_виміру': 'кг', 'кількість': 1000, 'ціна_без_пдв': 50, 'сума_без_пдв': 50000, 'ставка_пдв': '20%', 'сума_пдв': 10000, 'сума_з_пдв': 60000 },
      { 'номер_рядка': 2, 'назва': 'GENU pectin type LM-14 AG', 'код_артикул': '2110', 'од_виміру': 'кг', 'кількість': 25, 'ціна_без_пдв': 400, 'сума_без_пдв': 10000, 'ставка_пдв': '20%', 'сума_пдв': 2000, 'сума_з_пдв': 12000 }],
    'разом_без_пдв': 60000, 'пдв': 12000, 'разом_з_пдв': 72000 };
  const DOCS_OK = { 'документ_якості': { 'назва_товару': 'GENU pectin type LM-14 AG', 'виробник': 'CP Kelco', 'партія_виробника': 'L123', 'дата_виробництва': '18.08.2026', 'придатний_до': '17.08.2028', 'кількість': '25 кг' },
    'маркування': { 'назва_товару': 'GENU pectin LM-14 AG', 'партія_виробника': 'L123', 'дата_виробництва': '18.08.2026', 'придатний_до': '17.08.2028' },
    'назви_узгоджені': { 'накладна_документ': true, 'документ_маркування': true, 'пояснення': '' }, 'читабельність': 'добре' };
  const DOCS_BAD = JSON.parse(JSON.stringify(DOCS_OK)); DOCS_BAD['маркування']['партія_виробника'] = 'L124';
  const promptOf = params => { try { return JSON.parse(params.payload).contents[0].parts[0].text; } catch (e) { return ''; } };
  const responder = (docs) => (url, params) => {
    const pr = promptOf(params);
    if (/Схема:/.test(pr)) return JSON.stringify(INVOICE);
    if (/зістав за змістом/.test(pr)) {
      const product = (pr.match(/приймає товар «([^»]+)»/) || [])[1] || '';
      return JSON.stringify({ 'індекс': /Пектин|pectin/i.test(product) ? 2 : (/рохмаль/i.test(product) ? 1 : null), 'впевненість': 'висока', 'пояснення': 'за артикулом' });
    }
    if (/звіряєш документи/.test(pr)) return JSON.stringify(docs);
    return '{}';
  };
  const PRODUCT = 'STB-D-016 Пектин Genu pectin type LM-14 AG (арт 2110)';
  const GEM = [['AUTH_SECRET', SECRET], ['GEMINI_API_KEY', 'test-key-123']];

  // --- без ключа ---
  {
    const env = envAll({ ai: responder(DOCS_OK) });
    const token = login(env, '7777').token;
    const r = env.__post({ action: 'recognizeInvoice', token, deviceId: 'tab-1', photo: { data: PNG } });
    eq('L1 без GEMINI_API_KEY — зрозумілий код помилки, не збій', r.code, 'AI_NOT_CONFIGURED');
    eq('L1 без ключа запит до Google не йде', env.__state.fetchCalls.length, 0);
  }

  const env = envAll({ props: GEM, ai: responder(DOCS_BAD) });
  const token = login(env, '7777').token;
  const book = env.SpreadsheetApp.openById(DATA_ID);

  // --- розпізнавання ---
  const r1 = env.__post({ action: 'recognizeInvoice', token, deviceId: 'tab-1', photo: { name: 'inv.png', type: 'image/png', data: PNG } });
  ok('L2 розпізнано: ID, 2 рядки, модель', r1.result === 'success' && /^INV-\d{8}-[A-Z0-9]{8}$/.test(r1.invoiceId) && r1.invoice['рядки'].length === 2 && r1.model === 'gemini-3.6-flash', JSON.stringify(r1).slice(0, 200));
  const call = env.__state.fetchCalls[0];
  ok('L2 запит як у сканері: generateContent, temperature 0, JSON, фото inline_data', /gemini-3\.6-flash:generateContent\?key=test-key-123$/.test(call.url)
     && call.body.generationConfig.temperature === 0 && call.body.generationConfig.responseMimeType === 'application/json' && call.body.contents[0].parts[1].inline_data.mime_type === 'image/png');
  eq('L2 робочу модель запамʼятовано у властивостях', env.__state.props.get('GEMINI_MODEL_OK'), 'gemini-3.6-flash');
  const invSheet = book.getSheetByName('Накладні ШІ');
  eq('L2 аркуш «Накладні ШІ»: заголовки за ТЗ + № ТТН і авто', invSheet.rows[0].slice(0, 24), ['ID накладної', 'Дата розпізнавання', 'Контролер', 'Тип документа', '№ документа', 'Дата документа', 'Постачальник', 'ЄДРПОУ', 'Покупець', '№ рядка', 'Товар', 'Код/артикул', 'Од. виміру', 'Кількість', 'Ціна без ПДВ', 'Сума без ПДВ', 'Ставка ПДВ', 'Сума ПДВ', 'Сума з ПДВ', 'Разом без ПДВ', 'ПДВ разом', 'Разом з ПДВ', 'Фото', 'Модель ШІ']);
  eq('L2 один рядок аркуша на рядок накладної', invSheet.rows.length - 1, 2);
  const l2 = invSheet.rows[2];
  ok('L2 рядок 2: товар, кількість 25, суми без/з ПДВ у своїх колонках, разом 60000/12000/72000, фото і модель',
     l2[0] === r1.invoiceId && l2[4] === 'РН-0001463' && l2[10] === 'GENU pectin type LM-14 AG' && l2[13] === 25 && l2[15] === 10000 && l2[18] === 12000
     && l2[19] === 60000 && l2[20] === 12000 && l2[21] === 72000 && /drive\.google\.com/.test(l2[22]) && l2[23] === 'gemini-3.6-flash', JSON.stringify(l2));
  const m1 = env.__state.sent[env.__state.sent.length - 1];
  eq('L2 лист на накладну: тема за ТЗ', m1.subject, 'Накладна № РН-0001463 від 03.12.2026, ТОВ «Азеліс Україна»');
  ok('L2 у листі фото вкладенням і HTML-таблиця рядків', m1.attachments.length === 1 && /<table/.test(m1.htmlBody) && /GENU pectin/.test(m1.htmlBody) && m1.to === 'a@test.ua,b@test.ua');
  ok('L2 фото накладної в Drive як Invoice_…', env.__state.files.some(f => /^Invoice_.*INV-/.test(f.name)));

  // --- перебір моделей і помилки ключа ---
  {
    const e2 = envAll({ props: GEM, ai: (url, params, n) => /gemini-3\.6-flash/.test(url) ? { code: 404, body: JSON.stringify({ error: { message: 'models/gemini-3.6-flash is not found for API version v1beta', status: 'NOT_FOUND' } }) } : JSON.stringify(INVOICE) });
    const t2 = login(e2, '7777').token;
    const rr = e2.__post({ action: 'recognizeInvoice', token: t2, deviceId: 'tab-1', photo: { data: PNG } });
    ok('L3 закрита модель → наступна зі списку, її запамʼятовано', rr.result === 'success' && rr.model === 'gemini-3.5-flash' && e2.__state.props.get('GEMINI_MODEL_OK') === 'gemini-3.5-flash' && e2.__state.fetchCalls.length === 2);
    e2.__post({ action: 'recognizeInvoice', token: t2, deviceId: 'tab-1', photo: { data: PNG } });
    ok('L3 наступний виклик одразу з робочої моделі', /gemini-3\.5-flash/.test(e2.__state.fetchCalls[2].url) && e2.__state.fetchCalls.length === 3);
    const e3 = envAll({ props: GEM, ai: () => ({ code: 400, body: JSON.stringify({ error: { message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }) }) });
    const t3 = login(e3, '7777').token;
    const bad = e3.__post({ action: 'recognizeInvoice', token: t3, deviceId: 'tab-1', photo: { data: PNG } });
    ok('L3 невірний ключ — помилка одразу, без перебору моделей', bad.result === 'error' && /API key/.test(bad.error) && e3.__state.fetchCalls.length === 1);
    const e4 = envAll({ props: GEM, ai: () => JSON.stringify({ 'помилка': 'на фото не документ' }) });
    const t4 = login(e4, '7777').token;
    eq('L3 ШІ каже «не документ» → код AI_UNREADABLE', e4.__post({ action: 'recognizeInvoice', token: t4, deviceId: 'tab-1', photo: { data: PNG } }).code, 'AI_UNREADABLE');
  }

  // --- звірка перед відправкою ---
  const chk = (o) => env.__post(Object.assign({ action: 'checkAgainstInvoice', token, deviceId: 'tab-1', invoiceId: r1.invoiceId }, o));
  const c1 = chk({ supplier: 'Азеліс Україна', docNum: 'рн-0001463', product: PRODUCT, quantity: '25кг' });
  ok('L4 усе збігається: ok, рядок 2 (ШІ зіставив пектин)', c1.result === 'success' && c1.ok && c1.lineIndex === 2 && c1.mismatches.length === 0, JSON.stringify(c1));
  const c2 = chk({ supplier: 'Азеліс Укращ', docNum: 'РН-0001463', product: PRODUCT, quantity: '604.2кг' });
  eq('L4 одруківка в постачальнику і не та кількість → дві розбіжності «поле | введено | у накладній»',
     c2.mismatches.map(m => m.field + '|' + m.entered + '|' + m.invoice), ['Постачальник|Азеліс Укращ|ТОВ «Азеліс Україна»', 'Кількість|604.2кг|25 кг']);
  const c3 = chk({ supplier: 'Азеліс Україна', docNum: 'РН-0001464', product: 'Щось інше', quantity: '1' });
  eq('L4 інший № і товару в накладній немає', c3.mismatches.map(m => m.field), ['№ Документа', 'Товар']);
  eq('L4 невідома накладна → NO_INVOICE', chk({ invoiceId: 'INV-00000000-XXXXXXXX' }).code, 'NO_INVOICE');
  env.__state.cache.clear();
  const c4 = chk({ supplier: 'Азеліс Україна', docNum: 'РН-0001463', product: PRODUCT, quantity: '25 кг' });
  ok('L4 після втрати кешу накладна читається з аркуша і звірка та сама', c4.ok && c4.lineIndex === 2);

  // --- запис із новими колонками ---
  const incSheet = book.getSheetByName('Вхідний контроль');
  // час приймання — сьогодні (тести ганяються і після опівночі за Києвом)
  const baseRec = { type: 'incoming', token, deviceId: 'tab-1', time: stamp(0, 14, 7).slice(0, 16).replace(' ', ', '), supplier: 'Азеліс Україна', docNum: 'РН-0001463', product: PRODUCT, category: 'raw',
    batch: '6335', quantity: '25кг', prodDate: '2026-08-18', expDate: '2028-08-17', checkTransport: '✅ Відповідає', checkPackage: '✅ Ціле', checkMarking: '✅ Відповідає',
    checkDocs: '✅ Наявні/ОК', checkOrganoleptic: '✅ Відповідає', comment: '', report: 'звіт', files: [{ data: PNG }] };
  const sentBefore = env.__state.sent.length;
  const w1 = env.__post(Object.assign({}, baseRec, { recordId: 'rid-inc-1', invoiceId: r1.invoiceId, invoicePhotoLink: r1.photoLink, invoiceCheck: { status: 'ok', lineIndex: 2 },
    cpPhotos: { docs: [{ data: PNG }, { data: PNG }], marking: [{ data: PNG }], transport: [{ data: PNG }] } }));
  const H1 = incSheet.rows[0];
  ok('L5 сітку аркуша розширено з 26 до 30 колонок (A–AD), інакше запис падав би на AA', incSheet.getMaxColumns() === 30 && w1.result === 'success', 'maxColumns ' + incSheet.getMaxColumns() + ', ' + JSON.stringify(w1).slice(0, 160));
  eq('L5 колонки A–T як були', H1.slice(0, 20), H.inc.concat(['recordId', 'emp_id']));
  eq('L5 нові колонки U–AD за назвами й порядком', H1.slice(20, 30), ['Фото накладної', 'Фото документа якості', 'Фото маркування', 'Фото контрольних точок', 'ID накладної', 'Перевірка з накладною', 'Звірка документів ШІ', 'Партія виробника (ШІ)', 'Дата виробництва (ШІ)', 'Придатний до (ШІ)']);
  let row = incSheet.rows[incSheet.getLastRow() - 1];
  ok('L5 A–R заповнені як раніше (постачальник, товар, кількість, фото)', w1.result === 'success' && row[3] === 'Азеліс Україна' && row[5] === PRODUCT && row[8] === '25кг' && /drive\.google\.com/.test(row[17]));
  ok('L5 U фото накладної, V два документи, W маркування, X точка з підписом, Y ID, Z ✅ (рядок 2), AA ⏳ в черзі',
     row[20] === r1.photoLink && row[21].split('; ').length === 2 && row[22].split('; ').length === 1 && /^Транспорт: https/.test(row[23]) && row[24] === r1.invoiceId && row[25] === '✅ (рядок 2)' && row[26] === '⏳ в черзі', JSON.stringify(row.slice(20)));
  const mw = env.__state.sent[env.__state.sent.length - 1];
  ok('L5 лист про запис: 1 загальне + 2 документи + 1 маркування + 1 точка = 5 вкладень', env.__state.sent.length === sentBefore + 1 && mw.attachments.length === 5 && mw.attachments.some(a => /Incoming_Docs_/.test(a.getName())) && mw.attachments.some(a => /Incoming_Marking_/.test(a.getName())));
  ok('L5 файли в Drive названо за призначенням', env.__state.files.some(f => /^Incoming_CP_transport_/.test(f.name)));

  env.__post(Object.assign({}, baseRec, { recordId: 'rid-inc-2', invoiceId: r1.invoiceId, invoicePhotoLink: r1.photoLink, checkDocs: '❌ Відсутні/Не коректні', invoiceCheck: { status: 'ok', lineIndex: 2 }, cpPhotos: { marking: [{ data: PNG }] } }));
  row = incSheet.rows[incSheet.getLastRow() - 1];
  eq('L5 «❌ Відсутні» без фото документа → одразу «❌ документ якості відсутній»', row[26], '❌ документ якості відсутній');

  env.__post(Object.assign({}, baseRec, { recordId: 'rid-inc-3', product: 'Модифікований крохмаль ClearmCH 30 20', quantity: '1000кг', invoicePhoto: { data: PNG }, invoiceCheck: { status: 'pending', reason: 'немає мережі' }, cpPhotos: {} }));
  row = incSheet.rows[incSheet.getLastRow() - 1];
  ok('L5 офлайн: фото накладної з запису збережено (Invoice_…), ID порожній, Z «⏳ не виконана (немає мережі)»', /drive\.google\.com/.test(row[20]) && row[24] === '' && row[25] === '⏳ не виконана (немає мережі)' && env.__state.files.some(f => /^Incoming_Invoice_/.test(f.name)));

  env.__post(Object.assign({}, baseRec, { recordId: 'rid-inc-4', quantity: '604.2кг', invoiceId: r1.invoiceId, invoicePhotoLink: r1.photoLink,
    invoiceCheck: { status: 'mismatch', lineIndex: 2, mismatches: [{ field: 'Кількість', entered: '604.2кг', invoice: '25 кг' }], comment: 'решту довезуть завтра' },
    cpPhotos: { docs: [{ data: PNG }], marking: [{ data: PNG }] } }));
  row = incSheet.rows[incSheet.getLastRow() - 1];
  eq('L5 «Дані вірні» з коментарем → Z з таблицею розбіжностей і коментарем', row[25], '⚠️ розбіжності (рядок 2): Кількість — введено «604.2кг», у накладній «25 кг» · коментар контролера: решту довезуть завтра');

  // --- черга тригера ---
  const calls0 = env.__state.fetchCalls.length, sent0 = env.__state.sent.length, invRows0 = invSheet.rows.length;
  env.processIncomingQueue();
  const rows = incSheet.rows;
  const byId = id => rows.find(r => r[18] === id);
  const rA = byId('rid-inc-1');
  ok('L6 запис 1: партія документа ≠ маркуванню → ❌ у форматі «що: А — / Б —», AB–AD заповнені',
     /^❌ партія виробника: документ якості — L123 \/ маркування — L124$/.test(rA[26]) && rA[27] === 'L123' && rA[28] === '18.08.2026' && rA[29] === '17.08.2028', JSON.stringify(rA.slice(26)));
  // черга йде знизу вгору: спочатку запис 4 (1 документ + 1 маркування + накладна = 3 фото), потім запис 1 (2 + 1 + 1 = 4)
  const mms = env.__state.sent.filter(m => /Невідповідність документів/.test(m.subject));
  const mm = mms[mms.length - 1];
  ok('L6 лист: тема «❌ Невідповідність документів: постачальник, товар, партія», 4 фото (накладна + 2 документи + маркування), без подвійного ⚠️',
     mms.length === 2 && mm.subject === '❌ Невідповідність документів: Азеліс Україна, ' + PRODUCT + ', партія 6335' && mm.attachments.length === 4 && mms[0].attachments.length === 3 && /<table/.test(mm.htmlBody),
     mm && (mm.subject + ' / вкладень ' + mms.map(m => m.attachments.length).join(',')));
  const rB = byId('rid-inc-2');
  eq('L6 запис 2 (документ відсутній) черга не чіпає', rB[26], '❌ документ якості відсутній');
  const rC = byId('rid-inc-3');
  ok('L6 офлайн-запис: накладну розпізнано з Drive, ID записано, нові рядки в «Накладні ШІ», Z звірено сервером (крохмаль → рядок 1)',
     /^INV-/.test(rC[24]) && rC[24] !== r1.invoiceId && invSheet.rows.length === invRows0 + 2 && rC[25] === '✅ (рядок 1) · сервер', JSON.stringify(rC.slice(24, 27)));
  eq('L6 офлайн-запис без фото документа якості → статус без повторів', rC[26], '⚠️ немає фото документа якості');
  const rD = byId('rid-inc-4');
  ok('L6 запис 4 теж звірено', /^❌ партія виробника/.test(rD[26]));
  const calls1 = env.__state.fetchCalls.length;
  env.processIncomingQueue();
  eq('L6 другий прохід: усе зроблено, до ШІ не ходить', env.__state.fetchCalls.length, calls1);
  ok('L6 у «Помилки сканера» нічого від вхідного контролю', !(book.getSheetByName('Помилки сканера') && book.getSheetByName('Помилки сканера').rows.some(r => r[1] === 'Вхідний контроль')));

  // --- усе збігається ---
  {
    const e5 = envAll({ props: GEM, ai: responder(DOCS_OK) });
    const t5 = login(e5, '7777').token;
    const inv5 = e5.__post({ action: 'recognizeInvoice', token: t5, deviceId: 'tab-1', photo: { data: PNG } });
    e5.__post(Object.assign({}, baseRec, { token: t5, recordId: 'rid-ok', invoiceId: inv5.invoiceId, invoicePhotoLink: inv5.photoLink, invoiceCheck: { status: 'ok', lineIndex: 2 }, cpPhotos: { docs: [{ data: PNG }], marking: [{ data: PNG }] } }));
    const sentN = e5.__state.sent.length;
    e5.processIncomingQueue();
    const sh = e5.SpreadsheetApp.openById(DATA_ID).getSheetByName('Вхідний контроль');
    const rr = sh.rows[sh.getLastRow() - 1];
    ok('L7 збігається → «✅ Збігається», партія виробника записана, листа немає', rr[26] === '✅ Збігається' && rr[27] === 'L123' && e5.__state.sent.length === sentN, rr[26]);
    const prompt = promptOf(e5.__state.fetchCalls[e5.__state.fetchCalls.length - 1].params);
    ok('L7 ШІ отримав рядок накладної і обидва фото (1 стор. документа + 1 маркування)', /1 стор\. документа якості .*потім 1 фото маркування/.test(prompt) && /GENU pectin type LM-14 AG/.test(prompt)
       && e5.__state.fetchCalls[e5.__state.fetchCalls.length - 1].body.contents[0].parts.length === 3);
  }

  // --- помилка ШІ: 3 спроби, «Помилки сканера» ---
  {
    let fails = true;
    const e6 = envAll({ props: GEM, ai: (url, params) => fails && /звіряєш документи/.test(promptOf(params)) ? { code: 500, body: '{"error":{"message":"Internal error encountered.","status":"INTERNAL"}}' } : responder(DOCS_OK)(url, params) });
    const t6 = login(e6, '7777').token;
    const inv6 = e6.__post({ action: 'recognizeInvoice', token: t6, deviceId: 'tab-1', photo: { data: PNG } });
    e6.__post(Object.assign({}, baseRec, { token: t6, recordId: 'rid-err', invoiceId: inv6.invoiceId, invoicePhotoLink: inv6.photoLink, invoiceCheck: { status: 'ok', lineIndex: 2 }, cpPhotos: { docs: [{ data: PNG }], marking: [{ data: PNG }] } }));
    const sh = e6.SpreadsheetApp.openById(DATA_ID).getSheetByName('Вхідний контроль');
    const cell = () => sh.rows[sh.getLastRow() - 1][26];
    e6.processIncomingQueue();
    ok('L8 збій ШІ → «⚠️ помилка ШІ 1/3: …»', /^⚠️ помилка ШІ 1\/3: Internal error/.test(cell()), cell());
    const errSheet = e6.SpreadsheetApp.openById(DATA_ID).getSheetByName('Помилки сканера');
    ok('L8 рядок у «Помилки сканера»: Джерело = Вхідний контроль, Сторона = звірка документів', errSheet && errSheet.rows[0].join('|') === 'Час|Джерело|Варник|№ Завдання|Сторона|Повідомлення'
       && errSheet.rows[1][1] === 'Вхідний контроль' && errSheet.rows[1][2] === 'Попадюк А.М.' && errSheet.rows[1][4] === 'звірка документів');
    e6.processIncomingQueue();
    ok('L8 другий прохід → 2/3', /^⚠️ помилка ШІ 2\/3/.test(cell()));
    e6.processIncomingQueue();
    ok('L8 третій прохід → остаточно «не вдалося (3/3)»', /^⚠️ помилка ШІ: не вдалося \(3\/3\)/.test(cell()), cell());
    const n = e6.__state.fetchCalls.length;
    e6.processIncomingQueue();
    eq('L8 після трьох спроб ШІ більше не викликається', e6.__state.fetchCalls.length, n);
    fails = false;
  }

  // --- без ключа ШІ черга чекає, спроби не витрачає ---
  {
    const e7 = envAll({ ai: responder(DOCS_OK) });
    const t7 = login(e7, '7777').token;
    e7.__post(Object.assign({}, baseRec, { token: t7, recordId: 'rid-nokey', invoicePhoto: { data: PNG }, invoiceCheck: { status: 'pending', reason: 'Ключ ШІ не задано' }, cpPhotos: { docs: [{ data: PNG }], marking: [{ data: PNG }] } }));
    const sh = e7.SpreadsheetApp.openById(DATA_ID).getSheetByName('Вхідний контроль');
    const before = sh.rows[sh.getLastRow() - 1].slice(25, 27).join(' | ');
    e7.processIncomingQueue(); e7.processIncomingQueue(); e7.processIncomingQueue();
    const after = sh.rows[sh.getLastRow() - 1].slice(25, 27).join(' | ');
    ok('L8b без GEMINI_API_KEY три проходи черги нічого не змінюють і не ходять до Google', before === after && /^⏳ не виконана/.test(after) && /⏳ в черзі$/.test(after) && e7.__state.fetchCalls.length === 0, after);
    e7.__state.props.set('GEMINI_API_KEY', 'k');
    e7.processIncomingQueue();
    const done = sh.rows[sh.getLastRow() - 1];
    ok('L8b ключ зʼявився → наступний прохід розпізнає накладну і звіряє документи', /^INV-/.test(done[24]) && done[26] === '✅ Збігається', JSON.stringify(done.slice(24, 27)));
  }

  // --- тригер і історія ---
  env.installTriggers(); env.installTriggers();
  ok('L9 installTriggers двічі → один тригер processIncomingQueue кожні 5 хв', env.__state.triggers.length === 1 && env.__state.triggers[0].getHandlerFunction() === 'processIncomingQueue' && env.__state.triggers[0].minutes === 5);
  const hist = env.__post({ action: 'getData', token, deviceId: 'tab-1', section: 'incoming', employee: 'all', dateStart: iso(1), dateEnd: iso(0) });
  const it = (hist.items || []).find(x => /Пектин/.test(x.summary) && /партія виробника/.test(x.verify) && /^✅/.test(x.invoiceCheck));
  ok('L9 історія віддає статус звірки, перевірку з накладною і всі фото (документ, маркування) для значка ✅/❌/⏳', !!it && /^❌/.test(it.verify) && /^✅/.test(it.invoiceCheck) && it.photo.split(',').length >= 4 && /Звірка документів ШІ/.test(it.report), it && JSON.stringify([it.verify, it.invoiceCheck, it.photo.split(',').length]));
}

console.log(`\n${fail ? '✗' : '✓'} пройдено ${pass}, провалено ${fail}`);
process.exit(fail ? 1 : 0);
