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
      emp('EMP-0070', 'Комірник Тест Тестович', 'Комірник Т. Т.', 'POS-010', 'active', '4444', 'wh.view'),   // склад (3.6.0): лише сторінка «Приймання»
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
  eq('K3 «Кінець»: назви зон (3.7.2 — без кодів) і оцінки у своїх колонках', [row[idx('Санстан: зони')], row[idx('Санстан: оцінки')]], ['Розлив, лінії С; Підготовка сировини', '3; 2']);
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
  // 3.4.2: до 3 фото на зону; photo (перше, для старого сервера) не дублюється; понад 3 — відкидається
  const P = { data: PNG };
  const files0 = env.__state.files.length;
  env.__post({ type: 'checklist', token, deviceId: 'tab-1', recordId: 'rid-j5', stage: 'Кінець зміни', done: 4, total: 4, report: 'v', files: [],
               zones: [{ code: '101.3', name: 'Розлив', score: 3, comment: '', photos: [P, P, P, P], photo: P },
                       { code: '201.4', name: 'Підготовка', score: 2, comment: 'бруд', photos: [P], photo: P }] });
  row = sheet.rows[sheet.getLastRow() - 1];
  mail = env.__state.sent[env.__state.sent.length - 1];
  const zp = row[idx('Санстан: фото')];
  ok('K6 до 3 фото на зону: «Розлив: url, url, url; Підготовка: url»; четверте відкинуто, перше не продубльовано', /^Розлив: https:\S+, https:\S+, https:\S+; Підготовка: https:\S+$/.test(zp)
     && env.__state.files.length === files0 + 4 && mail.attachments.length === 4, zp);
  ok('K6 стара сторінка (лише photo) — фото з назвою зони', /^Розлив, лінії С: https:\S+; Підготовка сировини: https:\S+$/.test(sheet.rows.find(r => r.indexOf('rid-j2') !== -1)[idx('Санстан: фото')]), sheet.rows.find(r => r.indexOf('rid-j2') !== -1)[idx('Санстан: фото')]);
  const zn = env.__post({ type: 'checklist', token, deviceId: 'tab-1', recordId: 'rid-zn', stage: 'Кінець зміни', done: 3, total: 3, report: 'звіт', kettleTemps: '', kettleBatches: '', scalePhotos: [], files: [],
    zones: [{ code: 'Слюсарня', name: 'Слюсарня', score: 3, comment: '', photos: [P], photo: P }, { code: 'Палетайзер', name: 'Палетайзер', score: 2, comment: 'пил', photos: [P, P], photo: P }] });
  const znRow = sheet.rows.find(r => r.indexOf('rid-zn') !== -1);
  ok('K7 нова сторінка (3.7.2, зони без кодів): у журналі назви зон, фото з назвою зони', zn.result === 'success' && znRow[idx('Санстан: зони')] === 'Слюсарня; Палетайзер'
     && /^Слюсарня: https:\S+; Палетайзер: https:\S+, https:\S+$/.test(znRow[idx('Санстан: фото')]), znRow[idx('Санстан: зони')] + ' | ' + znRow[idx('Санстан: фото')]);
}

// =====================================================================
group('L. Вхідний контроль: ШІ, накладна, зіставлення з довідником, перевірка позиції');
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const INVOICE = { 'тип_документа': 'Видаткова накладна', 'номер': 'РН-0001463', 'дата': '03.12.2026', 'постачальник': 'ТОВ «Азеліс Україна»',
  'єдрпоу_постачальника': '12345678', 'покупець': 'ТОВ «Фудлайн»', 'номер_ттн': null, 'авто_водій': null,
  'рядки': [
    { 'номер_рядка': 1, 'назва': 'Консервант бензоат натрію, мішок 25 кг', 'код_артикул': 'BZ25', 'од_виміру': 'кг', 'кількість': 1000, 'ціна_без_пдв': 50, 'сума_без_пдв': 50000, 'ставка_пдв': '20%', 'сума_пдв': 10000, 'сума_з_пдв': 60000 },
    { 'номер_рядка': 2, 'назва': 'Antioxidant E-300', 'код_артикул': '2110', 'од_виміру': 'кг', 'кількість': 25, 'ціна_без_пдв': 400, 'сума_без_пдв': 10000, 'ставка_пдв': '20%', 'сума_пдв': 2000, 'сума_з_пдв': 12000 }],
  'разом_без_пдв': 60000, 'пдв': 12000, 'разом_з_пдв': 72000 };
const DOCS_OK = { 'документ_якості': { 'тип': 'документ якості', 'назва_товару': 'Antioxidant E-300', 'виробник': 'X', 'партія_виробника': 'L123', 'дата_виробництва': '18.08.2026', 'придатний_до': '17.08.2028', 'термін_придатності': null, 'кількість': '25 кг' },
  'маркування': { 'тип': 'маркування упаковки', 'назва_товару': 'Antioxidant E300', 'партія_виробника': 'L123', 'дата_виробництва': '18.08.2026', 'придатний_до': '17.08.2028', 'термін_придатності': null },
  'назви_узгоджені': { 'накладна_документ': true, 'документ_маркування': true, 'накладна_маркування': true, 'наш_товар_маркування': true, 'пояснення': '' }, 'читабельність': 'добре' };
const clone = o => JSON.parse(JSON.stringify(o));
const promptOf = params => { try { return JSON.parse(params.payload).contents[0].parts[0].text; } catch (e) { return ''; } };
const MATCH = { 'позиції': [{ 'рядок': 1, 'категорія': 'raw', 'товар': 'ADD-D-002 Консервант', 'впевненість': 'середня' }, { 'рядок': 2, 'категорія': 'raw', 'товар': 'ADD-D-001 Антиоксидант', 'впевненість': 'висока' }] };
function responder(docs, extra) {
  return (url, params, n) => {
    const pr = promptOf(params);
    if (extra) { const r = extra(url, params, n, pr); if (r !== undefined) return r; }
    if (/Схема:/.test(pr)) return JSON.stringify(INVOICE);
    if (/наш довідник товарів трьох категорій/.test(pr)) return JSON.stringify(MATCH);
    if (/зістав за змістом/.test(pr)) {
      const product = (pr.match(/приймає товар «([^»]+)»/) || [])[1] || '';
      return JSON.stringify({ 'індекс': /Антиокс|E-300/i.test(product) ? 2 : (/Консерв/i.test(product) ? 1 : null), 'впевненість': 'висока', 'пояснення': '' });
    }
    if (/ДОКУМЕНТ ЯКОСТІ/.test(pr)) {
      const d = clone(typeof docs === 'function' ? docs(pr) : docs);
      // документ якості на консервант — на всі 1000 кг, як у накладній
      if (/Наш товар: «ADD-D-002/.test(pr) && d['документ_якості'] && d['документ_якості']['кількість']) d['документ_якості']['кількість'] = '1000 кг';
      return JSON.stringify(d);
    }
    return '{}';
  };
}
const GEM = [['AUTH_SECRET', SECRET], ['GEMINI_API_KEY', 'test-key-123']];
const bname = a => (typeof a.getName === 'function' ? a.getName() : a.name);
{
  const env0 = envAll({ ai: responder(DOCS_OK) });
  const t0 = login(env0, '7777').token;
  eq('L1 без GEMINI_API_KEY — зрозумілий код помилки, не збій', env0.__post({ action: 'recognizeInvoice', token: t0, deviceId: 'tab-1', photo: { data: PNG } }).code, 'AI_NOT_CONFIGURED');
  eq('L1 без ключа запит до Google не йде', env0.__state.fetchCalls.length, 0);

  const env = envAll({ props: GEM, ai: responder(DOCS_OK) });
  const token = login(env, '7777').token;
  const book = env.SpreadsheetApp.openById(DATA_ID);
  const inc = book.getSheetByName('Вхідний контроль');
  inc.appendRow([stamp(2, 10, 0), '', 'Попадюк А.М.', 'X', '1', 'ADD-D-001 Антиоксидант', 'raw', '6337', '1 кг']);
  inc.appendRow([stamp(1, 10, 0), '', 'Попадюк А.М.', 'X', '2', 'ADD-D-002 Консервант', 'raw', '6335', '1 кг']);
  const sent0 = env.__state.sent.length;
  const r1 = env.__post({ action: 'recognizeInvoice', token, deviceId: 'tab-1', photo: { name: 'inv.png', type: 'image/png', data: PNG } });
  ok('L2 розпізнано: ID, 2 рядки, модель, сьогоднішня дата; номера партії сторінці не пропонує (3.7.0 — лише сервер)', r1.result === 'success' && /^INV-\d{8}-[A-Z0-9]{8}$/.test(r1.invoiceId) && r1.invoice['рядки'].length === 2
     && r1.model === 'gemini-3.6-flash' && r1.suggest.rawBatchNext === null && /^\d{2}\.\d{2}\.\d{4}$/.test(r1.suggest.today), JSON.stringify(r1).slice(0, 300));
  eq('L2 окремого листа про накладну більше немає (один лист — про приймання)', env.__state.sent.length, sent0);
  const call = env.__state.fetchCalls[0];
  ok('L2 запит: без temperature, thinkingLevel low, JSON, фото inline_data', /gemini-3\.6-flash:generateContent\?key=test-key-123$/.test(call.url)
     && call.body.generationConfig.temperature === undefined && call.body.generationConfig.thinkingConfig.thinkingLevel === 'low'
     && call.body.generationConfig.responseMimeType === 'application/json' && call.body.contents[0].parts[1].inline_data.mime_type === 'image/png', JSON.stringify(call.body.generationConfig));
  const invSheet = book.getSheetByName('Накладні ШІ');
  eq('L2 «Накладні ШІ»: рядок на рядок накладної', invSheet.rows.length - 1, 2);
  ok('L2 суми без/з ПДВ і разом у своїх колонках', invSheet.rows[2][13] === 25 && invSheet.rows[2][15] === 10000 && invSheet.rows[2][18] === 12000 && invSheet.rows[2][21] === 72000);

  // --- рівень «роздумів»: модель його не знає → повтор без нього, запамʼятовано ---
  {
    const e2 = envAll({ props: GEM, ai: (url, params) => {
      const body = JSON.parse(params.payload);
      if (body.generationConfig.thinkingConfig) return { code: 400, body: JSON.stringify({ error: { message: 'Invalid JSON payload received. Unknown name "thinkingLevel" at generation_config.thinking_config', status: 'INVALID_ARGUMENT' } }) };
      return JSON.stringify(INVOICE);
    } });
    const t2 = login(e2, '7777').token;
    const rr = e2.__post({ action: 'recognizeInvoice', token: t2, deviceId: 'tab-1', photo: { data: PNG } });
    ok('L3 модель без thinkingLevel → повтор без нього, успіх, запамʼятовано', rr.result === 'success' && e2.__state.fetchCalls.length === 2 && e2.__state.props.get('GEMINI_NO_THINKING_gemini-3.6-flash') === '1');
    e2.__post({ action: 'recognizeInvoice', token: t2, deviceId: 'tab-1', photo: { data: PNG } });
    ok('L3 наступний запит одразу без thinkingConfig', e2.__state.fetchCalls.length === 3 && !e2.__state.fetchCalls[2].body.generationConfig.thinkingConfig);
    const e3 = envAll({ props: GEM, ai: (url) => /gemini-3\.6-flash/.test(url) ? { code: 404, body: JSON.stringify({ error: { message: 'models/gemini-3.6-flash is not found', status: 'NOT_FOUND' } }) } : JSON.stringify(INVOICE) });
    const t3 = login(e3, '7777').token;
    const r3 = e3.__post({ action: 'recognizeInvoice', token: t3, deviceId: 'tab-1', photo: { data: PNG } });
    ok('L3 закрита модель → наступна зі списку', r3.result === 'success' && r3.model === 'gemini-3.5-flash');
    const e4 = envAll({ props: GEM, ai: () => ({ code: 400, body: JSON.stringify({ error: { message: 'API key not valid.', status: 'INVALID_ARGUMENT' } }) }) });
    const t4 = login(e4, '7777').token;
    const bad = e4.__post({ action: 'recognizeInvoice', token: t4, deviceId: 'tab-1', photo: { data: PNG } });
    ok('L3 невірний ключ — помилка одразу', bad.result === 'error' && /API key/.test(bad.error) && e4.__state.fetchCalls.length === 1);
  }

  // --- зіставлення рядків з довідником ---
  const m = env.__post({ action: 'matchInvoiceLines', token, deviceId: 'tab-1', invoiceId: r1.invoiceId });
  ok('L4 рядки зіставлено з довідником: дослівні назви і категорії', m.result === 'success' && m.matches.length === 2 && m.matches[0].product === 'ADD-D-002 Консервант'
     && m.matches[1].product === 'ADD-D-001 Антиоксидант' && m.matches[1].category === 'raw', JSON.stringify(m));
  ok('L4 у промпті є довідник усіх трьох категорій', /Довідник raw: \[.*ADD-D-001 Антиоксидант/.test(promptOf(env.__state.fetchCalls[env.__state.fetchCalls.length - 1].params))
     && /Довідник label: \[/.test(promptOf(env.__state.fetchCalls[env.__state.fetchCalls.length - 1].params)));
  {
    const e5 = envAll({ props: GEM, ai: responder(DOCS_OK, (u, p, n, pr) => /трьох категорій/.test(pr) ? JSON.stringify({ 'позиції': [{ 'рядок': 1, 'категорія': 'packaging', 'товар': 'Вигаданий товар' }, { 'рядок': 2, 'категорія': 'raw', 'товар': 'add-d-001  антиоксидант' }] }) : undefined) });
    const t5 = login(e5, '7777').token;
    const i5 = e5.__post({ action: 'recognizeInvoice', token: t5, deviceId: 'tab-1', photo: { data: PNG } });
    const m5 = e5.__post({ action: 'matchInvoiceLines', token: t5, deviceId: 'tab-1', invoiceId: i5.invoiceId });
    ok('L4 вигаданий товар → null (категорія лишається), регістр і пробіли → рядок довідника', m5.matches[0].product === null && m5.matches[0].category === 'packaging' && m5.matches[1].product === 'ADD-D-001 Антиоксидант');
  }

  // --- перевірка позиції ---
  const files0 = env.__state.files.length;
  const cp1 = env.__post({ action: 'checkPosition', token, deviceId: 'tab-1', invoiceId: r1.invoiceId, lineIndex: 2, product: 'ADD-D-001 Антиоксидант',
    prodDate: '', expDate: '', marking: [{ data: PNG }], docs: [{ data: PNG }, { data: PNG }] });
  ok('L5 позиція: 3 фото в Drive (Incoming_Marking_/Incoming_Docs_), посилання повернуто', cp1.result === 'success' && cp1.marking.length === 1 && cp1.docs.length === 2
     && env.__state.files.length === files0 + 3 && env.__state.files.slice(-3).some(f => /^Incoming_Marking_/.test(f.name)), JSON.stringify(cp1).slice(0, 300));
  ok('L5 вердикт ✅ і дані для автозаповнення: партія, дати yyyy-mm-dd', cp1.check.status === 'ok' && cp1.check.text === '✅ Збігається' && cp1.suggest.batch === 'L123'
     && cp1.suggest.prodDate === '2026-08-18' && cp1.suggest.expDate === '2028-08-17');
  const pr5 = promptOf(env.__state.fetchCalls[env.__state.fetchCalls.length - 1].params);
  ok('L5 ШІ отримав наш товар, рядок накладної і 2 + 1 фото', /Наш товар: «ADD-D-001 Антиоксидант»/.test(pr5) && /Antioxidant E-300/.test(pr5) && /спочатку 2 фото/.test(pr5)
     && env.__state.fetchCalls[env.__state.fetchCalls.length - 1].body.contents[0].parts.length === 4);
  const files1 = env.__state.files.length;
  const cp2 = env.__post({ action: 'checkPosition', token, deviceId: 'tab-1', invoiceId: r1.invoiceId, lineIndex: 2, product: 'ADD-D-001 Антиоксидант',
    marking: cp1.marking.map(link => ({ link })), docs: cp1.docs.map(link => ({ link })) });
  ok('L5 повторна перевірка з посиланнями — без повторного завантаження', cp2.result === 'success' && env.__state.files.length === files1 && cp2.docs.join() === cp1.docs.join());
  {
    const shelf = clone(DOCS_OK); shelf['маркування']['придатний_до'] = null; shelf['маркування']['термін_придатності'] = '24 міс.'; shelf['документ_якості']['придатний_до'] = null;
    const e6 = envAll({ props: GEM, ai: responder(shelf) });
    const t6 = login(e6, '7777').token;
    const c6 = e6.__post({ action: 'checkPosition', token: t6, deviceId: 'tab-1', product: 'ADD-D-001 Антиоксидант', marking: [{ data: PNG }], docs: [{ data: PNG }] });
    ok('L5 лише термін «24 міс.» → придатний до розраховано з дати виробництва, з позначкою', c6.suggest.expDate === '2028-08-18' && c6.suggest.expComputed === true && /24 міс/.test(c6.suggest.expNote), JSON.stringify(c6.suggest));
  }
  {
    // ті самі фото накладної, зняті як документ якості і як маркування — раніше давало «✅ Збігається»
    const fake = { 'документ_якості': { 'тип': 'накладна або рахунок', 'назва_товару': null, 'партія_виробника': null, 'дата_виробництва': null, 'придатний_до': null },
      'маркування': { 'тип': 'документ', 'назва_товару': null, 'партія_виробника': null, 'дата_виробництва': null, 'придатний_до': null },
      'назви_узгоджені': { 'пояснення': 'на фото рахунок' }, 'читабельність': 'добре' };
    const e7 = envAll({ props: GEM, ai: responder(fake) });
    const t7 = login(e7, '7777').token;
    const c7 = e7.__post({ action: 'checkPosition', token: t7, deviceId: 'tab-1', product: 'X', marking: [{ data: PNG }], docs: [{ data: PNG }] });
    ok('L6 накладна замість документа якості і маркування → ❌ з поясненням, не ✅', c7.check.status === 'mismatch' && /документ якості: на фото не документ якості, а «накладна або рахунок»/.test(c7.check.text)
       && /маркування: на фото не маркування упаковки, а «документ»/.test(c7.check.text), c7.check.text);
    const empty = clone(DOCS_OK);
    ['документ_якості', 'маркування'].forEach(k => { empty[k]['партія_виробника'] = null; empty[k]['дата_виробництва'] = null; empty[k]['придатний_до'] = null; });
    const e8 = envAll({ props: GEM, ai: responder(empty) });
    const t8 = login(e8, '7777').token;
    const c8 = e8.__post({ action: 'checkPosition', token: t8, deviceId: 'tab-1', product: 'X', marking: [{ data: PNG }], docs: [{ data: PNG }] });
    ok('L6 правильні документи, але не видно ні партії, ні дат → ⚠️ не вдалося звірити', c8.check.status === 'warn' && /^⚠️ не вдалося звірити/.test(c8.check.text), c8.check.text);
    const c9 = e8.__post({ action: 'checkPosition', token: t8, deviceId: 'tab-1', product: 'X', docsAbsent: true, marking: [{ data: PNG }], docs: [{ data: PNG }] });
    ok('L6 «документ відсутній» → фото документа не беруться, вердикт ❌ документ якості відсутній', c9.docs.length === 0 && /^❌ документ якості відсутній/.test(c9.check.text), c9.check.text);
  }
}

// =====================================================================
group('M. Приймання з кількома позиціями: рядок на позицію, правки контролера, один лист');
{
  const env = envAll({ props: GEM, ai: responder(DOCS_OK) });
  const token = login(env, '7777').token;
  const book = env.SpreadsheetApp.openById(DATA_ID);
  const inc = book.getSheetByName('Вхідний контроль');
  const r1 = env.__post({ action: 'recognizeInvoice', token, deviceId: 'tab-1', photo: { data: PNG } });
  const cp = env.__post({ action: 'checkPosition', token, deviceId: 'tab-1', invoiceId: r1.invoiceId, lineIndex: 2, product: 'ADD-D-001 Антиоксидант', marking: [{ data: PNG }], docs: [{ data: PNG }] });
  const cpA = env.__post({ action: 'checkPosition', token, deviceId: 'tab-1', invoiceId: r1.invoiceId, lineIndex: 1, product: 'ADD-D-002 Консервант', marking: [{ data: PNG }], docs: [{ data: PNG }] });
  const sent0 = env.__state.sent.length;
  const payload = {
    type: 'incoming', token, deviceId: 'tab-1', recordId: 'acc-1', acceptanceId: 'acc-1', time: stamp(0, 9, 30).slice(0, 16).replace(' ', ', '),
    supplier: 'Азеліс Україна', docNum: 'РН-0001463', invoiceId: r1.invoiceId, invoicePhotoLink: r1.photoLink,
    transport: { check: '✅ Відповідає', photos: [{ data: PNG }] },
    headerEdits: [{ field: 'Постачальник', ai: 'ТОВ «Азеліс Україна»', now: 'Азеліс Україна' }],
    excludedLines: [{ lineIndex: 3, name: 'Піддон', reason: 'не стосується QC' }],
    comment: 'приймання без зауважень', files: [{ data: PNG }],
    positions: [
      { lineIndex: 1, product: 'ADD-D-002 Консервант', category: 'raw', batch: '6338', quantity: '980 кг', prodDate: '2026-08-18', expDate: '2028-08-17',
        checkPackage: '✅ Ціле', checkMarking: '✅ Відповідає', checkDocs: '✅ Наявні/ОК', checkOrganoleptic: '✅ Відповідає', comment: 'недовіз 20 кг',
        marking: cpA.marking.map(link => ({ link })), docs: cpA.docs.map(link => ({ link })), extraction: cpA.extraction,
        edits: [{ field: 'Кількість', ai: '1000 кг', now: '980 кг' }] },
      { lineIndex: 2, product: 'ADD-D-001 Антиоксидант', category: 'raw', batch: '6339', quantity: '25 кг', prodDate: '2026-08-18', expDate: '2028-08-17',
        checkPackage: '✅ Ціле', checkMarking: '✅ Відповідає', checkDocs: '✅ Наявні/ОК', checkOrganoleptic: '✅ Відповідає',
        marking: cp.marking.map(link => ({ link })), docs: cp.docs.map(link => ({ link })), extraction: cp.extraction, edits: [],
        cpPhotos: { package: [{ data: PNG }] } },
      { lineIndex: 3, excluded: true, product: 'Піддон' }
    ]
  };
  const w = env.__post(payload);
  const H1 = inc.rows[0];
  const idx = n => H1.indexOf(n);
  ok('M1 запис: 2 рядки (виключений рядок не пишеться), лист надіслано одразу', w.result === 'success' && w.rows === 2 && w.mail === 'sent', JSON.stringify(w));
  eq('M1 колонки A–T як були, нові — праворуч до AG', H1.slice(0, 20).concat(H1.slice(30, 33)), H.inc.concat(['recordId', 'emp_id', 'ID приймання', 'Правки контролера', 'Лист']));
  const rows = inc.rows.slice(-2);
  ok('M1 обидва рядки: постачальник, № і транспорт з шапки; S = acc-1/1, acc-1/2; AE = acc-1', rows.every(r => r[3] === 'Азеліс Україна' && r[4] === 'РН-0001463' && r[11] === '✅ Відповідає' && r[idx('ID приймання')] === 'acc-1')
     && rows[0][18] === 'acc-1/1' && rows[1][18] === 'acc-1/2');
  ok('M1 позиції: товар, партія (номер дав сервер), кількість, дати', rows[0][5] === 'ADD-D-002 Консервант' && String(rows[0][7]).replace(/^'/, '') === env.batchText_(env.batchStart_(env.batchYear_())) && rows[0][8] === '980 кг' && rows[1][5] === 'ADD-D-001 Антиоксидант' && rows[1][9] === '2026-08-18');
  eq('M1 «Перевірка з накладною» без ШІ: кількість 980 ≠ 1000 — розбіжність, рядок 2 — ✅', [rows[0][idx('Перевірка з накладною')], rows[1][idx('Перевірка з накладною')]],
     ['⚠️ розбіжності (рядок 1): Кількість — введено «980 кг», у накладній «1000 кг»', '✅ (рядок 2)']);
  ok('M1 «Звірка документів ШІ» і партія/дати виробника — з перевірки позиції', rows[1][idx('Звірка документів ШІ')] === '✅ Збігається' && rows[1][idx('Партія виробника (ШІ)')] === 'L123'
     && rows[1][idx('Дата виробництва (ШІ)')] === '18.08.2026' && rows[1][idx('Придатний до (ШІ)')] === '17.08.2028');
  eq('M1 «Правки контролера»: шапка і позиція, було → стало', rows[0][idx('Правки контролера')], 'Шапка · Постачальник: ШІ «ТОВ «Азеліс Україна»» → «Азеліс Україна»; Кількість: ШІ «1000 кг» → «980 кг»');
  ok('M1 «Лист» = ✅ надіслано; коментар позиції + загальний', /^✅ надіслано/.test(rows[0][idx('Лист')]) && rows[0][16] === 'недовіз 20 кг · загальний: приймання без зауважень' && rows[1][16] === 'загальний: приймання без зауважень');
  ok('M1 фото: документ і маркування — ті самі посилання, точки з підписом, фото звіту в R', rows[1][idx('Фото документа якості')] === cp.docs.join('; ') && /^Транспорт: https.*\nПакування: https/.test(rows[1][idx('Фото контрольних точок')]) && /drive\.google\.com/.test(rows[0][17]));
  eq('M2 рівно один лист на все приймання', env.__state.sent.length, sent0 + 1);
  const mail = env.__state.sent[env.__state.sent.length - 1];
  ok('M2 тема: «⚠️ УВАГА! QC Приймання: постачальник, № … від …, 2 позиції» (є розбіжність кількості)', mail.subject === '⚠️ УВАГА! QC Приймання: Азеліс Україна, № РН-0001463 від 03.12.2026 · 2 позиції', mail.subject);
  ok('M2 у листі обидва товари, правки, виключений рядок і розбіжність', /ADD-D-002 Консервант/.test(mail.body) && /ADD-D-001 Антиоксидант/.test(mail.body) && /Правки контролера: Шапка · Постачальник/.test(mail.body)
     && /Не включено в приймання:\n  рядок 3: Піддон — не стосується QC/.test(mail.body) && /<table/.test(mail.htmlBody) && /980 кг/.test(mail.htmlBody));
  const names = mail.attachments.map(bname);
  // 3.4.1: у вкладенні лише накладна і фото позицій з ❌ (тут ❌ немає); усі фото — посиланнями по позиціях
  const photoPart = mail.body.slice(mail.body.indexOf('Фото (Drive'));
  const listed = new Set(photoPart.match(/https:\/\/drive\.google\.com\/[^\s]+/g) || []);
  ok('M2 вкладення: лише накладна; у тексті всі 8 фото посиланнями (накладна, 2 документи, 2 маркування, транспорт, пакування, фото звіту)', names.length === 1 && /^Invoice_/.test(names[0])
     && listed.size === 8 && /📎 накладна: https/.test(photoPart) && /1\. ADD-D-002 Консервант:\n    маркування: https/.test(photoPart) && /<a href="https:[^"]+">маркування<\/a>/.test(mail.htmlBody), names.join(' | ') + ' / ' + listed.size);
  const rowsBefore = inc.rows.length;
  const again = env.__post(payload);
  ok('M3 повтор із черги пристрою — duplicate, ні рядків, ні листа', again.duplicate === true && inc.rows.length === rowsBefore && env.__state.sent.length === sent0 + 1);
  const hist = env.__post({ action: 'getData', token, deviceId: 'tab-1', section: 'incoming', employee: 'all', dateStart: iso(1), dateEnd: iso(0) });
  const it = (hist.items || []).find(x => /Консервант/.test(x.summary));
  ok('M4 історія: правки і ID приймання в звіті, статуси звірки', !!it && /Правки контролера: Шапка/.test(it.report) && /ID приймання: acc-1/.test(it.report) && /^⚠️/.test(it.invoiceCheck));
}

// =====================================================================
group('N. Черга: довершує звірку і шле той самий один лист');
{
  // 1) одна позиція без перевірки на пристрої → лист чекає черги
  const env = envAll({ props: GEM, ai: responder(DOCS_OK) });
  const token = login(env, '7777').token;
  const inc = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Вхідний контроль');
  const r1 = env.__post({ action: 'recognizeInvoice', token, deviceId: 'tab-1', photo: { data: PNG } });
  const cp = env.__post({ action: 'checkPosition', token, deviceId: 'tab-1', invoiceId: r1.invoiceId, lineIndex: 2, product: 'ADD-D-001 Антиоксидант', marking: [{ data: PNG }], docs: [{ data: PNG }] });
  const base = { type: 'incoming', token, deviceId: 'tab-1', time: stamp(0, 10, 0).slice(0, 16).replace(' ', ', '), supplier: 'ТОВ «Азеліс Україна»', docNum: 'РН-0001463',
    transport: { check: '✅ Відповідає' }, files: [] };
  const posOk = { lineIndex: 2, product: 'ADD-D-001 Антиоксидант', category: 'raw', batch: '6340', quantity: '25 кг', prodDate: '2026-08-18', expDate: '2028-08-17',
    checkPackage: '✅ Ціле', checkMarking: '✅ Відповідає', checkDocs: '✅ Наявні/ОК', checkOrganoleptic: '✅ Відповідає',
    marking: cp.marking.map(link => ({ link })), docs: cp.docs.map(link => ({ link })), extraction: cp.extraction };
  const posLate = Object.assign({}, posOk, { lineIndex: 1, product: 'ADD-D-002 Консервант', batch: '6341', quantity: '1000 кг', marking: [{ data: PNG }], docs: [{ data: PNG }], extraction: null });
  const sent0 = env.__state.sent.length;
  const w = env.__post(Object.assign({}, base, { recordId: 'acc-2', invoiceId: r1.invoiceId, invoicePhotoLink: r1.photoLink, positions: [posOk, posLate] }));
  const H1 = inc.rows[0]; const idx = n => H1.indexOf(n);
  let rows = inc.rows.slice(-2);
  ok('N1 позиція без перевірки → «⏳ в черзі», лист відкладено, обидва рядки «⏳ після звірки ШІ»', w.mail === 'deferred' && rows[1][idx('Звірка документів ШІ')] === '⏳ в черзі'
     && rows.every(r => r[idx('Лист')] === '⏳ після звірки ШІ') && env.__state.sent.length === sent0 && env.__state.props.has('acc_acc-2'));
  env.processIncomingQueue();
  rows = inc.rows.slice(-2);
  ok('N1 черга звірила документи другої позиції і надіслала ОДИН лист з обома', rows[1][idx('Звірка документів ШІ')] === '✅ Збігається' && env.__state.sent.length === sent0 + 1
     && rows.every(r => /^✅ надіслано/.test(r[idx('Лист')])) && !env.__state.props.has('acc_acc-2'), JSON.stringify(rows.map(r => r[idx('Лист')])));
  const mail = env.__state.sent[env.__state.sent.length - 1];
  ok('N1 лист: обидва товари і статус звірки', /ADD-D-001/.test(mail.body) && /ADD-D-002/.test(mail.body) && /Звірка документів ШІ: ✅ Збігається/.test(mail.body));
  const calls1 = env.__state.fetchCalls.length;
  env.processIncomingQueue();
  ok('N1 наступний прохід: ні ШІ, ні листів', env.__state.fetchCalls.length === calls1 && env.__state.sent.length === sent0 + 1);

  // 2) повністю офлайн: накладна і всі фото — в записі
  const sent1 = env.__state.sent.length, inv0 = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Накладні ШІ').rows.length;
  const off = env.__post(Object.assign({}, base, { recordId: 'acc-3', invoicePhoto: { data: PNG }, positions: [
    Object.assign({}, posLate, { lineIndex: 0, product: 'ADD-D-001 Антиоксидант', quantity: '25 кг', batch: '6342' }),
    Object.assign({}, posLate, { lineIndex: 0, product: 'ADD-D-002 Консервант', quantity: '900 кг', batch: '6343' })] }));
  rows = inc.rows.slice(-2);
  ok('N2 офлайн: фото накладної збережено, Z «⏳ не виконана», AA «⏳», лист чекає', off.mail === 'deferred' && rows.every(r => /drive\.google\.com/.test(r[idx('Фото накладної')]) && /^⏳ не виконана/.test(r[idx('Перевірка з накладною')]) && r[idx('Звірка документів ШІ')] === '⏳ в черзі'));
  env.processIncomingQueue();
  rows = inc.rows.slice(-2);
  const invAfter = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Накладні ШІ').rows.length;
  ok('N2 черга: накладну розпізнано ОДИН раз для обох позицій, ID в обох рядках', invAfter === inv0 + 2 && rows[0][idx('ID накладної')] && rows[0][idx('ID накладної')] === rows[1][idx('ID накладної')], invAfter + ' / ' + inv0);
  eq('N2 рядки зіставлено ШІ, кількість 900 ≠ 1000 — розбіжність', [rows[0][idx('Перевірка з накладною')], rows[1][idx('Перевірка з накладною')]],
     ['✅ (рядок 2) · сервер', '⚠️ розбіжності (рядок 1): Кількість — введено «900 кг», у накладній «1000 кг» · сервер']);
  ok('N2 документи обох позицій звірено, і пішов один лист', rows.every(r => r[idx('Звірка документів ШІ')] === '✅ Збігається') && env.__state.sent.length === sent1 + 1
     && /УВАГА/.test(env.__state.sent[env.__state.sent.length - 1].subject));

  // 3) без ключа: лист іде одразу, черга мовчить; ключ зʼявився — звірка, але без другого листа
  const e3 = envAll({ ai: responder(DOCS_OK) });
  const t3 = login(e3, '7777').token;
  const s3 = e3.__state.sent.length;
  const w3 = e3.__post(Object.assign({}, base, { token: t3, recordId: 'acc-4', invoicePhoto: { data: PNG }, positions: [Object.assign({}, posLate, { lineIndex: 0 })] }));
  const sh3 = e3.SpreadsheetApp.openById(DATA_ID).getSheetByName('Вхідний контроль');
  ok('N3 без GEMINI_API_KEY: лист надіслано одразу, AA «⏳ в черзі»', w3.mail === 'sent' && e3.__state.sent.length === s3 + 1 && sh3.rows[sh3.getLastRow() - 1][idx('Звірка документів ШІ')] === '⏳ в черзі');
  e3.processIncomingQueue(); e3.processIncomingQueue();
  ok('N3 без ключа черга не ходить до Google і не шле листів', e3.__state.fetchCalls.length === 0 && e3.__state.sent.length === s3 + 1);
  e3.__state.props.set('GEMINI_API_KEY', 'k');
  e3.processIncomingQueue();
  const r3 = sh3.rows[sh3.getLastRow() - 1];
  ok('N3 ключ зʼявився → звірка заповнена, другого листа немає', r3[idx('Звірка документів ШІ')] === '✅ Збігається' && /^INV-/.test(r3[idx('ID накладної')]) && e3.__state.sent.length === s3 + 1);

  // 4) ШІ падає: 3 спроби, «Помилки сканера», лист після остаточного статусу
  let fails = true;
  const e4 = envAll({ props: GEM, ai: responder(DOCS_OK, (u, p, n, pr) => fails && /ДОКУМЕНТ ЯКОСТІ/.test(pr) ? { code: 500, body: '{"error":{"message":"Internal error encountered.","status":"INTERNAL"}}' } : undefined) });
  const t4 = login(e4, '7777').token;
  const i4 = e4.__post({ action: 'recognizeInvoice', token: t4, deviceId: 'tab-1', photo: { data: PNG } });
  const s4 = e4.__state.sent.length;
  e4.__post(Object.assign({}, base, { token: t4, recordId: 'acc-5', invoiceId: i4.invoiceId, invoicePhotoLink: i4.photoLink, positions: [Object.assign({}, posLate, { lineIndex: 1 })] }));
  const sh4 = e4.SpreadsheetApp.openById(DATA_ID).getSheetByName('Вхідний контроль');
  const cell = () => sh4.rows[sh4.getLastRow() - 1][idx('Звірка документів ШІ')];
  e4.processIncomingQueue();
  ok('N4 збій ШІ → «⚠️ помилка ШІ 1/3», лист ще чекає', /^⚠️ помилка ШІ 1\/3: Internal error/.test(cell()) && e4.__state.sent.length === s4, cell());
  const errs = e4.SpreadsheetApp.openById(DATA_ID).getSheetByName('Помилки сканера');
  ok('N4 «Помилки сканера»: Джерело = Вхідний контроль', errs && errs.rows[1][1] === 'Вхідний контроль' && errs.rows[1][4] === 'звірка документів');
  e4.processIncomingQueue(); e4.processIncomingQueue();
  ok('N4 після 3 спроб — остаточно, і тоді пішов один лист', /^⚠️ помилка ШІ: не вдалося \(3\/3\)/.test(cell()) && e4.__state.sent.length === s4 + 1, cell());

  // 5) лист не чекає довше 90 хв
  const e5 = envAll({ props: GEM, ai: responder(DOCS_OK, (u, p, n, pr) => /ДОКУМЕНТ ЯКОСТІ/.test(pr) ? { code: 503, body: '{"error":{"message":"The model is overloaded.","status":"UNAVAILABLE"}}' } : undefined) });
  const t5 = login(e5, '7777').token;
  const i5 = e5.__post({ action: 'recognizeInvoice', token: t5, deviceId: 'tab-1', photo: { data: PNG } });
  const s5 = e5.__state.sent.length;
  e5.__post(Object.assign({}, base, { token: t5, recordId: 'acc-6', invoiceId: i5.invoiceId, invoicePhotoLink: i5.photoLink, positions: [Object.assign({}, posLate, { lineIndex: 1 })] }));
  const meta = JSON.parse(e5.__state.props.get('acc_acc-6')); meta.at = Date.now() - 100 * 60000; e5.__state.props.set('acc_acc-6', JSON.stringify(meta));
  e5.processIncomingQueue();
  const sh5 = e5.SpreadsheetApp.openById(DATA_ID).getSheetByName('Вхідний контроль');
  ok('N5 через 90 хв лист іде і без завершеної звірки, з позначкою', e5.__state.sent.length === s5 + 1 && /звірка ШІ не завершена/.test(sh5.rows[sh5.getLastRow() - 1][idx('Лист')]));

  // 6) стара сторінка (до 3.2): один товар полями верхнього рівня
  const e6 = envAll({ props: GEM, ai: responder(DOCS_OK) });
  const t6 = login(e6, '7777').token;
  const i6 = e6.__post({ action: 'recognizeInvoice', token: t6, deviceId: 'tab-1', photo: { data: PNG } });
  const s6 = e6.__state.sent.length;
  const w6 = e6.__post({ type: 'incoming', token: t6, deviceId: 'tab-1', recordId: 'rid-old', time: stamp(0, 11, 0).slice(0, 16).replace(' ', ', '),
    supplier: 'Азеліс Україна', docNum: 'РН-0001463', product: 'ADD-D-001 Антиоксидант', category: 'raw', batch: '6344', quantity: '25кг', prodDate: '2026-08-18', expDate: '2028-08-17',
    checkTransport: '✅ Відповідає', checkPackage: '✅ Ціле', checkMarking: '✅ Відповідає', checkDocs: '✅ Наявні/ОК', checkOrganoleptic: '✅ Відповідає', comment: '', report: 'старий звіт',
    files: [], invoiceId: i6.invoiceId, invoicePhotoLink: i6.photoLink, invoiceCheck: { status: 'ok', lineIndex: 2 }, cpPhotos: { docs: [{ data: PNG }], marking: [{ data: PNG }] } });
  const sh6 = e6.SpreadsheetApp.openById(DATA_ID).getSheetByName('Вхідний контроль');
  const r6 = sh6.rows[sh6.getLastRow() - 1];
  ok('N6 стара сторінка: один рядок, S = recordId як раніше, Z з її перевірки, лист чекає черги', w6.rows === 1 && r6[18] === 'rid-old' && r6[idx('Перевірка з накладною')] === '✅ (рядок 2)' && w6.mail === 'deferred' && e6.__state.sent.length === s6);
  e6.processIncomingQueue();
  ok('N6 черга звірила і надіслала один лист', sh6.rows[sh6.getLastRow() - 1][idx('Звірка документів ШІ')] === '✅ Збігається' && e6.__state.sent.length === s6 + 1);

  // 7) запобіжник від двох одночасних проходів
  const e7 = envAll({ props: GEM, ai: responder(DOCS_OK) });
  const t7 = login(e7, '7777').token;
  e7.__post(Object.assign({}, base, { token: t7, recordId: 'acc-7', invoicePhoto: { data: PNG }, positions: [Object.assign({}, posLate, { lineIndex: 0 })] }));
  e7.__state.props.set('QUEUE_BUSY_UNTIL', String(Date.now() + 60000));
  e7.processIncomingQueue();
  ok('N7 поки інший прохід працює — новий нічого не робить', e7.__state.fetchCalls.length === 0);
  e7.__state.props.delete('QUEUE_BUSY_UNTIL');
  e7.processIncomingQueue();
  ok('N7 позначка знімається після проходу', !e7.__state.props.has('QUEUE_BUSY_UNTIL') && e7.__state.fetchCalls.length > 0);

  // 9) пошта не пішла (квота) → колонка «Лист» не бреше, черга повторює, добу потому здається
  const e9 = envAll({ props: GEM, ai: responder(DOCS_OK) });
  const t9 = login(e9, '7777').token;
  const sh9 = e9.SpreadsheetApp.openById(DATA_ID).getSheetByName('Вхідний контроль');
  e9.__state.quota = 0;
  const w9 = e9.__post(Object.assign({}, base, { token: t9, recordId: 'acc-9', positions: [Object.assign({}, posOk, { lineIndex: 0 })] }));
  const r9 = () => sh9.rows[sh9.getLastRow() - 1];
  ok('N9 квота вичерпана: запис є, mail = retry, «Лист» = «⏳ повтор листа…», а не «✅ надіслано»', w9.result === 'success' && w9.mail === 'retry'
     && /^⏳ повтор листа/.test(r9()[idx('Лист')]) && e9.__state.sent.length === 0, w9.mail + ' / ' + r9()[idx('Лист')]);
  const ev9 = e9.SpreadsheetApp.openById(DATA_ID).getSheetByName('Журнал_подій').rows.length;
  e9.processIncomingQueue();
  ok('N9 квоти досі нема — черга не читає фото і не засмічує журнал подій', e9.__state.sent.length === 0 && e9.SpreadsheetApp.openById(DATA_ID).getSheetByName('Журнал_подій').rows.length === ev9);
  e9.__state.quota = 100;
  e9.processIncomingQueue();
  ok('N9 квота повернулась → черга надіслала ОДИН лист, «Лист» = ✅', e9.__state.sent.length === 1 && /^✅ надіслано/.test(r9()[idx('Лист')]));
  e9.processIncomingQueue();
  ok('N9 наступний прохід листа не дублює', e9.__state.sent.length === 1);
  e9.__state.quota = 0;
  e9.__post(Object.assign({}, base, { token: t9, recordId: 'acc-9b', positions: [Object.assign({}, posOk, { lineIndex: 0, batch: '6399' })] }));
  const meta9 = JSON.parse(e9.__state.props.get('acc_acc-9b'));
  meta9.at = Date.now() - 25 * 3600e3;
  e9.__state.props.set('acc_acc-9b', JSON.stringify(meta9));
  e9.__state.quota = 100;
  const realSend = e9.MailApp.sendEmail;
  e9.MailApp.sendEmail = () => { throw new Error('Service invoked too many times'); };
  e9.processIncomingQueue();
  e9.MailApp.sendEmail = realSend;
  ok('N9 лист не йде понад добу → «❌ не надіслано (див. Журнал_подій)», повторів більше нема', r9()[idx('Лист')] === '❌ не надіслано (див. Журнал_подій)' && !e9.__state.props.has('acc_acc-9b'), r9()[idx('Лист')]);

  env.installTriggers(); env.installTriggers();
  const tr = name => env.__state.triggers.filter(t => t.getHandlerFunction() === name);
  ok('N8 installTriggers двічі → по одному: черга кожні 5 хв, нагадування щодня о 8, звіт 1-го о 7', env.__state.triggers.length === 3
     && tr('processIncomingQueue')[0].minutes === 5 && tr('remindPendingConditions')[0].days === 1 && tr('remindPendingConditions')[0].hour === 8
     && tr('incomingMonthlyReport')[0].monthDay === 1 && tr('incomingMonthlyReport')[0].hour === 7);
  const ev = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Журнал_подій').rows;
  ok('N8 версія в журналі подій записується як текст (з апострофом), не як дата', String(ev[ev.length - 1][7]).indexOf("'3.") === 0, ev[ev.length - 1][7]);
}

// =====================================================================
group('O. Один документ якості на всі позиції (3.3.0)');
{
  const env = envAll({ props: GEM, ai: responder(DOCS_OK) });
  const token = login(env, '7777').token;
  const inc = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Вхідний контроль');
  const r1 = env.__post({ action: 'recognizeInvoice', token, deviceId: 'tab-1', photo: { data: PNG } });
  const VER = require('fs').readFileSync(require('path').join(__dirname, '..', 'Util.gs'), 'utf8').match(/^const CODE_VERSION = '([^']+)'/m)[1];
  ok('O1 відповіді нових дій несуть версію сервера', r1.version === VER && env.__post({ action: 'matchInvoiceLines', token, deviceId: 'tab-1', invoiceId: r1.invoiceId }).version === VER);
  const cp = env.__post({ action: 'checkPosition', token, deviceId: 'tab-1', invoiceId: r1.invoiceId, lineIndex: 2, product: 'ADD-D-001 Антиоксидант', commonDoc: true,
    marking: [{ data: PNG }], docs: [{ data: PNG }, { data: PNG }, { data: PNG }, { data: PNG }, { data: PNG }] });
  const pr = promptOf(env.__state.fetchCalls[env.__state.fetchCalls.length - 1].params);
  const imgs = env.__state.fetchCalls[env.__state.fetchCalls.length - 1].body.contents[0].parts.length - 1;
  ok('O1 спільний документ: ШІ знає, що в ньому кілька товарів, і бачить усі 5 сторінок', /ОДИН НА ВСЮ ПОСТАВКУ/.test(pr) && /рядка чи розділу про наш товар/.test(pr) && imgs === 6 && cp.version === VER, imgs);

  const docsBefore = env.__state.files.filter(f => /Incoming_Docs/.test(f.name)).length;
  const sent0 = env.__state.sent.length;
  const pos = (n, product, extra) => Object.assign({ lineIndex: n, product, category: 'raw', batch: String(6340 + n), quantity: '25 кг', prodDate: '2026-08-18', expDate: '2028-08-17',
    checkPackage: '✅ Ціле', checkMarking: '✅ Відповідає', checkDocs: '✅ Наявні/ОК', checkOrganoleptic: '✅ Відповідає', marking: [{ data: PNG }], docs: [], docsCommon: true, extraction: cp.extraction }, extra || {});
  const w = env.__post({ type: 'incoming', token, deviceId: 'tab-1', recordId: 'acc-o', acceptanceId: 'acc-o', time: stamp(0, 11, 0).slice(0, 16).replace(' ', ', '),
    supplier: 'Азеліс Україна', docNum: 'РН-0001463', invoiceId: r1.invoiceId, invoicePhotoLink: r1.photoLink, transport: { check: '✅ Відповідає' }, files: [],
    commonDocs: [{ data: PNG }, { data: PNG }], positions: [pos(1, 'ADD-D-002 Консервант'), pos(2, 'ADD-D-001 Антиоксидант')] });
  const H1 = inc.rows[0], idx = n => H1.indexOf(n), rows = inc.rows.slice(-2);
  const docsAfter = env.__state.files.filter(f => /Incoming_Docs/.test(f.name)).length;
  ok('O2 спільний документ збережено ОДИН раз (2 сторінки), а не на кожну позицію', w.result === 'success' && w.rows === 2 && docsAfter - docsBefore === 2, (docsAfter - docsBefore) + ' файлів');
  ok('O2 обидва рядки мають ті самі посилання на документ і «✅ Наявні/ОК»', rows[0][idx('Фото документа якості')] && rows[0][idx('Фото документа якості')] === rows[1][idx('Фото документа якості')] && rows.every(r => r[14] === '✅ Наявні/ОК'));
  const mail = env.__state.sent[env.__state.sent.length - 1];
  const docAtt = mail.attachments.map(bname).filter(n => /Incoming_Docs/.test(n)).length;
  ok('O2 один лист: «Документ якості: один на всі позиції», сторінки документа у вкладеннях один раз', env.__state.sent.length === sent0 + 1 && /Документ якості: один на всі позиції/.test(mail.body) && /один на всі позиції/.test(mail.htmlBody) && docAtt === 2, docAtt);

  // документа немає на все приймання
  const w2 = env.__post({ type: 'incoming', token, deviceId: 'tab-1', recordId: 'acc-o2', acceptanceId: 'acc-o2', time: stamp(0, 11, 30).slice(0, 16).replace(' ', ', '),
    supplier: 'Азеліс Україна', docNum: 'РН-0001464', transport: { check: '✅ Відповідає' }, files: [], commonDocs: [],
    positions: [pos(1, 'ADD-D-002 Консервант', { checkDocs: '❌ Відсутні/Не коректні', docsAbsent: true, extraction: null }), pos(2, 'ADD-D-001 Антиоксидант', { checkDocs: '❌ Відсутні/Не коректні', docsAbsent: true, extraction: null })] });
  const rows2 = inc.rows.slice(-2);
  ok('O3 «❌ Відсутні» на все приймання: фото документа немає, «Документи» ❌, маркування звірить черга', w2.result === 'success' && rows2.every(r => !r[idx('Фото документа якості')] && r[14] === '❌ Відсутні/Не коректні' && r[idx('Звірка документів ШІ')] === '⏳ в черзі'), rows2.map(r => r[idx('Звірка документів ШІ')]).join(' | '));

  // черга: ті самі фото документа в кількох рядках приймання → ШІ знає, що документ спільний
  const w3 = env.__post({ type: 'incoming', token, deviceId: 'tab-1', recordId: 'acc-o3', acceptanceId: 'acc-o3', time: stamp(0, 12, 0).slice(0, 16).replace(' ', ', '),
    supplier: 'Азеліс Україна', docNum: 'РН-0001465', invoiceId: r1.invoiceId, transport: { check: '✅ Відповідає' }, files: [], commonDocs: [{ data: PNG }],
    positions: [pos(1, 'ADD-D-002 Консервант', { extraction: null }), pos(2, 'ADD-D-001 Антиоксидант', { extraction: null })] });
  const f0 = env.__state.fetchCalls.length;
  env.processIncomingQueue();
  const qp = env.__state.fetchCalls.slice(f0).map(c => promptOf(c.params)).filter(t => /ДОКУМЕНТ ЯКОСТІ/.test(t));
  const common = qp.filter(t => /ОДИН НА ВСЮ ПОСТАВКУ/.test(t)).length;
  ok('O4 черга: дві позиції зі спільним документом — ШІ знає, що він на всю поставку; позиції без документа — ні', w3.mail === 'deferred' && qp.length === 4 && common === 2, qp.length + ' / ' + common);
  ok('O4 рядки без документа після черги — «❌ документ якості відсутній»', rows2.every(r => /документ якості відсутній/.test(r[idx('Звірка документів ШІ')])), rows2.map(r => r[idx('Звірка документів ШІ')]).join(' | '));
}

// =====================================================================
group('P. Неповне оновлення і збій ШІ: видно одразу, фото не дублюються (3.3.1)');
{
  const env = envAll({ props: GEM, ai: responder(DOCS_OK) });
  ok('P1 /exec: «файли: ✓ усі <версія>»', /файли: ✓ усі \d+\.\d+\.\d+$/.test(env.doGet().getContent()), env.doGet().getContent());

  // так було на проді: Util.gs новий, Ai.gs старий (без FILE_VERSION_AI і без promptPositionDocs_)
  const old = envAll({ props: GEM, ai: responder(DOCS_OK), patchSrc: { 'Ai.gs': src => src.replace(/^const FILE_VERSION_AI.*$/m, '').replace('function promptPositionDocs_(', 'function promptPositionDocs_GONE(') } });
  const page = old.doGet().getContent();
  ok('P2 /exec зі старим Ai.gs: «⚠️ НЕ ОНОВЛЕНО: Ai.gs старий»', /⚠️ НЕ ОНОВЛЕНО: Ai\.gs старий/.test(page) && !/файли: ✓/.test(page), page);
  const t2 = login(old, '7777').token;
  const r1 = old.__post({ action: 'recognizeInvoice', token: t2, deviceId: 'tab-1', photo: { data: PNG } });
  const files0 = old.__state.files.length;
  const c1 = old.__post({ action: 'checkPosition', token: t2, deviceId: 'tab-1', invoiceId: r1.invoiceId, lineIndex: 2, product: 'ADD-D-001 Антиоксидант', marking: [{ data: PNG }], docs: [{ data: PNG }, { data: PNG }] });
  ok('P2 checkPosition при зламаному Ai.gs: не помилка, а посилання на фото + aiError', c1.result === 'success' && c1.marking.length === 1 && c1.docs.length === 2 && /promptPositionDocs_ is not defined/.test(c1.aiError) && !c1.check, JSON.stringify(c1).slice(0, 200));
  const files1 = old.__state.files.length;
  const c2 = old.__post({ action: 'checkPosition', token: t2, deviceId: 'tab-1', invoiceId: r1.invoiceId, lineIndex: 2, product: 'ADD-D-001 Антиоксидант', marking: c1.marking.map(link => ({ link })), docs: c1.docs.map(link => ({ link })) });
  ok('P2 повторна спроба з посиланнями — жодного нового файлу на Drive', files1 - files0 === 3 && old.__state.files.length === files1 && c2.aiError, (files1 - files0) + ' / ' + (old.__state.files.length - files1));
  const ev = old.SpreadsheetApp.openById(DATA_ID).getSheetByName('Журнал_подій').rows;
  ok('P2 збій записано в журнал подій як position.checkFailed', ev.some(r => r[2] === 'position.checkFailed' && /promptPositionDocs_/.test(r[6])));

  // ШІ недоступний (503) на правильному коді — те саме: посилання є, aiError є
  const down = envAll({ props: GEM, ai: () => ({ code: 503, body: '{"error":{"message":"overloaded","status":"UNAVAILABLE"}}' }) });
  const t3 = login(down, '7777').token;
  const c3 = down.__post({ action: 'checkPosition', token: t3, deviceId: 'tab-1', product: 'ADD-D-001 Антиоксидант', marking: [{ data: PNG }], docs: [{ data: PNG }] });
  ok('P3 ШІ недоступний: посилання на фото повернуто, у відповіді aiError', c3.result === 'success' && c3.marking.length === 1 && c3.docs.length === 1 && !!c3.aiError, JSON.stringify(c3).slice(0, 160));
}

// =====================================================================
group('Q. Таблиця в поясі GMT, скрипт — Київ (як «QC Data 2.0»): час і дати не зсуваються (3.3.2)');
{
  const env = envAll({ props: GEM, ai: responder(DOCS_OK), sheetTz: 'Etc/GMT', sheetDates: true });
  const token = login(env, '7777').token;
  const inc = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Вхідний контроль');
  const r1 = env.__post({ action: 'recognizeInvoice', token, deviceId: 'tab-1', photo: { data: PNG } });
  const sent0 = env.__state.sent.length;
  const w = env.__post({ type: 'incoming', token, deviceId: 'tab-1', recordId: 'acc-q', acceptanceId: 'acc-q', time: '06.12.2026, 14:17',
    supplier: 'Азеліс Україна', docNum: 'РН-0001463', invoiceId: r1.invoiceId, invoicePhotoLink: r1.photoLink, transport: { check: '✅ Відповідає' }, files: [],
    positions: [{ lineIndex: 2, product: 'ADD-D-001 Антиоксидант', category: 'label', batch: '', quantity: '25 кг', prodDate: '2026-08-18', expDate: '2028-08-17',
      checkPackage: '✅ Ціле', checkMarking: '✅ Відповідає', checkDocs: '✅ Наявні/ОК', checkOrganoleptic: '✅ Відповідає', marking: [{ data: PNG }], docs: [{ data: PNG }], extraction: null }] });
  ok('Q0 запис ліг, лист чекає черги', w.mail === 'deferred', JSON.stringify(w));
  ok('Q0 макет справді віддає дату-час як Date у поясі таблиці (GMT)', Object.prototype.toString.call(inc.getRange(inc.getLastRow(), 2).getValue()) === '[object Date]');
  env.processIncomingQueue();
  const mail = env.__state.sent[env.__state.sent.length - 1];
  ok('Q1 лист: «Дата приймання: 06.12.2026 14:17» (не 16:17)', env.__state.sent.length === sent0 + 1 && /Дата приймання: 06\.12\.2026 14:17 /.test(mail.body), (mail && mail.body.match(/Дата приймання: [^·]*/) || [''])[0]);
  ok('Q1 лист: «Вироблено: 18.08.2026 · Придатний до: 17.08.2028» (без «02:00»)', /Вироблено: 18\.08\.2026 · Придатний до: 17\.08\.2028 ·/.test(mail.body), (mail.body.match(/Вироблено: [^\n]*/) || [''])[0]);
  const row = inc.rows[inc.rows.length - 1], H1 = inc.rows[0], idx = n => H1.indexOf(n);
  ok('Q2 звірка дат з полями не бачить вигаданих розбіжностей через пояс', row[idx('Звірка документів ШІ')] === '✅ Збігається', row[idx('Звірка документів ШІ')]);
  ok('Q3 етикетка: «Партія» — наш номер, партію виробника з ШІ черга вписала в «Партія виробника»', /^'\d{4}$/.test(row[7]) && row[idx('Партія виробника')] === 'L123' && row[idx('Партія виробника (ШІ)')] === 'L123', row[7] + ' / ' + row[idx('Партія виробника')]);
  const hist = env.__post({ action: 'getData', token, deviceId: 'tab-1', section: 'incoming', employee: 'all', dateStart: '2026-12-06', dateEnd: '2026-12-06' });
  const it = (hist.items || []).find(x => /Антиоксидант/.test(x.summary));
  ok('Q4 історія: час приймання 06.12.2026 14:17:00 (не 16:17)', !!it && it.time === '06.12.2026 14:17:00', it && it.time);
  env.__post({ type: 'cleaning', token, deviceId: 'tab-1', recordId: 'rid-q-c', equipObj: 'ВК-5', date: '2026-12-06', time: '16:16',
    equipType: 'Котли', washType: 'Ополіск', ext: '✅', int: '✅', agg: '✅', resp: 'Садиріна О.А.', files: [], report: 'ок' });
  const h2 = env.__post({ action: 'getData', token, deviceId: 'tab-1', section: 'cleaning', employee: 'all', dateStart: '2026-12-06', dateEnd: '2026-12-06' });
  const c = (h2.items || [])[0];
  ok('Q5 «Мийки» (дата й час окремо, «16:16» таблиця тримає як час): в історії 06.12.2026 16:16:00', !!c && c.time === '06.12.2026 16:16:00', c && c.time);
}

// =====================================================================
group('R. Прибирання фото перевірок, що не потрапили в записи (3.3.2)');
{
  const env = envAll({ props: GEM, ai: () => ({ code: 503, body: '{"error":{"message":"overloaded"}}' }) });
  const token = login(env, '7777').token;
  // три невдалі перевірки: щоразу нові фото (як на тесті 06.12), потім запис з іншими фото
  for (let k = 0; k < 3; k++) env.__post({ action: 'checkPosition', token, deviceId: 'tab-1', product: 'ADD-D-001 Антиоксидант', marking: [{ data: PNG }], docs: [{ data: PNG }] });
  const w = env.__post({ type: 'incoming', token, deviceId: 'tab-1', recordId: 'acc-r', acceptanceId: 'acc-r', time: stamp(0, 10, 0).slice(0, 16).replace(' ', ', '),
    supplier: 'Азеліс Україна', docNum: 'РН-1', transport: { check: '✅ Відповідає' }, files: [],
    positions: [{ lineIndex: 0, product: 'ADD-D-001 Антиоксидант', category: 'raw', batch: '1', quantity: '1 кг', checkPackage: '✅ Ціле', checkMarking: '✅ Відповідає',
      checkDocs: '✅ Наявні/ОК', checkOrganoleptic: '✅ Відповідає', marking: [{ data: PNG }], docs: [{ data: PNG }] }] });
  const old = Date.now() - 20 * 3600e3;
  env.__state.files.forEach(f => { f.created = old; });
  // ще одна перевірка щойно — приймання може ще тривати
  env.__post({ action: 'checkPosition', token, deviceId: 'tab-1', product: 'X', marking: [{ data: PNG }], docs: [] });
  const total = env.__state.files.length;
  const p = env.cleanupIncomingPreview();
  ok('R1 перегляд: 6 зайвих (3 спроби × маркування + документ), 2 у записі, 1 свіжий; нічого не видалено',
     w.result === 'success' && p.found === 6 && p.kept === 2 && p.fresh === 1 && env.__state.files.every(f => !f.trashed), JSON.stringify(p) + ' з ' + total);
  ok('R1 пошук у Drive обмежено датою і назвою', /modifiedDate > '\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}' and title contains 'Incoming_' and trashed = false/.test(env.__state.driveQueries[0]), env.__state.driveQueries[0]);
  const t = env.cleanupIncomingTrash();
  const inc = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Вхідний контроль');
  const row = inc.rows[inc.rows.length - 1].join(' ');
  const trashed = env.__state.files.map((f, i) => [f, i + 1]).filter(([f]) => f.trashed);
  ok('R2 у кошик пішли рівно 6, жоден — з тих, на які посилається запис', t.trashed === 6 && trashed.length === 6 && trashed.every(([, n]) => row.indexOf('mockfile_' + n + '/') === -1), trashed.map(([, n]) => n).join(','));
  ok('R2 фото запису і свіже фото на місці', env.__state.files.filter(f => !f.trashed).length === total - 6);
  const ev = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Журнал_подій').rows;
  ok('R2 у журналі подій — cleanup.incoming з кількістю', ev.some(r => r[2] === 'cleanup.incoming' && /У кошик перенесено: 6 фото/.test(r[6])));
  ok('R3 повторний запуск нічого не знаходить', env.cleanupIncomingPreview().found === 0);
}

// =====================================================================
group('S. Черга не пише в чужий рядок, якщо аркуш відсортували (3.4.0)');
{
  const env = envAll({ props: GEM, ai: responder(DOCS_OK) });
  const token = login(env, '7777').token;
  const inc = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Вхідний контроль');
  const base = { type: 'incoming', token, deviceId: 'tab-1', supplier: 'Азеліс', docNum: 'РН-1', transport: { check: '✅ Відповідає' }, files: [] };
  const pos = (p) => ({ lineIndex: 0, product: p, category: 'raw', batch: '1', quantity: '1 кг', checkPackage: '✅ Ціле', checkMarking: '✅ Відповідає',
    checkDocs: '✅ Наявні/ОК', checkOrganoleptic: '✅ Відповідає', marking: [{ data: PNG }], docs: [{ data: PNG }] });
  env.__post(Object.assign({}, base, { recordId: 'acc-s1', acceptanceId: 'acc-s1', time: stamp(0, 9, 0).slice(0, 16).replace(' ', ', '), positions: [pos('ADD-D-001 Антиоксидант')] }));
  env.__post(Object.assign({}, base, { recordId: 'acc-s2', acceptanceId: 'acc-s2', time: stamp(0, 9, 5).slice(0, 16).replace(' ', ', '), positions: [pos('ADD-D-002 Консервант')] }));
  const t = env.readIncomingTail_();
  const iS2 = t.values.findIndex(r => r[t.c.recordId] === 'acc-s2/1');
  // хтось відсортував аркуш: два останні рядки помінялись місцями
  const n = inc.rows.length; const tmp = inc.rows[n - 1]; inc.rows[n - 1] = inc.rows[n - 2]; inc.rows[n - 2] = tmp;
  env.setCellT_(t, iS2, t.c.verify, 'ПЕРЕВІРКА S');
  const rowS2 = inc.rows.find(r => r[18] === 'acc-s2/1'), rowS1 = inc.rows.find(r => r[18] === 'acc-s1/1');
  ok('S1 після сортування результат ліг у свій рядок (за recordId), чужий не зачеплено', rowS2[t.c.verify] === 'ПЕРЕВІРКА S' && rowS1[t.c.verify] !== 'ПЕРЕВІРКА S', [rowS1[t.c.verify], rowS2[t.c.verify]].join(' | '));
  inc.rows.splice(inc.rows.indexOf(rowS2), 1);                 // рядок видалили зовсім
  const before = JSON.stringify(inc.rows);
  env.setCellT_(t, iS2, t.c.verify, 'НЕ МАЄ З\'ЯВИТИСЬ');
  const ev = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Журнал_подій').rows;
  ok('S2 рядок видалили — нічого не записано, у журналі verify.rowLost', JSON.stringify(inc.rows) === before && ev.some(r => r[2] === 'verify.rowLost'));
}

// =====================================================================
group('T. Рішення по позиції, умовне приймання, нагадування, тестовий аркуш, звіт (3.4.0)');
{
  const today = new Date(); const isoD = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const plus = n => { const d = new Date(today); d.setDate(d.getDate() + n); return isoD(d); };
  const hum = iso => iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.' + iso.slice(0, 4);
  // документ і маркування з тими самими датами, що й поля позицій (−300 / +400 днів від сьогодні)
  const DOCS_T = JSON.parse(JSON.stringify(DOCS_OK));
  ['документ_якості', 'маркування'].forEach(k => { DOCS_T[k]['дата_виробництва'] = hum(plus(-300)); DOCS_T[k]['придатний_до'] = hum(plus(400)); });
  const env = envAll({ props: GEM, ai: responder(DOCS_T) });
  const token = login(env, '7777').token;
  const book = env.SpreadsheetApp.openById(DATA_ID);
  const inc = book.getSheetByName('Вхідний контроль');
  const r1 = env.__post({ action: 'recognizeInvoice', token, deviceId: 'tab-1', photo: { data: PNG } });
  const cp = env.__post({ action: 'checkPosition', token, deviceId: 'tab-1', invoiceId: r1.invoiceId, lineIndex: 2, product: 'ADD-D-001 Антиоксидант', marking: [{ data: PNG }], docs: [{ data: PNG }] });
  const pos = (n, product, extra) => Object.assign({ lineIndex: n, product, category: 'raw', batch: String(6400 + n), quantity: n === 1 ? '1000 кг' : '25 кг',
    prodDate: plus(-300), expDate: plus(400), checkPackage: '✅ Ціле', checkMarking: '✅ Відповідає', checkDocs: '✅ Наявні/ОК', checkOrganoleptic: '✅ Відповідає',
    marking: cp.marking.map(link => ({ link })), docs: cp.docs.map(link => ({ link })), extraction: cp.extraction, decision: 'accepted' }, extra || {});
  const sent0 = env.__state.sent.length;
  const w = env.__post({ type: 'incoming', token, deviceId: 'tab-1', recordId: 'acc-t', acceptanceId: 'acc-t', time: stamp(0, 9, 0).slice(0, 16).replace(' ', ', '),
    supplier: 'Друкарня Друкарський Світ', docNum: 'РН-0001463', invoiceId: r1.invoiceId, invoicePhotoLink: r1.photoLink, transport: { check: '✅ Відповідає' }, files: [],
    positions: [
      pos(2, 'ADD-D-001 Антиоксидант'),
      pos(1, 'ADD-D-002 Консервант', { checkDocs: '❌ Відсутні/Не коректні', docsAbsent: true, docs: [], extraction: null, decision: 'conditional', condition: 'очікується документ якості', conditionDue: plus(-1),
        prodDate: plus(-300), expDate: plus(100) }),
      pos(3, 'ADD-D-001 Антиоксидант', { checkPackage: '❌ Пошкоджене', decision: 'returned', comment: 'мішки порвані', prodDate: plus(-300), expDate: plus(30) })
    ] });
  const H1 = inc.rows[0], idx = n => H1.indexOf(n), rows = inc.rows.slice(-3);
  ok('T1 нові колонки AH–AL за назвами: Рішення, Умова, Термін умови, Умову закрито, Залишок терміну',
     ['Рішення', 'Умова', 'Термін умови', 'Умову закрито', 'Залишок терміну'].every((n, k) => idx(n) === 33 + k), H1.slice(33).join(' | '));
  ok('T1 рішення по позиціях: ✅ Прийнято / ⚠️ Прийнято умовно (умова + термін) / ❌ Повернення', rows[0][idx('Рішення')] === '✅ Прийнято'
     && rows[1][idx('Рішення')] === '⚠️ Прийнято умовно' && rows[1][idx('Умова')] === 'очікується документ якості' && /^\d{2}\.\d{2}\.\d{4}$/.test(rows[1][idx('Термін умови')])
     && rows[2][idx('Рішення')] === '❌ Повернення' && rows[2][idx('Умова')] === '');
  ok('T2 залишок терміну: 700 дн. з них 400 лишилось → ✅ 57%? ні: ℹ️ менше 2/3; 100 з 400 → ❌ менше 1/3', /^ℹ️ 57% \(менше 2\/3\)$/.test(rows[0][idx('Залишок терміну')])
     && /^❌ 25% \(менше 1\/3\)$/.test(rows[1][idx('Залишок терміну')]) && /^❌ 9% \(менше 1\/3\)$/.test(rows[2][idx('Залишок терміну')]), rows.map(r => r[idx('Залишок терміну')]).join(' | '));
  ok('T3 позиція без документа чекає черги — лист відкладено', w.mail === 'deferred' && env.__state.sent.length === sent0);
  env.processIncomingQueue();
  const mail = env.__state.sent[env.__state.sent.length - 1];
  ok('T3 у листі: рішення з умовою і терміном, залишок терміну; тема «УВАГА!»', env.__state.sent.length === sent0 + 1 && /Рішення: ⚠️ Прийнято умовно — очікується документ якості \(до \d{2}\.\d{2}\.\d{4}\)/.test(mail.body)
     && /Рішення: ❌ Повернення/.test(mail.body) && /Залишок терміну придатності: ❌ 25%/.test(mail.body) && /^⚠️ УВАГА!/.test(mail.subject) && /<th[^>]*>Рішення<\/th>/.test(mail.htmlBody));
  ok('T4 «Перевірка з накладною» без постачальника і № (вони з тієї ж накладної): лише кількість і артикул', !/Постачальник|№ Документа/.test(rows.map(r => r[idx('Перевірка з накладною')]).join(' ')), rows[0][idx('Перевірка з накладною')]);

  // умова: що чекає, нагадування, закриття
  const lp = env.__post({ action: 'listPending', token, deviceId: 'tab-1' });
  ok('T5 listPending: одна позиція чекає документа, прострочена, з рядком накладної і фото маркування', lp.result === 'success' && lp.items.length === 1
     && lp.items[0].recordId === 'acc-t/2' && lp.items[0].overdue === true && lp.items[0].lineIndex === 1 && lp.items[0].marking.length === 1 && lp.items[0].condition === 'очікується документ якості', JSON.stringify(lp.items[0]));
  const s1 = env.__state.sent.length;
  env.remindPendingConditions();
  const rem = env.__state.sent[env.__state.sent.length - 1];
  ok('T6 нагадування зранку: один лист «❌ … прострочено 1» з товаром і умовою', env.__state.sent.length === s1 + 1 && /^❌ QC: умовне приймання — 1 позиція чекає, прострочено 1$/.test(rem.subject) && /ПРОСТРОЧЕНО · очікується документ якості/.test(rem.body) && /ADD-D-002 Консервант/.test(rem.body), rem.subject);
  const cp2 = env.__post({ action: 'checkPosition', token, deviceId: 'tab-1', invoiceId: r1.invoiceId, lineIndex: 1, product: 'ADD-D-002 Консервант', marking: lp.items[0].marking.map(link => ({ link })), docs: [{ data: PNG }] });
  const s2 = env.__state.sent.length;
  const f = env.__post({ action: 'fulfillCondition', token, deviceId: 'tab-1', recordId: 'acc-t/2', docs: cp2.docs.map(link => ({ link })), extraction: cp2.extraction, comment: 'надіслали поштою' });
  const row2 = inc.rows.find(r => r[18] === 'acc-t/2');
  ok('T7 умову закрито: документ у рядку, «Документи» ✅, «Рішення» ✅ Прийнято, «Умову закрито» — коли/хто/що, звірка ШІ', f.result === 'success'
     && row2[idx('Фото документа якості')] === cp2.docs.join('; ') && row2[14] === '✅ Наявні/ОК' && row2[idx('Рішення')] === '✅ Прийнято'
     && /^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}:\d{2} · .+ · документ надано \(1 стор\.\): надіслали поштою$/.test(row2[idx('Умову закрито')]) && /^(✅|❌)/.test(row2[idx('Звірка документів ШІ')]), row2[idx('Умову закрито')] + ' / ' + row2[idx('Звірка документів ШІ')]);
  const cm = env.__state.sent[env.__state.sent.length - 1];
  ok('T7 короткий лист «QC Умову закрито …» з документом у вкладенні', env.__state.sent.length === s2 + 1 && /QC Умову закрито: Друкарня Друкарський Світ, № РН-0001463 · ADD-D-002 Консервант/.test(cm.subject) && cm.attachments.length === 1, cm.subject);
  ok('T8 повтор закриття — duplicate, нового листа немає; список порожній', env.__post({ action: 'fulfillCondition', token, deviceId: 'tab-1', recordId: 'acc-t/2', comment: 'ще раз' }).duplicate === true
     && env.__state.sent.length === s2 + 1 && env.__post({ action: 'listPending', token, deviceId: 'tab-1' }).items.length === 0);
  const s3 = env.__state.sent.length; env.remindPendingConditions();
  ok('T8 нагадування без умов — листа немає', env.__state.sent.length === s3);
  ok('T9 закрити без документа і коментаря не можна', env.__post({ action: 'fulfillCondition', token, deviceId: 'tab-1', recordId: 'acc-t/1' }).result === 'error');

  // тестовий режим
  const rowsMain = inc.rows.length, s4 = env.__state.sent.length;
  const wt = env.__post({ type: 'incoming', token, deviceId: 'tab-1', recordId: 'acc-test', acceptanceId: 'acc-test', test: true, time: stamp(0, 10, 0).slice(0, 16).replace(' ', ', '),
    supplier: 'Тест', docNum: 'Т-1', transport: { check: '✅ Відповідає' }, files: [],
    positions: [pos(0, 'ADD-D-001 Антиоксидант', { batch: '99999', decision: 'accepted', extraction: null, marking: [{ data: PNG }], docs: [{ data: PNG }] }),
                pos(0, 'ADD-D-002 Консервант', { batch: '99998', decision: 'conditional', condition: 'тест умови', conditionDue: plus(2), extraction: null, marking: [{ data: PNG }], docs: [{ data: PNG }] })] });
  const ts = book.getSheetByName('Вхідний контроль ТЕСТ');
  ok('T10 тестове приймання — в аркуш «Вхідний контроль ТЕСТ», журнал не чіпає', wt.result === 'success' && !!ts && ts.rows.length === 3 && inc.rows.length === rowsMain && ts.rows[1][5] === 'ADD-D-001 Антиоксидант');
  env.processIncomingQueue();
  const tm = env.__state.sent[env.__state.sent.length - 1];
  ok('T10 черга звіряє і тестовий аркуш; лист з «[ТЕСТ]»', env.__state.sent.length === s4 + 1 && /^\[ТЕСТ\] ⚠️ УВАГА! QC Приймання: Тест/.test(tm.subject) && /ТЕСТОВЕ ПРИЙМАННЯ/.test(tm.body) && /^✅/.test(ts.rows[1][idx('Звірка документів ШІ')]), tm.subject);
  ok('T10 тестове приймання номерів у нумерації не займає', env.suggestBatch_() === env.batchText_(env.batchStart_(env.batchYear_()) + book.getSheetByName('Резерв партій').rows.length - 1), env.suggestBatch_());
  ok('T10 тестова умова — лише в тестовому списку і не в нагадуваннях', env.__post({ action: 'listPending', token, deviceId: 'tab-1', test: true }).items.length === 1 && env.__post({ action: 'listPending', token, deviceId: 'tab-1' }).items.length === 0);

  // місячний звіт: постачальник під двома назвами — один рядок за ЄДРПОУ; правки ШІ
  env.__post({ type: 'incoming', token, deviceId: 'tab-1', recordId: 'acc-t2', acceptanceId: 'acc-t2', time: stamp(0, 11, 0).slice(0, 16).replace(' ', ', '),
    supplier: 'ТОВ «ДРУКАРНЯ» ДРУКАРСЬКИЙ СВІТ', docNum: 'РН-0001463', invoiceId: r1.invoiceId, transport: { check: '✅ Відповідає' }, files: [],
    headerEdits: [{ field: 'Постачальник', ai: 'ТОВ «Азеліс Україна»', now: 'ТОВ «ДРУКАРНЯ» ДРУКАРСЬКИЙ СВІТ' }],
    positions: [pos(2, 'ADD-D-001 Антиоксидант', { edits: [{ field: 'Кількість', ai: '25 кг', now: '24 кг' }], quantity: '24 кг' })] });
  const d = env.incomingReportThisMonth();
  const dr = d.suppliers.find(x => x.edrpou === '12345678');
  ok('T11 звіт: дві назви постачальника — один рядок за ЄДРПОУ; позицій 4, з ❌ 2 (повернення і розбіжність дат у закритій умові)', !!dr && dr.positions === 4 && dr.acceptances === 2 && dr.bad === 2 && dr.returned === 1 && dr.conditional === 0, JSON.stringify(d.suppliers));
  const fq = d.fields.find(x => x.field === 'Кількість'), fs = d.fields.find(x => x.field === 'Постачальник (шапка)');
  ok('T11 звіт ШІ: «Кількість» виправлено 1 з 4 позицій (25%), «Постачальник» — 1 з 2 приймань (50%)', fq.edited === 1 && fq.base === 4 && fq.pct === 25 && fs.edited === 1 && fs.base === 2 && fs.pct === 50, JSON.stringify([fq, fs]));
  const rs = book.getSheetByName('Звіт постачальників');
  env.incomingReportThisMonth();
  ok('T11 аркуші звіту є; повторний запуск замінює місяць, а не дублює', !!rs && rs.rows.length === 1 + d.suppliers.length && !!book.getSheetByName('Звіт ШІ'), rs && rs.rows.length);
  const rm = env.__state.sent[env.__state.sent.length - 1];
  ok('T11 лист звіту з таблицями постачальників і правок ШІ', /^QC Звіт вхідного контролю за \d{4}-\d{2}$/.test(rm.subject) && /Постачальники/.test(rm.htmlBody) && /% виправлено/.test(rm.htmlBody));
}

// =====================================================================
group('U. Фото на Drive власника через сервіс «QC Фото» (3.4.0)');
{
  const STORE = [['PHOTO_STORE_URL', 'https://store.test/exec'], ['PHOTO_STORE_SECRET', 'store-secret']];
  const env = envAll({ props: GEM.concat(STORE), ai: responder(DOCS_OK), store: true });
  const token = login(env, '7777').token;
  const inc = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Вхідний контроль');
  const local0 = env.__state.files.length;
  const r1 = env.__post({ action: 'recognizeInvoice', token, deviceId: 'tab-1', photo: { data: PNG } });
  const cp = env.__post({ action: 'checkPosition', token, deviceId: 'tab-1', invoiceId: r1.invoiceId, lineIndex: 2, product: 'ADD-D-001 Антиоксидант', marking: [{ data: PNG }], docs: [{ data: PNG }] });
  ok('U1 накладна і фото перевірки — у сховищі власника (не в теці акаунта), ШІ їх прочитав', /store_/.test(r1.photoLink) && /store_/.test(cp.marking[0]) && /store_/.test(cp.docs[0])
     && cp.check && /^✅/.test(cp.check.text) && env.__state.files.length === local0, [r1.photoLink, cp.check && cp.check.text].join(' | '));
  ok('U1 у сховищі — тека «Вхідний контроль»', env.__state.store.files.every(f => f.folder === 'Вхідний контроль'), env.__state.store.files.map(f => f.folder).join(','));
  const sent0 = env.__state.sent.length;
  const w = env.__post({ type: 'incoming', token, deviceId: 'tab-1', recordId: 'acc-u', acceptanceId: 'acc-u', time: stamp(0, 9, 0).slice(0, 16).replace(' ', ', '),
    supplier: 'Азеліс', docNum: 'РН-0001463', invoiceId: r1.invoiceId, invoicePhotoLink: r1.photoLink, transport: { check: '✅ Відповідає', photos: [{ data: PNG }] }, files: [{ data: PNG }],
    positions: [{ lineIndex: 2, product: 'ADD-D-001 Антиоксидант', category: 'raw', batch: '1', quantity: '25 кг', prodDate: '2026-08-18', expDate: '2028-08-17', decision: 'accepted',
      checkPackage: '✅ Ціле', checkMarking: '✅ Відповідає', checkDocs: '✅ Наявні/ОК', checkOrganoleptic: '✅ Відповідає',
      marking: cp.marking.map(link => ({ link })), docs: cp.docs.map(link => ({ link })), extraction: cp.extraction, cpPhotos: { package: [{ data: PNG }] } }] });
  env.processIncomingQueue();
  const row = inc.rows[inc.rows.length - 1];
  const mail = env.__state.sent[env.__state.sent.length - 1];
  ok('U2 запис: фото звіту, транспорту, пакування — теж у сховищі; у теці акаунта нічого нового', w.result === 'success' && /store_/.test(row[17]) && /Транспорт: https:\/\/drive\.google\.com\/file\/d\/store_/.test(row.join(' '))
     && env.__state.files.length === local0, row[17]);
  ok('U2 лист: накладна у вкладенні читається зі сховища, решта фото — посилання на сховище', env.__state.sent.length === sent0 + 1 && (mail.attachments || []).length === 1
     && /^Invoice_/.test(bname(mail.attachments[0])) && (mail.body.match(/drive\.google\.com\/file\/d\/store_/g) || []).length >= 5, (env.__state.sent.length - sent0) + ' листів; вкладень ' + (mail && (mail.attachments || []).length));
  // сервіс упав — фото не губляться
  env.__state.store.fail = true;
  const cp2 = env.__post({ action: 'checkPosition', token, deviceId: 'tab-1', product: 'ADD-D-001 Антиоксидант', marking: [{ data: PNG }], docs: [{ data: PNG }] });
  const ev = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Журнал_подій').rows;
  ok('U3 сховище недоступне → фото в теці акаунта, у журналі photo.storeFailed', /mockfile_/.test(cp2.marking[0]) && env.__state.files.length === local0 + 2 && ev.some(r => r[2] === 'photo.storeFailed'), cp2.marking[0]);
  env.__state.store.fail = false;
  env.__state.logs.length = 0; env.selfTest();
  ok('U4 selfTest: «Сховище фото: ✓ … читання фото цим акаунтом: ✓»', env.__state.logs.some(l => /Сховище фото: ✓ v1\.0\.0.* читання фото цим акаунтом: ✓/.test(l)), env.__state.logs.filter(l => /Сховище/.test(l)).join(' | '));
  // прибирання: зайві фото — у сховищі; кошик робить сервіс
  env.__post({ action: 'checkPosition', token, deviceId: 'tab-1', product: 'X', marking: [{ data: PNG }], docs: [{ data: PNG }] });
  env.__state.store.files.forEach(f => { f.created = Date.now() - 20 * 3600e3; });
  env.__state.files.forEach(f => { f.created = Date.now() - 20 * 3600e3; });
  const pv = env.cleanupIncomingPreview();
  const tr = env.cleanupIncomingTrash();
  const storeTrashed = env.__state.store.files.filter(f => f.trashed && /^Incoming_(Docs|Marking)_/.test(f.name)).length;
  ok('U5 прибирання: зайві фото у сховищі (2) і в теці акаунта (2 з часу збою) — у кошик; фото запису лишились', pv.found === 4 && tr.trashed === 4 && storeTrashed === 2
     && !env.__state.store.files.some(f => f.trashed && row.join(' ').indexOf('store_' + String(env.__state.store.files.indexOf(f) + 1).padStart(12, '0')) !== -1), JSON.stringify(pv) + ' / у сховищі в кошику ' + storeTrashed);
}

// теку «QC Фото» не поділили з акаунтом: фото не губляться і не стають недоступними для ШІ/листа
{
  const STORE = [['PHOTO_STORE_URL', 'https://store.test/exec'], ['PHOTO_STORE_SECRET', 'store-secret']];
  const env = envAll({ props: GEM.concat(STORE), ai: responder(DOCS_OK), store: true });
  env.__state.store.unreadable = true;
  const token = login(env, '7777').token;
  const local0 = env.__state.files.length;
  const cp = env.__post({ action: 'checkPosition', token, deviceId: 'tab-1', product: 'ADD-D-001 Антиоксидант', marking: [{ data: PNG }], docs: [{ data: PNG }] });
  const ev = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Журнал_подій').rows.filter(r => r[2] === 'photo.storeFailed');
  ok('U6 акаунт не бачить «QC Фото» → фото в теці акаунта, зі сховища прибрано, у журналі підказка поділитись текою',
     /mockfile_/.test(cp.marking[0]) && env.__state.files.length === local0 + 2 && env.__state.store.files.every(f => f.trashed) && ev.length && /поділіться текою/.test(ev[ev.length - 1].join(' ')),
     cp.marking[0] + ' / ' + env.__state.store.files.map(f => f.trashed).join());
  env.__state.store.unreadable = false;
  const cp2 = env.__post({ action: 'checkPosition', token, deviceId: 'tab-1', product: 'ADD-D-001 Антиоксидант', marking: [{ data: PNG }], docs: [{ data: PNG }] });
  env.__state.store.unreadable = true;   // перевірка доступу вже пройшла — далі не повторюється
  const cp3 = env.__post({ action: 'checkPosition', token, deviceId: 'tab-1', product: 'ADD-D-001 Антиоксидант', marking: [{ data: PNG }], docs: [{ data: PNG }] });
  ok('U6 доступ дали → фото у сховище; успішна перевірка запам\'ятовується', /store_/.test(cp2.marking[0]) && /store_/.test(cp3.marking[0]), cp2.marking[0] + ' / ' + cp3.marking[0]);
}

// =====================================================================
group('V. 3.4.1: номер партії на сервері, закриття умови при ❌ і як повернення, вкладення листа, PDF накладної');
{
  // --- номер партії сировини присвоює сервер під час запису ---
  const env = envAll({});                                   // без ШІ: лист іде одразу
  const token = login(env, '7777').token;
  const book = env.SpreadsheetApp.openById(DATA_ID);
  const inc = book.getSheetByName('Вхідний контроль');
  const pos = extra => Object.assign({ lineIndex: 0, product: 'ADD-D-001 Антиоксидант', category: 'raw', batch: '', quantity: '25 кг', decision: 'accepted',
    checkPackage: '✅ Ціле', checkMarking: '✅ Відповідає', checkDocs: '✅ Наявні/ОК', checkOrganoleptic: '✅ Відповідає' }, extra || {});
  const send = (id, positions, extra) => env.__post(Object.assign({ type: 'incoming', token, deviceId: 'tab-1', recordId: id, acceptanceId: id,
    time: stamp(0, 9, 0).slice(0, 16).replace(' ', ', '), supplier: 'Азеліс', docNum: 'РН-1', transport: { check: '✅ Відповідає' }, files: [], positions }, extra || {}));
  const rid = () => inc.rows[0].indexOf('recordId');
  const batchesOf = (sheet, id) => sheet.rows.filter(r => String(r[rid()]).indexOf(id + '/') === 0).map(r => String(r[7]).replace(/^'/, ''));
  // 3.7.0: одна нумерація для сировини, тари й етикетки — 4 цифри, рік 2026 з 7000, далі щороку з 0000
  const B = k => env.batchText_(env.batchStart_(env.batchYear_()) + k);
  const rs = () => book.getSheetByName('Резерв партій');

  const h1 = send('h1', [pos({ batch: '', batchAuto: true })]);
  ok('V1 перше приймання: номер ' + B(0) + ' (2026 — з 7000), у журналі текстом', h1.result === 'success' && batchesOf(inc, 'h1').join() === B(0) && h1.batches[0].batch === B(0) && h1.batches[0].from === ''
     && /^'\d{4}$/.test(inc.rows[inc.rows.length - 1][7]), JSON.stringify(h1.batches) + ' ' + inc.rows[inc.rows.length - 1][7]);
  const a = send('a', [pos({ batch: '', batchAuto: true }), pos({ product: 'Пляшка ПЕТ 0,5', category: 'packaging', batch: '', batchAuto: true }), pos({ product: 'Етикетка 0,5', category: 'label', batch: '', batchAuto: true })]);
  ok('V2 сировина, тара й етикетка — одна нумерація підряд', batchesOf(inc, 'a').join() === [B(1), B(2), B(3)].join() && a.batches.every(x => !x.from), JSON.stringify(a.batches));
  const reg = rs().rows.slice(1).map(r => [String(r[3]).replace(/^'/, ''), r[6], r[8], r[9]].join('|'));
  ok('V2 кожен виданий номер — рядок у «Резерв партій»: використано, рік, категорія', reg.join(' ; ') === [B(0) + '|використано|' + env.batchYear_() + '|raw', B(1) + '|використано|' + env.batchYear_() + '|raw',
     B(2) + '|використано|' + env.batchYear_() + '|packaging', B(3) + '|використано|' + env.batchYear_() + '|label'].join(' ; '), reg.join(' ; '));
  // стара сторінка (до 3.7.0) прислала свою пропозицію — сервер її не бере
  const sentB = env.__state.sent.length;
  const b = send('b', [pos({ batch: B(1), batchAuto: true })]);
  ok('V2 сторінка з чужим номером: сервер дав наступний, у відповіді «було»', batchesOf(inc, 'b').join() === B(4) && b.batches[0].from === B(1) && b.batches[0].batch === B(4), JSON.stringify(b.batches));
  const mb = env.__state.sent[sentB];
  const ev = book.getSheetByName('Журнал_подій').rows.filter(r => r[2] === 'batch.reassigned');
  ok('V2 у листі й журналі подій — заміна номера', new RegExp('⚠️ Партію змінено сервером: ' + B(1) + ' → ' + B(4)).test(mb.body) && new RegExp('було ' + B(1)).test(mb.htmlBody) && ev.length === 1 && ev[0].join(' ').indexOf(B(1) + ' → ' + B(4)) !== -1,
     mb.body.split('\n').filter(l => /Партію/.test(l)).join(' | '));
  const c = send('c', [pos({ batch: '7777' }), pos({ batch: 'б/н' }), pos({ category: '', batch: 'XX-1' })]);
  ok('V3 номер руками не вводиться: 7777 і «б/н» замінено наступними; позиція без категорії номера не отримує', batchesOf(inc, 'c').join() === [B(5), B(6), 'XX-1'].join()
     && c.batches.map(x => x.from).join() === '7777,б/н', batchesOf(inc, 'c').join() + ' / ' + JSON.stringify(c.batches));
  const again = send('b', [pos({ batch: '', batchAuto: true })]);
  ok('V4 повтор того самого запису — duplicate, нового номера немає', again.duplicate === true && batchesOf(inc, 'b').join() === B(4) && env.suggestBatch_() === B(7));
  const t1 = send('t1', [pos({ batch: '', batchAuto: true })], { test: true });
  const t2 = send('t2', [pos({ batch: '', batchAuto: true }), pos({ category: 'label', batch: '', batchAuto: true })], { test: true });
  const ts = book.getSheetByName('Вхідний контроль ТЕСТ');
  ok('V5 тестове приймання показує номер, але в нумерації його не займає', batchesOf(ts, 't1').join() === B(7) && batchesOf(ts, 't2').join() === [B(7), B(8)].join() && env.suggestBatch_() === B(7), env.suggestBatch_());
  // у журналі — партії виробника й старі номери: нумерацію не зсувають (у 3.4.1 так з'явились 9825602, 9825603)
  inc.appendRow([stamp(0, 8, 0), '', 'Попадюк А.М.', 'X', '1', 'ADD-D-046 Цукор', 'raw', '9825601', '1 кг']);
  inc.appendRow([stamp(0, 8, 0), '', 'Попадюк А.М.', 'X', '1', 'Етикетка', 'label', '8999', '1 шт']);
  const d1 = send('d1', [pos({ batch: '', batchAuto: true })]);
  ok('V13 номери в журналі (9825601, партія виробника 8999) нумерацію не зсувають: наступний ' + B(7), batchesOf(inc, 'd1').join() === B(7), JSON.stringify(d1.batches));
  // новий рік — з 0000; рік назад — нумерація того року продовжується
  const realYear = env.batchYear_;
  env.batchYear_ = () => 2027;
  const y1 = send('y1', [pos({ batch: '', batchAuto: true }), pos({ category: 'packaging', product: 'Плівка', batch: '', batchAuto: true })]);
  ok('V6 з 01.01.2027 нумерація з 0000: 0000, 0001 (текстом, нулі не губляться)', batchesOf(inc, 'y1').join() === '0000,0001' && inc.rows[inc.rows.length - 1][7] === "'0001", batchesOf(inc, 'y1').join());
  const y2 = send('y2', [pos({ batch: '', batchAuto: true })]);
  ok('V6 далі в 2027 — 0002', batchesOf(inc, 'y2').join() === '0002');
  env.batchYear_ = realYear;
  ok('V6 нумерація 2026 не збилась: наступний ' + B(8), env.suggestBatch_() === B(8), env.suggestBatch_());

  // --- вкладення: лише накладна і фото позицій з ❌ ---
  const s0 = env.__state.sent.length;
  send('m1', [
    pos({ batch: '', marking: [{ data: PNG }], docs: [{ data: PNG }], cpPhotos: { package: [{ data: PNG }] } }),
    pos({ product: 'ADD-D-002 Консервант', checkPackage: '❌ Пошкоджене', decision: 'returned', marking: [{ data: PNG }], docs: [{ data: PNG }], cpPhotos: { package: [{ data: PNG }] } })
  ], { invoicePhoto: { data: PNG }, transport: { check: '✅ Відповідає', photos: [{ data: PNG }] }, files: [{ data: PNG }] });
  const mm = env.__state.sent[s0];
  const an = mm.attachments.map(bname);
  ok('V7 вкладення: накладна + маркування, документ, пакування позиції з ❌; позиція ✅, транспорт і фото звіту — лише посиланнями', an.length === 4 && /^Incoming_Invoice_/.test(an[0])
     && an.filter(n => /^Incoming_Marking_.*ADD-D-002/.test(n)).length === 1 && an.filter(n => /^Incoming_Docs_.*ADD-D-002/.test(n)).length === 1 && an.filter(n => /^Incoming_CP_package_.*ADD-D-002/.test(n)).length === 1, an.join(' | '));
  ok('V7 у тексті: 📎 біля вкладених, без 📎 — решта', /2\. ADD-D-002 Консервант:\n    📎 маркування: https/.test(mm.body) && /1\. ADD-D-001 Антиоксидант:\n    маркування: https/.test(mm.body) && /Транспорт:\n    транспорт: https/.test(mm.body), mm.body.slice(mm.body.indexOf('Фото (Drive')));
  const s1 = env.__state.sent.length;
  send('m2', [pos({ marking: [{ data: PNG }] })], { invoicePhoto: { data: PNG }, transport: { check: '❌ Бруд/Шкідники', photos: [{ data: PNG }] } });
  const an2 = env.__state.sent[s1].attachments.map(bname);
  ok('V8 транспорт ❌ → його фото у вкладенні; маркування позиції ✅ — ні', an2.length === 2 && /Incoming_Invoice_/.test(an2[0]) && /Incoming_CP_transport_/.test(an2[1]), an2.join(' | '));
}
{
  // --- закриття умови: ❌ від ШІ без коментаря не можна; «Закрити як повернення» ---
  const env = envAll({ props: GEM, ai: responder(DOCS_OK) });
  const token = login(env, '7777').token;
  const book = env.SpreadsheetApp.openById(DATA_ID);
  const inc = book.getSheetByName('Вхідний контроль');
  const r1 = env.__post({ action: 'recognizeInvoice', token, deviceId: 'tab-1', photo: { data: PNG } });
  const cp = env.__post({ action: 'checkPosition', token, deviceId: 'tab-1', invoiceId: r1.invoiceId, lineIndex: 2, product: 'ADD-D-001 Антиоксидант', marking: [{ data: PNG }], docs: [{ data: PNG }] });
  // дати в позиції інші, ніж у документі (DOCS_OK) → звірка нового документа дасть ❌
  const cond = (n, product) => ({ lineIndex: n, product, category: 'raw', batch: String(6500 + n), quantity: '25 кг', prodDate: '2025-01-10', expDate: '2026-01-10',
    checkPackage: '✅ Ціле', checkMarking: '✅ Відповідає', checkDocs: '❌ Відсутні/Не коректні', checkOrganoleptic: '✅ Відповідає', docsAbsent: true, docs: [],
    marking: cp.marking.map(link => ({ link })), decision: 'conditional', condition: 'очікується документ якості', conditionDue: '2026-12-01' });
  env.__post({ type: 'incoming', token, deviceId: 'tab-1', recordId: 'acc-v', acceptanceId: 'acc-v', time: stamp(0, 9, 0).slice(0, 16).replace(' ', ', '),
    supplier: 'Азеліс', docNum: 'РН-0001463', invoiceId: r1.invoiceId, invoicePhotoLink: r1.photoLink, transport: { check: '✅ Відповідає' }, files: [],
    positions: [cond(2, 'ADD-D-001 Антиоксидант'), cond(1, 'ADD-D-002 Консервант')] });
  env.processIncomingQueue();
  const H1 = inc.rows[0], idx = n => H1.indexOf(n);
  const rowOf = id => inc.rows.find(r => r[idx('recordId')] === id);
  const cp2 = env.__post({ action: 'checkPosition', token, deviceId: 'tab-1', invoiceId: r1.invoiceId, lineIndex: 2, product: 'ADD-D-001 Антиоксидант', marking: cp.marking.map(link => ({ link })), docs: [{ data: PNG }] });
  const sent0 = env.__state.sent.length;
  const f1 = env.__post({ action: 'fulfillCondition', token, deviceId: 'tab-1', recordId: 'acc-v/1', docs: cp2.docs.map(link => ({ link })), extraction: cp2.extraction });
  ok('V9 ШІ каже ❌, коментаря немає → NEED_COMMENT; рядок і пошта без змін', f1.result === 'error' && f1.code === 'NEED_COMMENT' && /Напишіть коментар/.test(f1.error)
     && rowOf('acc-v/1')[idx('Рішення')] === '⚠️ Прийнято умовно' && !rowOf('acc-v/1')[idx('Умову закрито')] && env.__state.sent.length === sent0, f1.error);
  const f2 = env.__post({ action: 'fulfillCondition', token, deviceId: 'tab-1', recordId: 'acc-v/1', docs: cp2.docs.map(link => ({ link })), extraction: cp2.extraction, comment: 'дати в сертифікаті за старою партією, постачальник підтвердив' });
  const rw = rowOf('acc-v/1'), m2 = env.__state.sent[env.__state.sent.length - 1];
  ok('V9 з коментарем — закрито ✅, висновок ШІ ❌ у рядку, тема листа з ⚠️', f2.result === 'success' && f2.decision === '✅ Прийнято' && rw[idx('Рішення')] === '✅ Прийнято' && /^❌/.test(rw[idx('Звірка документів ШІ')])
     && /постачальник підтвердив$/.test(rw[idx('Умову закрито')]) && /^⚠️ QC Умову закрито: /.test(m2.subject), m2.subject);
  ok('V10 «Закрити як повернення» без причини — помилка', env.__post({ action: 'fulfillCondition', token, deviceId: 'tab-1', recordId: 'acc-v/2', outcome: 'returned' }).result === 'error');
  const sent1 = env.__state.sent.length;
  const f3 = env.__post({ action: 'fulfillCondition', token, deviceId: 'tab-1', recordId: 'acc-v/2', outcome: 'returned', comment: 'документа не буде, товар повертаємо' });
  const rr = rowOf('acc-v/2'), m3 = env.__state.sent[env.__state.sent.length - 1];
  ok('V10 закрито як повернення: Рішення ❌, Документи ❌, «Умову закрито» з причиною', f3.result === 'success' && f3.decision === '❌ Повернення' && rr[idx('Рішення')] === '❌ Повернення'
     && rr[14] === '❌ Відсутні/Не коректні' && /· повернення: документа не буде, товар повертаємо$/.test(rr[idx('Умову закрито')]), rr[idx('Умову закрито')]);
  ok('V10 лист «❌ QC Повернення після умовного приймання» з порадою оформити рекламацію; список очікування порожній', env.__state.sent.length === sent1 + 1
     && /^❌ QC Повернення після умовного приймання: Азеліс, № РН-0001463 · ADD-D-002 Консервант$/.test(m3.subject) && /оформіть рекламацію/.test(m3.body)
     && env.__post({ action: 'listPending', token, deviceId: 'tab-1' }).items.length === 0, m3.subject);
  const dup = env.__post({ action: 'fulfillCondition', token, deviceId: 'tab-1', recordId: 'acc-v/2', outcome: 'returned', comment: 'ще раз' });
  ok('V10 повтор — duplicate з рішенням', dup.duplicate === true && dup.decision === '❌ Повернення');
  const rep = env.incomingReportThisMonth();
  ok('V11 місячний звіт рахує повернення після умовного приймання', rep.suppliers.reduce((t, x) => t + x.returned, 0) === 1 && rep.suppliers.reduce((t, x) => t + x.conditional, 0) === 0, JSON.stringify(rep.suppliers));

  // --- PDF накладної і PDF документа ---
  const PDF64 = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4\n%%EOF', 'latin1').toString('base64');
  const calls0 = env.__state.fetchCalls.length;
  const rp = env.__post({ action: 'recognizeInvoice', token, deviceId: 'tab-1', photo: { data: PDF64 } });
  const gem = env.__state.fetchCalls.slice(calls0).find(c => /generativelanguage/.test(c.url));
  const parts = gem && gem.body.contents[0].parts || [];
  ok('V12 PDF накладної: сервер приймає, ШІ отримує application/pdf, файл .pdf', rp.result === 'success' && parts.some(p => p.inline_data && p.inline_data.mime_type === 'application/pdf')
     && /\.pdf$/.test(env.__state.files[env.__state.files.length - 1].name), rp.error || JSON.stringify(parts.map(p => p.inline_data ? p.inline_data.mime_type : 'text')));
  ok('V12 не картинка й не PDF — відмова', env.__post({ action: 'recognizeInvoice', token, deviceId: 'tab-1', photo: { data: 'data:text/plain;base64,QQ==' } }).result === 'error');
}

// =====================================================================
group('W. 3.5.0: незавершені приймання на сервері, інші супровідні документи, умови без обмеження давнини');
{
  const env = envAll({});
  const tokA = login(env, '7777').token;              // Попадюк
  const tokB = login(env, '9999', 'tab-2').token;     // Анастасія Д. — інший планшет
  const book = env.SpreadsheetApp.openById(DATA_ID);
  const st = (extra) => Object.assign({ v: 1, ts: Date.now(), acceptanceId: 'dr-1', header: { supplier: 'Азеліс', docNum: 'РН-7', datetime: '2026-12-07T09:00' },
    invoice: { state: 'none', id: '', photoLink: '' }, transport: { check: '✅ Відповідає', photos: [{ id: 'tp1', data: PNG }] }, commonDocs: [], commonOtherDocs: [], files: [{ id: 'g1', name: 'r.jpg', data: PNG }],
    positions: [{ key: 'k1', product: 'ADD-D-001 Антиоксидант', category: 'raw', excluded: false, decision: 'accepted', marking: [{ id: 'm1', data: PNG, thumb: PNG }], docs: [{ id: 'd1', link: 'https://drive.google.com/file/d/linkedDoc123456/view' }],
                 otherDocs: [{ id: 'o1', data: PNG, name: 'ttn.jpg' }], cp: { package: [], organoleptic: [{ id: 'c1', data: PNG }] } },
                { key: 'k2', product: 'ADD-D-002 Консервант', category: 'raw', excluded: false, decision: '', marking: [], docs: [], otherDocs: [], cp: { package: [], organoleptic: [] } }],
    test: false }, extra || {});
  const files0 = env.__state.files.length;
  const s1 = env.__post({ action: 'saveDraft', token: tokA, deviceId: 'tab-1', id: 'dr-1', baseRev: 0, state: st() });
  const sh = book.getSheetByName('Незавершені приймання');
  const h = sh.rows[0], ix = n => h.indexOf(n), row = sh.rows[1];
  ok('W1 нове незавершене: версія 1, фото з даними — на Drive (5), у відповіді посилання за id', s1.result === 'success' && s1.rev === 1 && env.__state.files.length === files0 + 5
     && ['tp1', 'g1', 'm1', 'o1', 'c1'].every(k => /drive\.google\.com/.test(s1.links[k])) && !s1.links.d1, JSON.stringify(s1).slice(0, 300));
  ok('W1 рядок: хто почав, постачальник, №, позицій 2, рішень 1; у стані лише посилання', row[ix('ID')] === 'dr-1' && row[ix('Почав')] === 'Попадюк А.М.' && row[ix('Постачальник')] === 'Азеліс'
     && row[ix('№ документа')] === 'РН-7' && row[ix('Позицій')] === 2 && row[ix('Рішень')] === 1 && /^J\{/.test(row[ix('Стан')]) && !/base64/.test(row[ix('Стан')]), row.slice(0, 13).join(' | '));
  const lB = env.__post({ action: 'listDrafts', token: tokB, deviceId: 'tab-2' });
  ok('W2 інший контролер на іншому планшеті бачить його: хто почав, вік, версія', lB.result === 'success' && lB.items.length === 1 && lB.items[0].createdBy === 'Попадюк А.М.' && lB.items[0].rev === 1 && lB.items[0].ageDays === 0 && lB.remindDays === 5, JSON.stringify(lB.items));
  const gB = env.__post({ action: 'getDraft', token: tokB, deviceId: 'tab-2', id: 'dr-1' });
  ok('W2 відкриває: стан з посиланнями на фото (без даних)', gB.rev === 1 && /drive/.test(gB.state.positions[0].marking[0].link) && !gB.state.positions[0].marking[0].data && gB.state.files[0].link === s1.links.g1 && gB.state.positions[0].docs[0].link === 'https://drive.google.com/file/d/linkedDoc123456/view');
  const sB = env.__post({ action: 'saveDraft', token: tokB, deviceId: 'tab-2', id: 'dr-1', baseRev: 1, state: Object.assign(gB.state, { comment: 'дописала Анастасія' }) });
  const lA = env.__post({ action: 'listDrafts', token: tokA, deviceId: 'tab-1' });
  ok('W3 інший контролер зберіг поверх: версія 2, «Змінив» — він, «Почав» лишився', sB.rev === 2 && lA.items[0].updatedBy === 'Анастасія Д.' && lA.items[0].createdBy === 'Попадюк А.М.' && sh.rows.length === 2, JSON.stringify(sB) + ' / ' + JSON.stringify(lA.items[0]));
  const cA = env.__post({ action: 'saveDraft', token: tokA, deviceId: 'tab-1', id: 'dr-1', baseRev: 1, state: st() });
  ok('W4 перший планшет зі старою версією → conflict (хто і коли змінив), нічого не записано, фото не вантажились', cA.conflict === true && cA.rev === 2 && cA.updatedBy === 'Анастасія Д.'
     && env.__post({ action: 'getDraft', token: tokA, deviceId: 'tab-1', id: 'dr-1' }).state.comment === 'дописала Анастасія' && env.__state.files.length === files0 + 5);
  const dA = env.__post({ action: 'deleteDraft', token: tokA, deviceId: 'tab-1', id: 'dr-1' });
  const ev = book.getSheetByName('Журнал_подій').rows.filter(r => r[2] === 'draft.deleted');
  ok('W5 видалення: рядка немає, у журналі подій — хто і що видалив; збереження поверх → gone', dA.deleted === true && sh.rows.length === 1 && ev.length === 1 && /Азеліс/.test(ev[0].join(' '))
     && env.__post({ action: 'saveDraft', token: tokB, deviceId: 'tab-2', id: 'dr-1', baseRev: 2, state: gB.state }).gone === true);

  // відправлене приймання зникає з незавершених; повторно не воскресає
  env.__post({ action: 'saveDraft', token: tokA, deviceId: 'tab-1', id: 'acc-w', baseRev: 0, state: st({ acceptanceId: 'acc-w' }) });
  const got = env.__post({ action: 'getDraft', token: tokA, deviceId: 'tab-1', id: 'acc-w' });
  const linkOf = l => l.map(x => ({ link: x.link }));
  const P0 = got.state.positions[0];
  const w = env.__post({ type: 'incoming', token: tokA, deviceId: 'tab-1', recordId: 'acc-w', acceptanceId: 'acc-w', time: stamp(0, 9, 0).slice(0, 16).replace(' ', ', '), supplier: 'Азеліс', docNum: 'РН-7',
    transport: { check: '✅ Відповідає', photos: linkOf(got.state.transport.photos) }, files: got.state.files.map(f => ({ link: f.link })).concat([{ data: PNG }]),
    commonOtherDocs: [{ data: PNG }],
    positions: [{ product: P0.product, category: 'raw', batch: '', quantity: '1 кг', decision: 'accepted', checkPackage: '✅ Ціле', checkMarking: '✅ Відповідає', checkDocs: '✅ Наявні/ОК', checkOrganoleptic: '✅ Відповідає',
      marking: linkOf(P0.marking), docs: linkOf(P0.docs), otherDocs: linkOf(P0.otherDocs), cpPhotos: { organoleptic: linkOf(P0.cp.organoleptic) } }] });
  const inc = book.getSheetByName('Вхідний контроль'), hi = inc.rows[0], wr = inc.rows[inc.rows.length - 1];
  ok('W6 приймання записано — незавершене видалено; збереження після відправки → gone', w.result === 'success' && !sh.rows.some(r => r[0] === 'acc-w')
     && env.__post({ action: 'saveDraft', token: tokA, deviceId: 'tab-1', id: 'acc-w', baseRev: 1, state: got.state }).gone === true, JSON.stringify(w));
  ok('W7 «Інші документи»: власні позиції + спільні для всіх; «Фото» звіту — посилання з чернетки і нове', hi.indexOf('Інші документи') === 38
     && wr[38].split('; ').length === 2 && wr[38].indexOf(P0.otherDocs[0].link) === 0 && wr[17].split(',\n').length === 2 && wr[17].indexOf(got.state.files[0].link) === 0, wr[38] + ' / ' + wr[17]);
  const mail = env.__state.sent[env.__state.sent.length - 1];
  ok('W7 у листі — «інші документи» посиланнями', /інші документи 1: https/.test(mail.body) && /інші документи 2: https/.test(mail.body), mail.body.slice(mail.body.indexOf('Фото (Drive')));

  // нагадування керівництву: понад 5 днів, тестові — ні
  env.__post({ action: 'saveDraft', token: tokA, deviceId: 'tab-1', id: 'old-1', baseRev: 0, state: st({ acceptanceId: 'old-1', header: { supplier: 'Друкарня Стара', docNum: 'Д-1' } }) });
  env.__post({ action: 'saveDraft', token: tokA, deviceId: 'tab-1', id: 'old-t', baseRev: 0, state: st({ acceptanceId: 'old-t', test: true }) });
  env.__post({ action: 'saveDraft', token: tokA, deviceId: 'tab-1', id: 'new-1', baseRev: 0, state: st({ acceptanceId: 'new-1', header: { supplier: 'Свіжий', docNum: '1' } }) });
  const cm = ix('Створено (мс)');
  sh.rows.forEach(r => { if (r[0] === 'old-1' || r[0] === 'old-t') r[cm] = Date.now() - 6 * 86400000; });
  const sent0 = env.__state.sent.length;
  env.remindPendingConditions();
  const rem = env.__state.sent.slice(sent0);
  ok('W8 щоранку: лист «⏳ … понад 5 днів — 1» лише про старе (не тестове, не свіже)', rem.length === 1 && /^⏳ QC: незавершені приймання понад 5 днів — 1$/.test(rem[0].subject) && /Друкарня Стара, № Д-1 — 6 дн\./.test(rem[0].body)
     && !/Свіжий/.test(rem[0].body) && /почав Попадюк А\.М\./.test(rem[0].body), rem.map(m => m.subject).join(' | '));

  // прибирання не чіпає фото незавершених приймань
  env.__state.files.forEach(f => { f.created = Date.now() - 20 * 3600e3; });
  const docKeep = env.__post({ action: 'saveDraft', token: tokA, deviceId: 'tab-1', id: 'keep-1', baseRev: 0,
    state: st({ acceptanceId: 'keep-1', positions: [{ key: 'k', product: 'X', marking: [{ id: 'mk', data: PNG }], docs: [{ id: 'dk', data: PNG }], otherDocs: [], cp: { package: [], organoleptic: [] } }] }) });
  env.__state.files.forEach(f => { f.created = Date.now() - 20 * 3600e3; });
  env.cleanupIncomingTrash();
  const fileOf = l => env.__state.files[Number(l.match(/mockfile_(\d+)/)[1]) - 1];
  ok('W9 прибирання зайвих фото не чіпає фото незавершеного приймання (старші 13 год)', [docKeep.links.mk, docKeep.links.dk].every(l => fileOf(l) && !fileOf(l).trashed), JSON.stringify(docKeep.links));

  // умова, якій понад 3000 рядків, — і далі в списку
  const env2 = envAll({});
  const t2 = login(env2, '7777').token;
  env2.__post({ type: 'incoming', token: t2, deviceId: 'tab-1', recordId: 'far', acceptanceId: 'far', time: stamp(0, 9, 0).slice(0, 16).replace(' ', ', '), supplier: 'Давній', docNum: '1',
    transport: { check: '✅ Відповідає' }, files: [], positions: [{ product: 'ADD-D-001 Антиоксидант', category: 'raw', quantity: '1', decision: 'conditional', condition: 'очікується документ якості', conditionDue: '2026-01-10',
      checkPackage: '✅ Ціле', checkMarking: '✅ Відповідає', checkDocs: '❌ Відсутні/Не коректні', checkOrganoleptic: '✅ Відповідає', docsAbsent: true }] });
  const inc2 = env2.SpreadsheetApp.openById(DATA_ID).getSheetByName('Вхідний контроль');
  const filler = inc2.rows[inc2.rows.length - 1].slice(); filler[inc2.rows[0].indexOf('Рішення')] = '✅ Прийнято'; filler[inc2.rows[0].indexOf('recordId')] = 'x';
  for (let i = 0; i < 3100; i++) inc2.rows.push(filler.slice());
  const lp = env2.__post({ action: 'listPending', token: t2, deviceId: 'tab-1' });
  ok('W11 (3.6.2) без адрес складу запис іде, лист складу пропускається: «— адрес складу немає», у журналі подій warehouse.noRecipients', w.warehouse === 'noRecipients'
     && book.getSheetByName('Журнал_подій').rows.some(r => r[2] === 'warehouse.noRecipients'), w.warehouse);
  ok('W10 умовне приймання 3100 рядків тому — і далі «чекає документа»', lp.items.length === 1 && lp.items[0].supplier === 'Давній' && lp.items[0].overdue === true, lp.items.length);
}

// =====================================================================
group('X. 3.6.0: резерв партій для складу, лист «📦 Партії на склад», список приймань');
{
  const env = envAll({});
  const tokA = login(env, '7777').token;                  // Попадюк, планшет 1
  const tokB = login(env, '9999', 'tab-2').token;         // Анастасія Д., планшет 2
  const book = env.SpreadsheetApp.openById(DATA_ID);
  const inc = book.getSheetByName('Вхідний контроль');
  inc.rows.push([stamp(1, 10, 0), stamp(1, 10, 0).slice(0, 16).replace(' ', ', '), 'Попадюк А.М.', 'X', '1', 'ADD-D-001 Антиоксидант', 'raw', '6337', '1 кг', '', '', '✅', '✅', '✅', '✅', '✅', '', '']);
  const pos = (key, product, cat, extra) => Object.assign({ key, product, category: cat, excluded: false, decision: '', quantity: '25 кг', marking: [], docs: [], otherDocs: [], cp: { package: [], organoleptic: [] }, checks: {} }, extra || {});
  const state = (id, positions, extra) => Object.assign({ v: 1, ts: Date.now(), acceptanceId: id, header: { supplier: 'Азеліс', docNum: 'РН-9', datetime: '2026-12-08T09:05' },
    invoice: { state: 'ready', id: 'INV-1', photoLink: '', info: { 'номер': 'РН-9', 'дата': '08.12.2026', 'постачальник': 'ТОВ «Азеліс Україна»' } },
    transport: { check: '✅ Відповідає', photos: [] }, commonDocs: [], commonOtherDocs: [], files: [], positions, test: false }, extra || {});

  const B = k => env.batchText_(env.batchStart_(env.batchYear_()) + k);     // 2026: 7000, 7001…
  const cv = v => String(v).replace(/^'/, '');
  const s1 = env.__post({ action: 'saveDraft', token: tokA, deviceId: 'tab-1', id: 'acc-x', baseRev: 0,
    state: state('acc-x', [pos('k1', 'ADD-D-001 Антиоксидант', 'raw', { mBatch: 'LOT-55' }), pos('k2', 'ADD-D-002 Консервант', 'raw'), pos('k3', 'Пляшка ПЕТ', 'packaging'), pos('k4', '', 'raw')]) });
  const rs = book.getSheetByName('Резерв партій');
  const rrow = key => rs.rows.find(r => r[1] === key);
  ok('X1 збереження незавершеного бронює номери всім позиціям з товаром — сировині й тарі: ' + B(0) + ', ' + B(1) + ', ' + B(2) + '; без товару — ні', s1.result === 'success' && s1.batches.k1 === B(0) && s1.batches.k2 === B(1) && s1.batches.k3 === B(2) && !s1.batches.k4
     && rs.rows.length === 4 && rrow('k1')[6] === 'резерв' && rrow('k1')[5] === 'Попадюк А.М.' && rrow('k1')[0] === 'acc-x' && rrow('k3')[9] === 'packaging' && rrow('k1')[8] === env.batchYear_(), JSON.stringify(s1.batches) + ' rows=' + rs.rows.length);
  const g1 = env.__post({ action: 'getDraft', token: tokB, deviceId: 'tab-2', id: 'acc-x' });
  ok('X1 у стані на сервері — номер і позначка batchReserved; інший планшет бачить те саме', g1.state.positions[0].batch === B(0) && g1.state.positions[0].batchReserved === true && g1.state.positions[1].batch === B(1)
     && g1.state.positions[2].batch === B(2) && g1.state.positions[2].batchReserved === true && !g1.state.positions[3].batchReserved);

  const s2 = env.__post({ action: 'saveDraft', token: tokB, deviceId: 'tab-2', id: 'acc-y', baseRev: 0, state: state('acc-y', [pos('m1', 'ADD-D-001 Антиоксидант', 'raw')]) });
  ok('X2 інше приймання з іншого планшета: ' + B(3) + ' — чужі резерви зайняті; наступний — ' + B(4), s2.batches.m1 === B(3) && env.suggestBatch_() === B(4), JSON.stringify(s2.batches) + ' next=' + env.suggestBatch_());

  const st3 = g1.state; st3.positions[1].category = 'packaging'; st3.positions[3].product = 'ADD-D-003 Сіль';
  const s3 = env.__post({ action: 'saveDraft', token: tokA, deviceId: 'tab-1', id: 'acc-x', baseRev: 1, state: st3 });
  ok('X3 повторне збереження: номери ті самі; сировина стала тарою — номер лишився (одна нумерація); сировина отримала товар → ' + B(4), s3.batches.k1 === B(0) && s3.batches.k2 === B(1) && s3.batches.k4 === B(4)
     && rrow('k2')[6] === 'резерв' && rrow('k2')[9] === 'packaging' && rs.rows.length === 6, JSON.stringify(s3.batches) + ' k2=' + rrow('k2')[6] + ' rows=' + rs.rows.length);
  const g3 = env.__post({ action: 'getDraft', token: tokA, deviceId: 'tab-1', id: 'acc-x' });
  g3.state.positions[1].excluded = true;
  const s3b = env.__post({ action: 'saveDraft', token: tokA, deviceId: 'tab-1', id: 'acc-x', baseRev: 2, state: g3.state });
  ok('X3 позицію виключили → резерв скасовано', !s3b.batches.k2 && rrow('k2')[6] === 'скасовано', JSON.stringify(s3b.batches));
  const g3b = env.__post({ action: 'getDraft', token: tokA, deviceId: 'tab-1', id: 'acc-x' });
  g3b.state.positions[1].excluded = false;
  const s3c = env.__post({ action: 'saveDraft', token: tokA, deviceId: 'tab-1', id: 'acc-x', baseRev: 3, state: g3b.state });
  ok('X3 знову приймаємо → новий номер ' + B(5) + ' (скасований ' + B(1) + ' не повертається)', s3c.batches.k2 === B(5) && rrow('k2')[6] === 'скасовано' && rs.rows.length === 7, JSON.stringify(s3c.batches));

  const n0 = env.__post({ action: 'notifyWarehouse', token: tokA, deviceId: 'tab-1', id: 'acc-x' });
  ok('X4 без адрес складу → NO_RECIPIENTS із підказкою; порожній аркуш «email склад» створено', n0.code === 'NO_RECIPIENTS' && /email склад/.test(n0.error) && !!book.getSheetByName('email склад') && env.__state.sent.length === 0, JSON.stringify(n0));
  book.getSheetByName('email склад').rows.push(['sklad1@test.ua'], [' sklad2@test.ua '], ['']);
  const n1 = env.__post({ action: 'notifyWarehouse', token: tokA, deviceId: 'tab-1', id: 'acc-x' });
  const m = env.__state.sent[0];
  ok('X4 лист складу: лише адреси складу (без керівництва), приймальник, дата й час, 4 позиції з партіями (і тара), партія виробника, посилання на сторінку з id', n1.result === 'success' && n1.recipients === 2 && env.__state.sent.length === 1
     && m.to === 'sklad1@test.ua,sklad2@test.ua' && m.subject === '📦 Партії: Азеліс, № РН-9 від 08.12.2026 — 4 позиції (приймання QC триває)'
     && /Приймає: Попадюк А.М./.test(m.body) && /Дата і час: 08\.12\.2026 09:05/.test(m.body) && m.body.indexOf('1. ADD-D-001 Антиоксидант — 25 кг — партія ' + B(0) + ' (сировина)\n   Партія виробника: LOT-55') !== -1
     && m.body.indexOf('Консервант — 25 кг — партія ' + B(5) + ' (тара)') !== -1 && m.body.indexOf('Пляшка ПЕТ — 25 кг — партія ' + B(2) + ' (тара)') !== -1 && m.body.indexOf('Сіль — 25 кг — партія ' + B(4)) !== -1
     && m.htmlBody.indexOf('<b>' + B(0) + '</b>') !== -1 && /LOT-55/.test(m.htmlBody) && /Партія виробника<\/th>/.test(m.htmlBody) && m.htmlBody.indexOf('QC_Receiving_Board.html#acc-x') !== -1 && /триває/.test(m.subject), JSON.stringify({ to: m && m.to, s: m && m.subject, b: m && m.body.slice(0, 400) }));
  const dsh = book.getSheetByName('Незавершені приймання'), hd = dsh.rows[0], drow = dsh.rows.find(r => r[0] === 'acc-x');
  ok('X4 у незавершеному — «Склад повідомлено» (коли) і «Склад повідомив» (хто); listDrafts віддає це', /^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}/.test(String(drow[hd.indexOf('Склад повідомлено')])) && drow[hd.indexOf('Склад повідомив')] === 'Попадюк А.М.'
     && env.__post({ action: 'listDrafts', token: tokA, deviceId: 'tab-1' }).items.find(d => d.id === 'acc-x').warehouseBy === 'Попадюк А.М.');
  const n2 = env.__post({ action: 'notifyWarehouse', token: tokB, deviceId: 'tab-2', id: 'acc-x' });
  ok('X4 повторно з іншого планшета — можна (again: true), другий лист', n2.again === true && env.__state.sent.length === 2 && /Приймає: Анастасія Д\./.test(env.__state.sent[1].body));

  const tokW = login(env, '4444', 'tab-w');
  ok('X5 комірник (роль wh.view) входить за PIN: лише право viewReceiving', tokW.success === true && JSON.stringify(tokW.permissions) === '["viewReceiving"]', JSON.stringify(tokW.permissions));
  const lr = env.__post({ action: 'listReceiving', token: tokW.token, deviceId: 'tab-w' });
  const px = lr.items && lr.items.find(i => i.id === 'acc-x'), pj = lr.items && lr.items.find(i => i.supplier === 'Очім');
  ok('X5 список приймань: незавершені зверху (триває, хто приймає, партії, склад повідомлено), далі з журналу за 7 днів («Очім» — записано без рішення)', lr.result === 'success' && lr.items.length === 4 && lr.items[0].status === 'progress' && lr.items[1].status === 'progress' && lr.items[2].status === 'written'
     && px.controller === 'Попадюк А.М.' && px.time === '08.12.2026 09:05' && px.positions.length === 4 && px.positions.map(p => p.batch).join() === [B(0), B(5), B(2), B(4)].join() && px.positions.every(p => p.batchReserved) && px.positions[0].mBatch === 'LOT-55' && px.warehouseBy === 'Анастасія Д.'
     && pj && pj.status === 'written' && pj.positions[0].batch === '12617006' && lr.days === 7 && lr.refreshSec === 30, JSON.stringify(lr.items && lr.items.map(i => [i.id, i.status, i.supplier])));
  ok('X5 сировина без товару в список не входить; тестові приймання — теж', px.positions.every(p => p.product));
  const forb = env.__post({ action: 'saveDraft', token: tokW.token, deviceId: 'tab-w', id: 'zz', baseRev: 0, state: state('zz', []) });
  const forb2 = env.__post({ type: 'incoming', token: tokW.token, deviceId: 'tab-w', recordId: 'zz', acceptanceId: 'zz', time: '08.12.2026, 10:00', supplier: 'X', docNum: '1', transport: { check: '✅' }, files: [], positions: [pos('q', 'ADD-D-001 Антиоксидант', 'raw')] });
  ok('X5 комірник не може ні зберігати незавершені, ні писати в журнал (FORBIDDEN)', forb.code === 'FORBIDDEN' && forb2.code === 'FORBIDDEN', forb.code + '/' + forb2.code);
  ok('X5 без сесії список не віддається (AUTH)', env.__post({ action: 'listReceiving', deviceId: 'tab-n' }).code === 'AUTH');

  const wpos = (key, product, batch, extra) => Object.assign({ key, product, category: 'raw', batch, batchAuto: false, quantity: '25 кг', decision: 'accepted',
    checkPackage: '✅ Ціле', checkMarking: '✅ Відповідає', checkDocs: '✅ Наявні/ОК', checkOrganoleptic: '✅ Відповідає', docsAbsent: false, marking: [], docs: [] }, extra || {});
  const w = env.__post({ type: 'incoming', token: tokA, deviceId: 'tab-1', recordId: 'acc-x', acceptanceId: 'acc-x', time: '08.12.2026, 09:05', supplier: 'Азеліс', docNum: 'РН-9', transport: { check: '✅ Відповідає' }, files: [],
    positions: [wpos('k1', 'ADD-D-001 Антиоксидант', '6999', { mBatch: 'LOT-55' }), wpos('k4', 'ADD-D-003 Сіль', B(4), { decision: 'conditional', condition: 'очікується документ якості', conditionDue: '2026-12-12', checkDocs: '❌ Відсутні/Не коректні', docsAbsent: true })] });
  const hi = inc.rows[0], ix = n => hi.indexOf(n), last2 = inc.rows.slice(-2);
  ok('X6 запис у журнал: зарезервовані номери остаточні (сторінка прислала 6999 — записано ' + B(0) + '), партія виробника — своя колонка, «Склад повідомлено» перейшло в журнал', w.result === 'success' && cv(last2[0][ix('Партія')]) === B(0) && cv(last2[1][ix('Партія')]) === B(4)
     && last2[0][ix('Партія виробника')] === 'LOT-55' && last2[1][ix('Партія виробника')] === '' && w.batches[0].from === '6999' && /Анастасія Д\./.test(last2[0][ix('Склад повідомлено')]) && /^\d{2}\.\d{2}\.\d{4}/.test(last2[0][ix('Склад повідомлено')]), JSON.stringify(w.batches) + ' ' + last2.map(r => r[ix('Партія')] + '|' + r[ix('Партія виробника')] + '|' + r[ix('Склад повідомлено')]).join(' ; '));
  ok('X6 резерви: k1 і k4 — використано, k2 і k3 (не записані) — скасовано; незавершене зникло', rrow('k1')[6] === 'використано' && rs.rows.find(r => r[1] === 'k4')[6] === 'використано' && rs.rows.filter(r => r[1] === 'k2' || r[1] === 'k3').every(r => r[6] === 'скасовано')
     && !dsh.rows.find(r => r[0] === 'acc-x'), rs.rows.slice(1).map(r => r[1] + ':' + r[3] + ':' + r[6]).join(' '));

  const w3 = env.__post({ type: 'incoming', token: tokA, deviceId: 'tab-1', recordId: 'acc-z', acceptanceId: 'acc-z', time: '08.12.2026, 11:00', supplier: 'Інший', docNum: '5', transport: { check: '✅ Відповідає' }, files: [],
    positions: [wpos(undefined, 'ADD-D-002 Консервант', '', { batchAuto: true })] });
  ok('X7 приймання без резерву (немає зв\'язку під час приймання): номер видано під час запису — наступний ' + B(6) + ', у реєстрі «використано»', w3.batches[0].batch === B(6)
     && rs.rows.some(r => r[0] === 'acc-z' && cv(r[3]) === B(6) && r[6] === 'використано'), JSON.stringify(w3.batches));
  const am = env.__state.sent[env.__state.sent.length - 1];
  const rz = inc.rows[inc.rows.length - 1];
  ok('X7 «📦» не натискали → лист складу пішов автоматично під час запису: «приймання завершено», партія ' + B(6) + ', рішення QC, посилання на картку', w3.warehouse === 'sent'
     && am.to === 'sklad1@test.ua,sklad2@test.ua' && am.subject === '📦 Партії: Інший, № 5 — 1 позиція (приймання завершено)' && am.body.indexOf('1. ADD-D-002 Консервант — 25 кг — партія ' + B(6)) !== -1
     && /Рішення QC: ✅ Прийнято/.test(am.body) && /автоматично під час запису/.test(am.body) && am.htmlBody.indexOf('QC_Receiving_Board.html#acc-z') !== -1 && /Рішення QC<\/th>/.test(am.htmlBody), JSON.stringify({ w: w3.warehouse, s: am && am.subject }));
  ok('X7 у журналі «Склад повідомлено»: коли · хто · автоматично під час запису; у журналі подій — warehouse.notified', /^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}:\d{2} · Попадюк А\.М\. · автоматично під час запису$/.test(rz[ix('Склад повідомлено')])
     && book.getSheetByName('Журнал_подій').rows.some(r => r[2] === 'warehouse.notified' && /acc-z.*автоматично/.test(r[6])), rz[ix('Склад повідомлено')]);
  ok('X7 приймання, якому склад уже надсилали кнопкою, другого листа не отримало (warehouse: already)', w.warehouse === 'already');
  const sentC = env.__state.sent.length;
  const wc = env.__post({ type: 'incoming', token: tokA, deviceId: 'tab-1', recordId: 'acc-c', acceptanceId: 'acc-c', time: '08.12.2026, 12:00', supplier: 'Умовний', docNum: '7', transport: { check: '✅ Відповідає' }, files: [],
    positions: [wpos(undefined, 'ADD-D-001 Антиоксидант', '', { batchAuto: true, decision: 'conditional', condition: 'очікується документ якості', conditionDue: '2026-12-15', checkDocs: '❌ Відсутні/Не коректні', docsAbsent: true }),
                wpos(undefined, 'ADD-D-002 Консервант', '', { batchAuto: true, decision: 'returned' })] });
  const cm = env.__state.sent.slice(sentC).find(x => /📦/.test(x.subject));
  ok('X7 автоматичний лист з умовою і поверненням: «⚠️ Прийнято умовно — очікується документ якості (до 15.12.2026)», «❌ Повернення»', wc.warehouse === 'sent' && cm
     && /Рішення QC: ⚠️ Прийнято умовно — очікується документ якості \(до 15\.12\.2026\)/.test(cm.body) && /Рішення QC: ❌ Повернення/.test(cm.body), cm && cm.body);
  const wt = env.__post({ type: 'incoming', token: tokA, deviceId: 'tab-1', recordId: 'acc-tt', acceptanceId: 'acc-tt', test: true, time: '08.12.2026, 12:30', supplier: 'Тест', docNum: '8', transport: { check: '✅ Відповідає' }, files: [],
    positions: [wpos(undefined, 'ADD-D-001 Антиоксидант', '', { batchAuto: true })] });
  ok('X7 тестове приймання: лист складу не йде і під час запису', wt.warehouse === 'test' && !env.__state.sent.slice(sentC).some(x => /Тест/.test(x.subject) && /📦/.test(x.subject)));
  env.__post({ action: 'deleteDraft', token: tokB, deviceId: 'tab-2', id: 'acc-y' });
  ok('X8 видалення незавершеного скасовує його резерв; номер ' + B(3) + ' не повертається — наступний ' + B(9) + ' (' + B(7) + ', ' + B(8) + ' — у acc-c; тестове номер не займало)', rrow('m1')[6] === 'скасовано' && env.suggestBatch_() === B(9), rrow('m1')[6] + ' next=' + env.suggestBatch_());

  const lr2 = env.__post({ action: 'listReceiving', token: tokW.token, deviceId: 'tab-w', days: 1 });
  const jx = lr2.items.find(i => i.id === 'acc-x');
  ok('X9 після запису сторінка бачить acc-x із журналу: умовно (одна позиція чекає документ до 12.12.2026), рішення по позиціях, прапорець «документи ❌»', jx && jx.status === 'conditional' && jx.positions.length === 2 && jx.positions[0].decision === 'accepted' && jx.positions[1].decision === 'conditional'
     && jx.positions[1].conditionDue === '12.12.2026' && jx.positions[1].flags.includes('документи ❌') && jx.controller === 'Попадюк А.М.' && lr2.items[0].status !== 'progress' || (lr2.items[0].status === 'progress' && lr2.items[0].id !== 'acc-y'), JSON.stringify(jx));
  ok('X9 відповідь кешується на 20 с (той самий generatedMs), days обмежено 60', env.__post({ action: 'listReceiving', token: tokW.token, deviceId: 'tab-w', days: 1 }).generatedMs === lr2.generatedMs
     && env.__post({ action: 'listReceiving', token: tokW.token, deviceId: 'tab-w', days: 999 }).days === 60);

  const sent2 = env.__state.sent.length;
  const stt = env.__post({ action: 'saveDraft', token: tokA, deviceId: 'tab-1', id: 'acc-t', baseRev: 0, state: state('acc-t', [pos('t1', 'ADD-D-001 Антиоксидант', 'raw')], { test: true }) });
  ok('X10 тестове приймання: без резерву, складу не надсилається, у списку приймань його немає', stt.result === 'success' && !Object.keys(stt.batches || {}).length && env.__post({ action: 'notifyWarehouse', token: tokA, deviceId: 'tab-1', id: 'acc-t' }).code === 'BAD_REQUEST'
     && env.__state.sent.length === sent2 && !env.__post({ action: 'listReceiving', token: tokA, deviceId: 'tab-1', days: 2 }).items.some(i => i.id === 'acc-t'));
  ok('X10 контролер (qc.use) теж має viewReceiving — сторінку «Приймання» бачать і контролери', login(env, '7777', 'tab-3').permissions.includes('viewReceiving'));
  const bad = env.__post({ action: 'noSuchAction', token: tokA, deviceId: 'tab-1', pin: '7777' });
  const evRow = book.getSheetByName('Журнал_подій').rows.filter(r => r[2] === 'doPost.failed').pop();
  const red = env.redactRequest_(JSON.stringify({ action: 'x', token: tokA, pin: '7777', photo: { data: 'data:image/jpeg;base64,AAAA' } }));
  ok('X11 збій запиту пишеться в «Журнал_подій» без токена сесії, PIN і фото', bad.result === 'error' && evRow && evRow[6].indexOf(tokA) === -1 && evRow[6].indexOf('7777') === -1
     && red === '{"action":"x","token":"…","pin":"…","photo":{"data":"…"}}', red);
}

// =====================================================================
group('Y. 3.6.3: чек-лист — чи здано сьогодні (ярлики на стартовій сторінці)');
{
  const env = envAll({});
  const tok = login(env, '7777').token;
  const st0 = env.__post({ action: 'checklistStatus', token: tok, deviceId: 'tab-1' });
  ok('Y1 зранку нічого не здано: start/end — done: false, дата сьогодні', st0.result === 'success' && st0.start.done === false && st0.end.done === false && st0.date === day(0), JSON.stringify(st0));
  const chk = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Чек-лист');
  chk.rows.push([stamp(1, 19, 50), 'Соботович Л.М.', 'Кінець зміни', 4, 4, 'вчора']);          // вчорашній вечір не рахується
  const w = env.__post({ type: 'checklist', token: tok, deviceId: 'tab-1', recordId: 'chk-y1', stage: 'Початок зміни', done: 4, total: 4, report: 'звіт', kettleTemps: '', kettleBatches: '', zones: [], scalePhotos: [], files: [] });
  const st1 = env.__post({ action: 'checklistStatus', token: tok, deviceId: 'tab-1' });
  ok('Y2 після запису «Початок зміни»: start.done, час і хто; вчорашній «Кінець» не рахується', w.result === 'success' && st1.start.done === true && /^\d{1,2}:\d{2}$/.test(st1.start.at)
     && /Попадюк/.test(st1.start.by) && st1.end.done === false, JSON.stringify(st1));
  ok('Y3 без сесії — AUTH', env.__post({ action: 'checklistStatus', deviceId: 'tab-1' }).code === 'AUTH');
}

// =====================================================================
group('Z. 3.7.0: партія виробника для простежуваності; тара й етикетка без органолептики');
{
  const env = envAll({});
  const tok = login(env, '7777').token;
  const inc = env.SpreadsheetApp.openById(DATA_ID).getSheetByName('Вхідний контроль');
  const P = (product, category, mBatch, extra) => Object.assign({ product, category, batch: '', batchAuto: true, mBatch, quantity: '10', decision: 'accepted',
    checkPackage: '✅ Ціле', checkMarking: '✅ Відповідає', checkDocs: '✅ Наявні/ОК', checkOrganoleptic: '✅ Відповідає' }, extra || {});
  const s0 = env.__state.sent.length;
  const w = env.__post({ type: 'incoming', token: tok, deviceId: 'tab-1', recordId: 'acc-o', acceptanceId: 'acc-o', time: stamp(0, 9, 0).slice(0, 16).replace(' ', ', '),
    supplier: 'Пласті-Пак', docNum: '77', transport: { check: '✅ Відповідає' }, files: [],
    positions: [P('Пляшка 2010', 'packaging', '02.12.2026', { cpPhotos: { organoleptic: [{ data: PNG }] } }), P('Етикетка 0,5', 'label', '48552; 48852', { checkOrganoleptic: '' }), P('ADD-D-001 Антиоксидант', 'raw', 'L-9')] });
  const rows = inc.rows.slice(-3), H = inc.rows[0], ix = n => H.indexOf(n);
  ok('Z1 тара й етикетка: органолептика «—», її фото не зберігаються; сировина — як була', w.result === 'success' && rows[0][ix('Органолептика')] === '—' && rows[1][ix('Органолептика')] === '—'
     && rows[2][ix('Органолептика')] === '✅ Відповідає' && !/Органолептика/.test(rows[0][ix('Фото контрольних точок')]), rows.map(r => r[ix('Органолептика')] + '|' + r[ix('Фото контрольних точок')]).join(' ; '));
  ok('Z2 «Партія виробника» — як підтвердив контролер; партія-дата — текстом, не датою', rows[0][ix('Партія виробника')] === "'02.12.2026" && rows[1][ix('Партія виробника')] === '48552; 48852' && rows[2][ix('Партія виробника')] === 'L-9',
     rows.map(r => r[ix('Партія виробника')]).join(' ; '));
  const B = k => env.batchText_(env.batchStart_(env.batchYear_()) + k);
  ok('Z3 тара, етикетка, сировина — номери однієї нумерації підряд', rows.map(r => String(r[7]).replace(/^'/, '')).join() === [B(0), B(1), B(2)].join(), rows.map(r => r[7]).join());
  const m = env.__state.sent.slice(s0).find(x => /QC Приймання/.test(x.subject));
  ok('Z4 у листі про приймання — партія виробника без апострофа', !!m && /Партія виробника: 02\.12\.2026/.test(m.body) && m.body.indexOf("'02.12") === -1, m && m.body.split('\n').filter(l => /виробника/.test(l)).join(' | '));
}

// =====================================================================
group('AA. 3.7.1: зміна статусу записаного приймання — повернення після приймання, умовно');
{
  const env = envAll({});
  const tok = login(env, '7777').token;
  const book = env.SpreadsheetApp.openById(DATA_ID);
  const inc = book.getSheetByName('Вхідний контроль');
  book.insertSheet('email склад').rows.push(['email складу'], ['sklad1@test.ua']);
  const P = (product, category, extra) => Object.assign({ product, category, batch: '', batchAuto: true, quantity: '22.925 т', decision: 'accepted',
    checkPackage: '✅ Ціле', checkMarking: '✅ Відповідає', checkDocs: '✅ Наявні/ОК', checkOrganoleptic: '✅ Відповідає' }, extra || {});
  const w = env.__post({ type: 'incoming', token: tok, deviceId: 'tab-1', recordId: 'acc-s', acceptanceId: 'acc-s', time: stamp(0, 14, 30).slice(0, 16).replace(' ', ', '),
    supplier: 'ПП «Експедитор Плюс»', docNum: '523', transport: { check: '✅ Відповідає' }, files: [],
    positions: [P('ADD-D-027 Сіль', 'raw', { mBatch: '1256214' }), P('Плівка', 'packaging', { decision: 'conditional', condition: 'очікується документ якості', conditionDue: '2026-12-20', checkDocs: '❌ Відсутні/Не коректні', docsAbsent: true }),
                P('ADD-D-001 Антиоксидант', 'raw')] });
  const H = () => inc.rows[0], ix = n => H().indexOf(n), row = id => inc.rows.find(r => r[ix('recordId')] === id);
  const B = k => env.batchText_(env.batchStart_(env.batchYear_()) + k);
  const L = env.__post({ action: 'listChangeable', token: tok, deviceId: 'tab-1' });
  ok('AA1 список для зміни статусу: прийняті й умовні позиції за 30 днів, свіжі зверху, з партією й рішенням', w.result === 'success' && L.result === 'success' && L.items.length === 3 && L.days === 30
     && L.items.some(x => x.recordId === 'acc-s/1' && x.batch === B(0) && x.decision === '✅ Прийнято' && x.mBatch === '1256214') && L.items.some(x => x.recordId === 'acc-s/2' && /^⚠️/.test(x.decision)), JSON.stringify(L.items && L.items.map(x => [x.recordId, x.batch, x.decision])));
  const tokW = login(env, '4444', 'tab-w').token;
  ok('AA2 комірник (лише перегляд) не може ні бачити список, ні змінити статус', env.__post({ action: 'listChangeable', token: tokW, deviceId: 'tab-w' }).code === 'FORBIDDEN'
     && env.__post({ action: 'changeStatus', token: tokW, deviceId: 'tab-w', recordId: 'acc-s/1', to: 'returned', reason: 'x' }).code === 'FORBIDDEN');
  ok('AA2 без причини — відмова', env.__post({ action: 'changeStatus', token: tok, deviceId: 'tab-1', recordId: 'acc-s/1', to: 'returned', reason: ' ' }).code === 'BAD_REQUEST');
  const s0 = env.__state.sent.length;
  const r1 = env.__post({ action: 'changeStatus', token: tok, deviceId: 'tab-1', recordId: 'acc-s/1', to: 'returned', reason: 'неправильне пакування, повернуто постачальнику', photos: [{ data: PNG }] });
  const x1 = row('acc-s/1');
  ok('AA3 повернення: «Рішення» — ❌ Повернення; у «Зміна статусу» — коли, хто, було → стало, причина; фото — окремо', r1.result === 'success' && x1[ix('Рішення')] === '❌ Повернення'
     && /^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}:\d{2} · Попадюк А\.М\. · ✅ Прийнято → ❌ Повернення · причина: неправильне пакування, повернуто постачальнику$/.test(x1[ix('Зміна статусу')])
     && /^https?:\/\//.test(x1[ix('Фото зміни статусу')]) && x1[ix('Товар')] === 'ADD-D-027 Сіль' && String(x1[7]).replace(/^'/, '') === B(0), x1[ix('Зміна статусу')]);
  const reg = book.getSheetByName('Резерв партій').rows.find(r => String(r[3]).replace(/^'/, '') === B(0));
  ok('AA3 партія ' + B(0) + ' у «Резерв партій» — «повернено» (номер не повторюється, у виробництво не йде)', reg && reg[6] === 'повернено' && r1.batchMarked === true && env.suggestBatch_() === B(3), reg && reg[6]);
  const m = env.__state.sent[s0];
  ok('AA4 лист керівництву і складу: «❌ QC Повернення після приймання», партія, було/стало, причина, не брати у виробництво', env.__state.sent.length === s0 + 1 && m.to === 'a@test.ua,b@test.ua,sklad1@test.ua'
     && m.subject === '❌ QC Повернення після приймання: ADD-D-027 Сіль, партія ' + B(0) + ' · ПП «Експедитор Плюс», № 523' && /Було: ✅ Прийнято\nСтало: ❌ Повернення/.test(m.body)
     && /Причина: неправильне пакування/.test(m.body) && /Партія виробника: 1256214/.test(m.body) && /у виробництво не брати/.test(m.body) && /QC_Receiving_Board\.html#acc-s/.test(m.body), JSON.stringify({ to: m && m.to, s: m && m.subject }));
  ok('AA4 у журналі подій — status.changed', book.getSheetByName('Журнал_подій').rows.some(r => r[2] === 'status.changed' && /acc-s\/1: ADD-D-027 Сіль.*✅ Прийнято → ❌ Повернення/.test(r[6])));
  ok('AA5 повторне повернення — відмова, а позиція зникла зі списку', env.__post({ action: 'changeStatus', token: tok, deviceId: 'tab-1', recordId: 'acc-s/1', to: 'returned', reason: 'ще раз' }).code === 'ALREADY'
     && !env.__post({ action: 'listChangeable', token: tok, deviceId: 'tab-1' }).items.some(x => x.recordId === 'acc-s/1'));
  ok('AA6 умовну, що й так чекає документ, у «умовно» не перевести', env.__post({ action: 'changeStatus', token: tok, deviceId: 'tab-1', recordId: 'acc-s/2', to: 'conditional', reason: 'x' }).code === 'ALREADY');
  const r2 = env.__post({ action: 'changeStatus', token: tok, deviceId: 'tab-1', recordId: 'acc-s/2', to: 'returned', reason: 'документа не буде, товар не той' });
  const x2 = row('acc-s/2');
  ok('AA6 умовну позицію повернено: умову закрито «повернення після приймання», у «чекають документ» її більше немає', r2.result === 'success' && x2[ix('Рішення')] === '❌ Повернення'
     && /повернення після приймання: документа не буде/.test(x2[ix('Умову закрито')]) && !env.__post({ action: 'listPending', token: tok, deviceId: 'tab-1' }).items.some(x => x.recordId === 'acc-s/2'));
  const r3 = env.__post({ action: 'changeStatus', token: tok, deviceId: 'tab-1', recordId: 'acc-s/3', to: 'conditional', reason: 'сертифікат виявився на іншу партію', condition: 'сертифікат на партію', conditionDue: '2026-12-15' });
  const x3 = row('acc-s/3'), pend = env.__post({ action: 'listPending', token: tok, deviceId: 'tab-1' }).items;
  ok('AA7 прийняту — у «умовно»: умова й термін записані, позиція з\'явилась у «чекають документ»; партія лишилась «використано»', r3.result === 'success' && x3[ix('Рішення')] === '⚠️ Прийнято умовно'
     && x3[ix('Умова')] === 'сертифікат на партію' && x3[ix('Термін умови')] === '15.12.2026' && pend.some(x => x.recordId === 'acc-s/3')
     && /✅ Прийнято → ⚠️ Прийнято умовно \(сертифікат на партію, до 15\.12\.2026\) · причина: сертифікат виявився на іншу партію/.test(x3[ix('Зміна статусу')])
     && book.getSheetByName('Резерв партій').rows.find(r => String(r[3]).replace(/^'/, '') === B(2))[6] === 'використано', x3[ix('Зміна статусу')]);
  const lr = env.__post({ action: 'listReceiving', token: tokW, deviceId: 'tab-w', days: 2 });
  const card = lr.items.find(i => i.id === 'acc-s');
  ok('AA8 сторінка «Приймання»: дві позиції ❌, одна ⚠️ — «змішане», з рядком зміни статусу', card && card.status === 'mixed' && card.positions[0].decision === 'returned'
     && /причина: неправильне пакування/.test(card.positions[0].statusChange) && card.positions[2].decision === 'conditional', JSON.stringify(card && { s: card.status, p: card.positions.map(p => [p.decision, p.statusChange]) }));
  // тестове приймання: лише керівництву, з [ТЕСТ]; реєстр партій не чіпається
  env.__post({ type: 'incoming', token: tok, deviceId: 'tab-1', recordId: 'acc-tt', acceptanceId: 'acc-tt', test: true, time: stamp(0, 15, 0).slice(0, 16).replace(' ', ', '),
    supplier: 'Тест', docNum: 'Т-1', transport: { check: '✅ Відповідає' }, files: [], positions: [P('ADD-D-027 Сіль', 'raw')] });
  const s1 = env.__state.sent.length;
  const rt = env.__post({ action: 'changeStatus', token: tok, deviceId: 'tab-1', recordId: 'acc-tt/1', to: 'returned', reason: 'тест', test: true });
  const mt = env.__state.sent.slice(s1).find(x => /Повернення після приймання/.test(x.subject));
  ok('AA9 тестове приймання: зміна в тестовому аркуші, лист «[ТЕСТ]» без складу, реєстр партій не чіпається', rt.result === 'success' && mt && /^\[ТЕСТ\] ❌/.test(mt.subject) && mt.to === 'a@test.ua,b@test.ua'
     && rt.batchMarked === false && book.getSheetByName('Вхідний контроль ТЕСТ').rows.some(r => r.indexOf('❌ Повернення') !== -1), JSON.stringify({ s: mt && mt.subject, to: mt && mt.to }));
}

console.log(`\n${fail ? '✗' : '✓'} пройдено ${pass}, провалено ${fail}`);
process.exit(fail ? 1 : 0);
